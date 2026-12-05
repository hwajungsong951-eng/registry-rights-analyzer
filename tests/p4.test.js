// P4: 의미 해석(소유자·표제부 값·근저당·공동담보목록) — fixtures/expected 골든 + unit_cases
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
import { buildStrikeContext } from '../src/domain/strike.js';
import {
  analyzeDoc,
  korAmount,
  normalizeShare,
  shareSum,
  parseParty,
  parseFloors,
  parseCancelTargets,
  buildMortgages,
  mortgageHeader,
} from '../src/domain/semantic.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'fixtures', 'pdf');
const expectedDir = path.join(root, 'fixtures', 'expected');
const unitCases = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'unit_cases.json'), 'utf8'));

const fixtureNames = fs.readdirSync(pdfDir).filter((name) => name.endsWith('.pdf')).sort();
const cache = new Map();
const rasterCache = new Map();

const fixtureBase = (name) => name.replace(/\.pdf$/, '');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const clone = (value) => structuredClone(value);

async function getParsed(name) {
  if (!cache.has(name)) {
    const data = new Uint8Array(fs.readFileSync(path.join(pdfDir, name)));
    const model = await pdfToPageModel(data);
    const zones = buildZones(model);
    cache.set(name, { model, parsed: parseDoc(model, zones) });
  }
  return cache.get(name);
}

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

function withSections(parsed, sections) {
  return { ...parsed, sections };
}

before(async () => {
  for (const name of fixtureNames) await getParsed(name);
});

for (const name of fixtureNames) {
  test(`${name}: P4 추출 JSON 이 골든과 일치한다`, async () => {
    const { parsed } = await getParsed(name);
    const expected = readJson(path.join(expectedDir, fixtureBase(name) + '.json'));
    const doc = analyzeDoc(parsed, await getContext(name));

    assert.deepEqual(doc.owner_auto, expected.owner_auto, `${name}: owner_auto`);
    assert.deepEqual(doc.owner_summary, expected.owner_summary, `${name}: owner_summary`);
    assert.deepEqual(doc.properties, expected.properties, `${name}: properties`);
    assert.deepEqual(doc.mortgages_valid, expected.mortgages_valid, `${name}: mortgages_valid`);
    assert.deepEqual(doc.excluded, expected.excluded, `${name}: excluded`);
    assert.deepEqual(doc.gap_limits, expected.gap_limits, `${name}: gap_limits`);
    assert.deepEqual(doc.gap_limit_purposes, expected.gap_limit_purposes, `${name}: gap_limit_purposes`);
    assert.deepEqual(doc.lists, expected.lists, `${name}: lists`);
    assert.deepEqual(doc.name_changes, expected.name_changes, `${name}: name_changes`);
    assert.deepEqual(doc.summary_sets, expected.summary_sets, `${name}: summary_sets`);
    assert.deepEqual(doc.strike_audit, expected.strike_audit, `${name}: strike_audit`);
    assert.deepEqual(
      doc.derived_extra_not_in_summary,
      expected.derived_extra_not_in_summary,
      `${name}: derived_extra_not_in_summary`,
    );
  });
}

test('F01: 한글 금액 240,000,000 → 변경 부기로 300,000,000, notes 문자열 그대로', async () => {
  const { parsed } = await getParsed('F01_토지_벡터말소.pdf');
  const doc = analyzeDoc(parsed, await getContext('F01_토지_벡터말소.pdf'));
  const mortgage = doc.mortgages_valid.find((item) => item.no === '3');

  assert.equal(mortgage.amount, 300000000);
  assert.deepEqual(mortgage.notes, ['최고액변경 240000000→300000000 (부기 3-1)']);
  assert.ok(doc.warnings.includes('W16'));
});

test('F05: 전부이전 → 현재 채권자, 설정일은 원 설정일, 종전 채권자는 history', async () => {
  const { parsed } = await getParsed('F05_토지_근저당전부이전.pdf');
  const doc = analyzeDoc(parsed, await getContext('F05_토지_근저당전부이전.pdf'));
  const mortgage = doc.mortgages_valid[0];

  assert.equal(mortgage.creditor, '주식회사테스트캐피탈');
  assert.equal(mortgage.creditor_id, '990000-0000004');
  assert.equal(mortgage.settle, '2026-02-02');
  assert.deepEqual(mortgage.notes, ['근저당권 전부이전(부기 1-1): 현재 채권자 반영']);
  assert.deepEqual(mortgage.creditor_history, [
    {
      creditor: '주식회사테스트은행',
      creditor_id: '990000-0000001',
      transfer_no: '1-1',
      transfer_date: '2026-08-20',
    },
  ]);
});

test('F07: 상호변경 → current_name·debtor_current 반영, 법인 키 유지', async () => {
  const { parsed } = await getParsed('F07_건물_법인상호변경.pdf');
  const doc = analyzeDoc(parsed, await getContext('F07_건물_법인상호변경.pdf'));

  assert.deepEqual(doc.name_changes, { 주식회사테스트푸드: '주식회사테스트푸즈' });
  assert.equal(doc.owner_auto[0].name, '주식회사테스트푸드');
  assert.equal(doc.owner_auto[0].current_name, '주식회사테스트푸즈');
  assert.equal(doc.owner_auto[0].is_corp, true);
  assert.equal(doc.mortgages_valid[0].debtor, '주식회사테스트푸드');
  assert.equal(doc.mortgages_valid[0].debtor_current, '주식회사테스트푸즈');
});

test('F02: 같은 층 2줄 → floors 3개(1층 100, 1층 25.5, 2층 80)', async () => {
  const { parsed } = await getParsed('F02_건물_같은층2행_쪽걸침.pdf');
  const doc = analyzeDoc(parsed, await getContext('F02_건물_같은층2행_쪽걸침.pdf'));

  assert.deepEqual(doc.properties[0].structure, '철골구조 판넬지붕 우사');
  assert.deepEqual(doc.properties[0].floors, [
    ['1층', 100],
    ['1층', 25.5],
    ['2층', 80],
  ]);
});

test('표제부는 말소선 없는 마지막 행을 현재 값으로 쓴다(F07 3행, F08 2행)', async () => {
  const f07 = await getParsed('F07_건물_법인상호변경.pdf');
  const f07doc = analyzeDoc(f07.parsed, await getContext('F07_건물_법인상호변경.pdf'));
  assert.equal(f07doc.properties[0].address, '가상도 모의군 모의읍 허구리 31, 31-2, 32 비동');
  assert.equal(f07doc.properties[0].structure, '일반철골구조 판넬지붕 제1종 근린생활시설 단층 소매점');

  // 마지막 행을 지우고 그 앞 행의 말소선을 없애면, 말소선 없는 마지막 행(2행)을 쓴다.
  const sections = clone(f07.parsed.sections);
  sections['표제부|건물의표시'] = sections['표제부|건물의표시']
    .filter((entry) => entry.no !== '3')
    .map((entry) => (entry.no === '2' ? { ...entry, lines: {} } : entry));
  const row2 = analyzeDoc(withSections(f07.parsed, sections), await getContext('F07_건물_법인상호변경.pdf'));
  assert.deepEqual(row2.properties[0].floors, [['1층', 700]]);
  assert.equal(row2.properties[0].structure, '일반철골구조 판넬지붕 단층 소매점');

  const f08 = await getParsed('F08_토지_래스터말소_3개월초과.pdf');
  const f08doc = analyzeDoc(f08.parsed, await getContext('F08_토지_래스터말소_3개월초과.pdf'));
  assert.equal(f08doc.properties[0].title_no, '2');
  assert.deepEqual(f08doc.properties[0].title_struck, ['1']);
});

test('집합건물 표제부(1동·전유·대지권)도 말소선 없는 마지막 행을 현재 값으로 쓴다', async () => {
  const name = 'F03_집합건물_가등기말소.pdf';
  const { parsed } = await getParsed(name);
  const sections = clone(parsed.sections);

  sections['표제부|1동의건물의표시'].push({
    no: '2',
    page: 1,
    cols: {
      0: '2',
      1: '2026년1월1일',
      2: '가상도 시험시 견본구 모의동 501 테스트아파트 제102동 [도로명주소] 가상도 시험시 견본로 10',
      3: '철근콘크리트구조 (철근)콘크리트지붕 12층 공동주택(아파트) 1층 310㎡ 2층 410㎡',
      4: '변경',
    },
    lines: {},
  });
  sections['표제부|전유부분의건물의표시'].push({
    no: '2',
    page: 1,
    cols: { 0: '2', 1: '2026년1월1일', 2: '제6층 제601호', 3: '철근콘크리트구조 100.5㎡' },
    lines: {},
  });
  sections['표제부|대지권의표시'].push({
    no: '2',
    page: 1,
    cols: { 0: '2', 1: '1 소유권대지권', 2: '20000분의 50', 3: '2026년1월1일 변경' },
    lines: {},
  });

  const doc = analyzeDoc(withSections(parsed, sections), await getContext(name));
  const property = doc.properties[0];

  assert.equal(property.address, '가상도 시험시 견본구 모의동 501 테스트아파트 제102동 제6층 제601호');
  assert.equal(property.structure, '철근콘크리트구조');
  assert.equal(property.area, 100.5);
  assert.equal(property.bldg_structure, '철근콘크리트구조 (철근)콘크리트지붕 12층 공동주택(아파트)');
  assert.equal(property.site_right, '20000분의 50');
});

test('채무자 변경 부기는 W24 + 검토 note 를 남긴다', () => {
  const result = buildMortgages([
    {
      no: '1',
      purpose: '근저당권설정',
      recv: '2026년2월2일 제100호',
      cause: '',
      party:
        '채권최고액 금100,000,000원 채무자 가상일 가상도 시험시 예시로 1 근저당권자 가상은행A 990000-0000011 가상도 시험시 중앙로 1',
      struck: false,
      linked: false,
    },
    {
      no: '1-1',
      purpose: '1번근저당권변경',
      recv: '2026년5월1일 제200호',
      cause: '채무자변경',
      party: '채무자 가상이 가상도 시험시 예시로 2',
      struck: false,
      linked: false,
    },
  ]);

  assert.deepEqual(result.mortgages[0].notes, ['채무자 변경(부기 1-1) 검토']);
  assert.equal(result.mortgages[0].review, true);
  assert.ok(result.warnings.has('W24'));
  assert.equal(result.review, true);
});

test('비평가 지목 9종도 properties·소유자·근저당에 그대로 두고 W18 정보만 붙인다', async () => {
  const name = 'F01_토지_벡터말소.pdf';
  const { parsed } = await getParsed(name);
  const ctx = await getContext(name);
  const base = analyzeDoc(parsed, ctx);
  assert.ok(!base.warnings.includes('W18'));

  const categories = ['도로', '하천', '구거', '제방', '유지', '철도용지', '수도용지', '묘지'];
  for (const category of categories) {
    const sections = clone(parsed.sections);
    sections['표제부|토지의표시'].find((entry) => entry.no === '2').cols[3] = category;
    const doc = analyzeDoc(withSections(parsed, sections), ctx);

    assert.equal(doc.properties.length, 1, category);
    assert.equal(doc.properties[0].category, category);
    assert.equal(doc.properties[0].area, 826);
    assert.deepEqual(doc.owner_auto, base.owner_auto, category);
    assert.deepEqual(doc.mortgages_valid, base.mortgages_valid, category);
    assert.ok(doc.warnings.includes('W18'), category);
  }
});

test('최고액 변경이 여러 번이면 마지막 금액과 변경 이력을 순서대로 남긴다', async () => {
  const rows = [
    {
      no: '1',
      purpose: '근저당권설정',
      recv: '2026년2월2일 제100호',
      cause: '',
      party:
        '채권최고액 금100,000,000원 채무자 가상일 가상도 시험시 예시로 1 근저당권자 가상은행A 990000-0000011 가상도 시험시 중앙로 1',
      struck: false,
      linked: false,
    },
    {
      no: '1-1',
      purpose: '1번근저당권변경',
      recv: '2026년5월1일 제200호',
      cause: '변경계약',
      party: '채권최고액 금200,000,000',
      struck: false,
      linked: false,
    },
    {
      no: '1-2',
      purpose: '1번근저당권변경',
      recv: '2026년9월1일 제300호',
      cause: '변경계약',
      party: '채권최고액 금350,000,000',
      struck: false,
      linked: false,
    },
  ];
  const result = buildMortgages(rows);

  assert.equal(result.mortgages[0].amount, 350000000);
  assert.deepEqual(result.mortgages[0].notes, [
    '최고액변경 100000000→200000000 (부기 1-1)',
    '최고액변경 200000000→350000000 (부기 1-2)',
  ]);
  assert.ok(result.warnings.has('W16'));
});

test('F01 변형: 채권최고액 변경을 한 번 더 넣으면 최종 금액이 바뀐다', async () => {
  const name = 'F01_토지_벡터말소.pdf';
  const { parsed } = await getParsed(name);
  const sections = clone(parsed.sections);
  sections['을구|'].push({
    no: '3-2',
    page: 2,
    y0: 0,
    y1: 0,
    spans: null,
    list: null,
    cols: {
      0: '3-2',
      1: '3번근저당권변경',
      2: '2026년7월1일 제2100호',
      3: '2026년6월30일 변경계약',
      4: '채권최고액 금350,000,000',
    },
    lines: {},
  });
  sections['요약|2'].push({ no: '3-2', cols: {}, lines: {} });
  const doc = analyzeDoc(withSections(parsed, sections), await getContext(name));
  const mortgage = doc.mortgages_valid.find((item) => item.no === '3');

  assert.equal(mortgage.amount, 350000000);
  assert.deepEqual(mortgage.notes, [
    '최고액변경 240000000→300000000 (부기 3-1)',
    '최고액변경 300000000→350000000 (부기 3-2)',
  ]);
});

test('단위: 한글 금액·지분 정규화·지분 합', () => {
  for (const [text, amount] of unitCases.korean_amount) {
    assert.equal(korAmount(text).amount, amount, text);
  }
  for (const [text, expected] of unitCases.share_normalize) {
    assert.equal(normalizeShare(text), expected, text);
  }
  for (const [parts, expected] of unitCases.share_sum) {
    assert.equal(shareSum(parts), expected, parts.join('+'));
  }
});

test('단위: 권리자 줄 파싱·층 정규식·말소 대상 번호·열 머리글', () => {
  for (const item of unitCases.owner_party_parse) {
    const got = parseParty(item.text, item.roles).map((party) => ({
      role: party.role,
      name: party.name,
      id: party.id,
      share: party.share,
    }));
    assert.deepEqual(got, item.expect, item.text);
  }
  for (const item of unitCases.floors_regex) {
    assert.deepEqual(parseFloors(item.text), { structure: item.structure, floors: item.floors }, item.text);
  }
  for (const [purpose, expected] of unitCases.cancel_targets) {
    assert.deepEqual(parseCancelTargets(purpose), expected, purpose);
  }
  const header = unitCases.mortgage_header;
  assert.equal(
    mortgageHeader({
      creditor: header.creditor,
      amount: header.amountK * 1000,
      debtor: header.debtor,
      settle: header.first,
    }),
    header.expect,
  );
});

test('단위: 근저당 전부이전 7시나리오', () => {
  for (const scenario of unitCases.mortgage_transfer) {
    const result = buildMortgages(scenario.rows);
    const mortgage = result.mortgages[0];
    assert.equal(mortgage.creditor, scenario.expect.creditor, `${scenario.name}: creditor`);
    assert.equal(mortgage.amount, scenario.expect.amount, `${scenario.name}: amount`);
    assert.equal(mortgage.settle, scenario.expect.settle, `${scenario.name}: settle`);
    assert.deepEqual(
      mortgage.creditor_history.map((item) => item.creditor),
      scenario.expect.history,
      `${scenario.name}: history`,
    );
    if (scenario.expect.partial_transfer) {
      assert.equal(mortgage.partial_transfer, scenario.expect.partial_transfer, `${scenario.name}: partial`);
    }
    if (scenario.expect.review) {
      assert.equal(mortgage.review, true, `${scenario.name}: review`);
    }
  }
});

test('퍼지 ①: 공유 권리자 줄 형식이 어긋나면 예외 없이 NEEDS_REVIEW', async () => {
  const name = 'F04_토지_공유2인.pdf';
  const { parsed } = await getParsed(name);
  const sections = clone(parsed.sections);
  sections['갑구|'][0].cols[4] = '공유자 지분 2분의 1 가상일 가상도 시험시 예시로 1';
  const doc = analyzeDoc(withSections(parsed, sections), await getContext(name));

  assert.equal(doc.needsReview, true);
  assert.ok(doc.warnings.includes('W15'));
  assert.doesNotThrow(() => JSON.stringify(doc));
});

test('퍼지 ②: 이전 부기의 신 권리자를 읽지 못하면 예외 없이 NEEDS_REVIEW', async () => {
  const name = 'F05_토지_근저당전부이전.pdf';
  const { parsed } = await getParsed(name);
  const sections = clone(parsed.sections);
  const annex = sections['을구|'].find((entry) => entry.no === '1-1');
  annex.cols[4] = '근저당권자';
  const doc = analyzeDoc(withSections(parsed, sections), await getContext(name));

  assert.equal(doc.needsReview, true);
  assert.equal(doc.mortgages_valid[0].review, true);
  assert.ok(doc.warnings.includes('W17'));
});

test('퍼지 ③: 채권최고액 변경 금액을 읽지 못하면 예외 없이 NEEDS_REVIEW', async () => {
  const name = 'F01_토지_벡터말소.pdf';
  const { parsed } = await getParsed(name);
  const sections = clone(parsed.sections);
  const annex = sections['을구|'].find((entry) => entry.no === '3-1');
  annex.cols[4] = '채권최고액';
  const doc = analyzeDoc(withSections(parsed, sections), await getContext(name));
  const mortgage = doc.mortgages_valid.find((item) => item.no === '3');

  assert.equal(doc.needsReview, true);
  assert.equal(mortgage.review, true);
  assert.deepEqual(mortgage.notes, ['최고액변경 판독 실패 (부기 3-1)']);
  assert.ok(doc.warnings.includes('W16'));
});
