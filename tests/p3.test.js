// P3: 말소 판정(벡터·래스터) · 말소 등기 연결 · 요약면 대조
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import '../src/pdf/compat.js';
import { pdfToPageModel } from '../src/pdf/adapter.js';
import { buildZones } from '../src/pdf/layout.js';
import { renderPageRaster, buildRedMask } from '../src/pdf/raster.js';
import { parseDoc } from '../src/parse/doc.js';
import { judgeEntry, buildStrikeContext } from '../src/domain/strike.js';
import { crossCheck, buildStrikeAudit } from '../src/domain/strikeAudit.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'fixtures', 'pdf');
const entriesDir = path.join(root, 'fixtures', 'entries');
const expectedDir = path.join(root, 'fixtures', 'expected');

const fixtureNames = fs
  .readdirSync(pdfDir)
  .filter((name) => name.endsWith('.pdf'))
  .sort();

const cache = new Map();
const rasterCache = new Map();

function fixtureBase(name) {
  return name.replace(/\.pdf$/, '');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function getParsed(name) {
  if (!cache.has(name)) {
    const data = new Uint8Array(fs.readFileSync(path.join(pdfDir, name)));
    const model = await pdfToPageModel(data);
    const zones = buildZones(model);
    cache.set(name, { data, model, zones, parsed: parseDoc(model, zones) });
  }
  return cache.get(name);
}

/** F08(래스터 PDF)만 렌더해 적색 마스크를 만든다. 다른 픽스처는 벡터 선분만 쓴다. */
async function getMasks(name, model) {
  if (!name.startsWith('F08')) return {};
  if (!rasterCache.has(name)) {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const data = new Uint8Array(fs.readFileSync(path.join(pdfDir, name)));
    const loadingTask = getDocument({ data, isEvalSupported: false, verbosity: 0 });
    const doc = await loadingTask.promise;
    const masks = {};
    try {
      for (const pageModel of model.pages) {
        const page = await doc.getPage(pageModel.n);
        const raster = await renderPageRaster(page, { scale: 2, createCanvas });
        masks[pageModel.n] = {
          mask: buildRedMask(raster.imageData, 70),
          width: raster.imageData.width,
          height: raster.imageData.height,
          scale: raster.scale,
        };
      }
    } finally {
      await loadingTask.destroy();
    }
    rasterCache.set(name, masks);
  }
  return rasterCache.get(name);
}

async function getContext(name) {
  const { model } = await getParsed(name);
  return buildStrikeContext(model, await getMasks(name, model));
}

function auditOf(result) {
  return result.rows.map((row) => [row.sec, row.no, row.struck, row.linked, row.partial]);
}

function cloneSections(sections) {
  return structuredClone(sections);
}

before(async () => {
  for (const name of fixtureNames) await getParsed(name);
});

for (const name of fixtureNames) {
  test(`${name}: strike_audit·excluded 가 골든과 일치하고 W19 가 없다`, async () => {
    const { parsed } = await getParsed(name);
    const expected = readJson(path.join(expectedDir, fixtureBase(name) + '.json'));
    const result = crossCheck(parsed.sections, await getContext(name));

    assert.deepEqual(auditOf(result), expected.strike_audit, `${name}: strike_audit`);
    assert.deepEqual(result.excluded, expected.excluded, `${name}: excluded`);
    assert.deepEqual(result.derivedExtra, expected.derived_extra_not_in_summary, `${name}: derived_extra`);
    assert.ok(!result.warnings.includes('W19'), `${name}: W19`);
    assert.ok(!result.warnings.includes('W03'), `${name}: W03`);
    assert.ok(!result.warnings.includes('W12'), `${name}: W12`);
    assert.equal(result.needsReview, false, `${name}: NEEDS_REVIEW`);
  });
}

test('층별 확인: F01 을구 1번(쪽 걸침 전체 말소)·갑구 2번(주소 줄 부분선)·표제부 1행', async () => {
  const { parsed } = await getParsed('F01_토지_벡터말소.pdf');
  const ctx = await getContext('F01_토지_벡터말소.pdf');
  const eul1 = parsed.sections['을구|'].find((entry) => entry.no === '1');
  const eul1Judge = judgeEntry(eul1, ctx);
  assert.equal(eul1Judge.struck, true);
  assert.ok(eul1Judge.cols[1].vec >= 0.5, `을구 1번 등기목적 vec=${eul1Judge.cols[1].vec}`);
  assert.equal(eul1Judge.cols[2].n >= 2, true, '쪽 걸침 줄 수가 합산되어야 한다');

  const gap2 = parsed.sections['갑구|'].find((entry) => entry.no === '2');
  const gap2Judge = judgeEntry(gap2, ctx);
  assert.equal(gap2Judge.struck, false);
  assert.equal(gap2Judge.partial, true);
  assert.equal(gap2Judge.cols[1].vec, 0);
  assert.equal(gap2Judge.cols[2].vec, 0);
  assert.ok(gap2Judge.cols[4].vec > 0, '권리자 칸(주소 줄)에만 선이 있어야 한다');

  const title = parsed.sections['표제부|토지의표시'];
  assert.equal(judgeEntry(title.find((entry) => entry.no === '1'), ctx).struck, true);
  assert.equal(judgeEntry(title.find((entry) => entry.no === '2'), ctx).struck, false);
});

test('주소 줄에만 그어진 적색선은 말소가 아니다(주소변경 예외)', async () => {
  const { parsed } = await getParsed('F01_토지_벡터말소.pdf');
  const ctx = await getContext('F01_토지_벡터말소.pdf');
  const gap2 = parsed.sections['갑구|'].find((entry) => entry.no === '2');
  const judged = judgeEntry(gap2, ctx);
  const col4 = judged.cols[4];

  assert.ok(col4 && col4.vec > 0 && col4.vec < 0.5, `권리자 칸 vec=${col4 && col4.vec}`);
  assert.equal(judged.fullVec, false);
  assert.equal(judged.fullRas, false);
  assert.equal(judged.struck, false);
  assert.equal(judged.partial, true);

  const result = crossCheck(parsed.sections, ctx);
  const row = result.rows.find((r) => r.sec === '갑구' && r.no === '2');
  assert.equal(row.struck, false);
  assert.equal(row.partial, true);
  assert.ok(!result.excluded.includes('2'), '주소변경 부기는 말소 제외 대상이 아니다');
});

test('F03 가등기 말소 연결, F05/F07 권리자 칸 부분선, F08 래스터 말소', async () => {
  const f03 = await getParsed('F03_집합건물_가등기말소.pdf');
  const f03ctx = await getContext('F03_집합건물_가등기말소.pdf');
  const f03rows = crossCheck(f03.parsed.sections, f03ctx).rows;
  const f03gap2 = f03rows.find((r) => r.sec === '갑구' && r.no === '2');
  const f03gap3 = f03rows.find((r) => r.sec === '갑구' && r.no === '3');
  assert.deepEqual([f03gap2.struck, f03gap2.linked], [true, true], '가등기 말소선+연결');
  assert.deepEqual([f03gap3.struck, f03gap3.linked], [false, false], '말소 등기 자신은 연결 대상이 아니다');

  const f05 = await getParsed('F05_토지_근저당전부이전.pdf');
  const f05ctx = await getContext('F05_토지_근저당전부이전.pdf');
  const f05row = crossCheck(f05.parsed.sections, f05ctx).rows.find((r) => r.sec === '을구' && r.no === '1');
  assert.equal(f05row.struck, false);
  assert.equal(f05row.partial, true);

  const f07 = await getParsed('F07_건물_법인상호변경.pdf');
  const f07ctx = await getContext('F07_건물_법인상호변경.pdf');
  const f07rows = crossCheck(f07.parsed.sections, f07ctx).rows;
  assert.equal(f07rows.find((r) => r.sec === '갑구' && r.no === '1').partial, true);
  assert.equal(f07rows.find((r) => r.sec === '을구' && r.no === '1').partial, true);
  const f07title = f07.parsed.sections['표제부|건물의표시'];
  assert.deepEqual(
    f07title.map((entry) => judgeEntry(entry, f07ctx).struck),
    [true, true, false],
    '표제부 1·2행 말소, 3행 유효',
  );

  const f08 = await getParsed('F08_토지_래스터말소_3개월초과.pdf');
  const f08ctx = await getContext('F08_토지_래스터말소_3개월초과.pdf');
  const f08eul1 = f08.parsed.sections['을구|'].find((entry) => entry.no === '1');
  const f08judge = judgeEntry(f08eul1, f08ctx);
  assert.equal(f08judge.struck, true);
  assert.equal(f08judge.cols[1].vec, 0);
  assert.equal(f08judge.cols[1].ras, 1);
});

test('변형 ①: 벡터 선 색을 모두 검정으로 바꿔도 판정이 같다', async () => {
  for (const name of ['F01_토지_벡터말소.pdf', 'F07_건물_법인상호변경.pdf']) {
    const { parsed, model } = await getParsed(name);
    const baseline = crossCheck(parsed.sections, buildStrikeContext(model));
    const bw = structuredClone(model);
    for (const page of bw.pages) {
      for (const seg of page.hsegs) seg.color = [0, 0, 0];
    }
    const bwResult = crossCheck(parsed.sections, buildStrikeContext(bw));
    assert.deepEqual(auditOf(bwResult), auditOf(baseline), `${name}: 흑백 판정`);
    assert.deepEqual(bwResult.excluded, baseline.excluded, `${name}: 흑백 excluded`);
    assert.deepEqual(bwResult.warnings, baseline.warnings, `${name}: 흑백 warnings`);
  }
});

test('변형 ②: F01 선분을 모두 제거하면 1층 0건 → 2층 연결 사용 + W12', async () => {
  const { parsed, model } = await getParsed('F01_토지_벡터말소.pdf');
  const noLines = structuredClone(model);
  for (const page of noLines.pages) page.hsegs = [];
  const result = crossCheck(parsed.sections, buildStrikeContext(noLines));

  assert.ok(result.rows.every((row) => row.struck === false), '1층 검출 0건');
  const eul1 = result.rows.find((row) => row.sec === '을구' && row.no === '1');
  assert.equal(eul1.linked, true, '2층 연결 결과를 사용');
  assert.ok(result.warnings.includes('W12'), 'W12');
  assert.ok(!result.warnings.includes('W03'), 'W12 상황에서는 W03 이 아니다');
  assert.equal(result.needsReview, false);
  assert.deepEqual(result.excluded, ['1'], '2층으로 제외된 근저당');
});

test('변형 ③: F01 말소 등기(을구 2번)를 지우면 1·2층 불일치 → W03 + NEEDS_REVIEW', async () => {
  const { parsed } = await getParsed('F01_토지_벡터말소.pdf');
  const sections = cloneSections(parsed.sections);
  sections['을구|'] = sections['을구|'].filter((entry) => entry.no !== '2');
  const result = crossCheck(sections, await getContext('F01_토지_벡터말소.pdf'));

  const eul1 = result.rows.find((row) => row.sec === '을구' && row.no === '1');
  assert.equal(eul1.struck, true);
  assert.equal(eul1.linked, false);
  assert.ok(result.warnings.includes('W03'), 'W03');
  assert.equal(result.grade, 'NEEDS_REVIEW');
  assert.equal(result.needsReview, true);
});

test('말소 대상 번호가 없으면 E06 + NEEDS_REVIEW (임의 확정 금지)', async () => {
  const { parsed } = await getParsed('F01_토지_벡터말소.pdf');
  const sections = cloneSections(parsed.sections);
  sections['을구|'] = sections['을구|'].filter((entry) => entry.no !== '1');
  const result = crossCheck(sections, await getContext('F01_토지_벡터말소.pdf'));

  assert.ok(result.errors.includes('E06'), 'E06');
  assert.equal(result.needsReview, true);
  assert.equal(result.grade, 'NEEDS_REVIEW');
});

test('요약면과 파생 유효 집합이 어긋나면 W19 + NEEDS_REVIEW (자동 보정 없음)', async () => {
  const { parsed } = await getParsed('F01_토지_벡터말소.pdf');
  const sections = cloneSections(parsed.sections);
  sections['요약|2'] = sections['요약|2'].filter((entry) => entry.no !== '4');
  const result = crossCheck(sections, await getContext('F01_토지_벡터말소.pdf'));

  assert.ok(result.warnings.includes('W19'), 'W19');
  assert.equal(result.grade, 'NEEDS_REVIEW');
  // 자동으로 요약면을 고치지 않는다: 원래 유효 근저당은 그대로 남는다.
  assert.equal(result.rows.find((row) => row.sec === '을구' && row.no === '4').struck, false);
});

test('근저당권변경 요약면 예외는 등기원인이 상호변경·본점이전·주소변경·표시변경일 때만', async () => {
  const name = 'F01_토지_벡터말소.pdf';
  const { parsed } = await getParsed(name);
  const ctx = await getContext(name);

  // 3-1(근저당권변경)을 요약면에서 빼고 등기원인만 바꿔 본다.
  const withCause = (cause) => {
    const sections = cloneSections(parsed.sections);
    sections['을구|'].find((entry) => entry.no === '3-1').cols[3] = `2026년6월19일 ${cause}`;
    sections['요약|2'] = sections['요약|2'].filter((entry) => entry.no !== '3-1');
    return sections;
  };

  for (const cause of ['상호변경', '본점이전', '주소변경', '등기명의인표시변경']) {
    const result = crossCheck(withCause(cause), ctx);
    assert.ok(!result.warnings.includes('W19'), `${cause}: 예외로 인정`);
    assert.equal(result.needsReview, false, `${cause}: NEEDS_REVIEW 아님`);
  }

  for (const cause of ['채권최고액변경', '채무자변경', '변경계약']) {
    const result = crossCheck(withCause(cause), ctx);
    assert.ok(result.warnings.includes('W19'), `${cause}: 예외 아님`);
    assert.equal(result.needsReview, true, `${cause}: NEEDS_REVIEW`);
  }
});

test('buildStrikeAudit 은 crossCheck 와 같은 골든 배열을 돌려준다', async () => {
  const name = 'F01_토지_벡터말소.pdf';
  const { parsed } = await getParsed(name);
  const expected = readJson(path.join(expectedDir, fixtureBase(name) + '.json'));
  assert.deepEqual(buildStrikeAudit(parsed.sections, await getContext(name)), expected.strike_audit);
});
