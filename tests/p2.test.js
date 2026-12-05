// P2: 구역별 항목(entry) 묶음, 쪽 걸침 병합, 문서 메타·요약면
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../src/pdf/compat.js';
import { pdfToPageModel } from '../src/pdf/adapter.js';
import { buildZones } from '../src/pdf/layout.js';
import { parseDoc } from '../src/parse/doc.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'fixtures', 'pdf');
const entriesDir = path.join(root, 'fixtures', 'entries');
const expectedDir = path.join(root, 'fixtures', 'expected');

const fixtureNames = fs
  .readdirSync(pdfDir)
  .filter((name) => name.endsWith('.pdf'))
  .sort();

const cache = new Map();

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
    cache.set(name, { model, zones, parsed: parseDoc(model, zones) });
  }
  return cache.get(name);
}

/** 테스트 비교용: entries 골든의 strike 는 P3 담당이므로 제외한다. */
function entryShape(entry) {
  return {
    no: entry.no,
    page: entry.page,
    spans: entry.spans ?? null,
    list: entry.list ?? null,
    cols: entry.cols,
  };
}

before(async () => {
  for (const name of fixtureNames) await getParsed(name);
});

for (const name of fixtureNames) {
  test(`${name}: entries(번호·페이지·spans·목록·칸 텍스트)가 골든과 완전 일치`, async () => {
    const { parsed } = await getParsed(name);
    const expected = readJson(path.join(entriesDir, fixtureBase(name) + '.json')).sections;

    assert.deepEqual(Object.keys(parsed.sections).sort(), Object.keys(expected).sort(), '섹션 키');
    for (const key of Object.keys(expected)) {
      const got = parsed.sections[key].map(entryShape);
      const want = expected[key].map((entry) => ({
        no: entry.no,
        page: entry.page,
        spans: entry.spans ?? null,
        list: entry.list ?? null,
        cols: entry.cols,
      }));
      assert.deepEqual(got, want, `${name} / ${key}`);
    }
  });
}

test('8개 픽스처의 type·view_dates·title_line·고유번호 메타가 골든과 일치', async () => {
  for (const name of fixtureNames) {
    const { parsed } = await getParsed(name);
    const expected = readJson(path.join(expectedDir, fixtureBase(name) + '.json'));
    assert.equal(parsed.status, 'OK', `${name}: status`);
    assert.equal(parsed.meta.type, expected.type, `${name}: type`);
    assert.deepEqual(parsed.meta.view_dates, expected.view_dates, `${name}: view_dates`);
    assert.equal(parsed.meta.title_line, expected.title_line, `${name}: title_line`);
    assert.match(parsed.meta.serial, /^\d{4}-\d{4}-\d{6}$/, `${name}: 고유번호`);
  }
});

test('8개 픽스처의 owner_summary 가 골든과 일치', async () => {
  for (const name of fixtureNames) {
    const { parsed } = await getParsed(name);
    const expected = readJson(path.join(expectedDir, fixtureBase(name) + '.json'));
    assert.deepEqual(parsed.ownerSummary, expected.owner_summary, `${name}: owner_summary`);
  }
});

test('8개 픽스처의 summary_sets·lists(rows·active·match·active_texts)가 골든과 일치', async () => {
  for (const name of fixtureNames) {
    const { parsed } = await getParsed(name);
    const expected = readJson(path.join(expectedDir, fixtureBase(name) + '.json'));
    assert.deepEqual(parsed.summarySets, expected.summary_sets, `${name}: summary_sets`);
    assert.deepEqual(parsed.lists, expected.lists, `${name}: lists`);
  }
});

test('쪽 걸침: F01 을구 1번·공동담보목록 행, F02 을구 1번이 한 항목으로 병합된다', async () => {
  const f01 = await getParsed('F01_토지_벡터말소.pdf');
  const eul1 = f01.parsed.sections['을구|'].find((entry) => entry.no === '1' && entry.page === 1);
  assert.deepEqual(eul1.spans, [1, 2], 'F01 을구 1번 spans');

  const listEntries = f01.parsed.sections['공동담보목록|'];
  const list1 = listEntries.find((entry) => entry.no === '1' && entry.list === '2026-100');
  assert.deepEqual(list1.spans, [2, 3], 'F01 공동담보목록 2026-100 1번 spans');
  assert.ok(
    listEntries.some((entry) => entry.no === '2' && entry.list === '2026-50' && JSON.stringify(entry.spans) === '[2,2]'),
    'F01 같은 쪽에서 이어지는 항목도 spans [2,2]',
  );

  const f02 = await getParsed('F02_건물_같은층2행_쪽걸침.pdf');
  const f02eul = f02.parsed.sections['을구|'].filter((entry) => entry.no === '1');
  assert.equal(f02eul.length, 1, 'F02 을구 1번은 한 항목');
  assert.deepEqual(f02eul[0].spans, [1, 2], 'F02 을구 1번 spans');
  assert.ok(f02eul[0].cols[4].includes('샘플리 77-1'), 'F02 을구 1번 본문이 이어져야 한다');
});

test('공동담보목록 2줄 머리글(생성원인/변경·소멸)은 항목 텍스트에 들어가지 않는다', async () => {
  const { parsed } = await getParsed('F01_토지_벡터말소.pdf');
  const entries = parsed.sections['공동담보목록|'];
  assert.ok(entries.length >= 6);
  for (const entry of entries) {
    const all = Object.values(entry.cols).join(' ');
    assert.ok(!all.includes('생성원인'), `${entry.no}: 생성원인 혼입`);
    assert.ok(!all.includes('변경/소멸'), `${entry.no}: 변경/소멸 혼입`);
  }
  const first = entries.find((entry) => entry.no === '1' && entry.list === '2026-50');
  assert.equal(first.cols[1], '[토지] 가상도 시험시 연습면 연습리 12');
  assert.equal(first.cols[3], '1');
});

test('E01: 텍스트가 없는 PDF는 FAILED E01', () => {
  const page = { n: 1, w: 595, h: 842, words: [], vsegs: [], hsegs: [], images: [] };
  assert.deepEqual(parseDoc({ producer: null, pages: [page] }, []), {
    status: 'FAILED',
    code: 'E01',
  });
});

test('E02: 등기사항전부증명서가 없는 PDF는 FAILED E02', () => {
  const words = [{ text: '고유번호', x0: 24, x1: 60, top: 100, bottom: 110, size: 10 }];
  for (let i = 0; i < 60; i += 1) {
    words.push({ text: '가상', x0: 24 + (i % 10) * 20, x1: 44 + (i % 10) * 20, top: 120 + Math.floor(i / 10) * 12, bottom: 130 + Math.floor(i / 10) * 12, size: 10 });
  }
  const page = { n: 1, w: 595, h: 842, words, vsegs: [], hsegs: [], images: [] };
  assert.deepEqual(parseDoc({ producer: null, pages: [page] }, []), {
    status: 'FAILED',
    code: 'E02',
  });
});

test('E03: 부동산 구분 줄을 제거하면 FAILED E03', async () => {
  const { model, zones } = await getParsed('F01_토지_벡터말소.pdf');
  const pages = model.pages.map((page, i) => ({
    ...page,
    words:
      i === 0
        ? page.words.filter((w) => !(w.text === '토지' && w.top < 120) && !(w.text === '-' && w.top > 88 && w.top < 96))
        : page.words,
  }));
  assert.deepEqual(parseDoc({ ...model, pages }, zones), { status: 'FAILED', code: 'E03' });
});

test('E04: 표제부 구역이 없으면 FAILED E04', async () => {
  const { model, zones } = await getParsed('F01_토지_벡터말소.pdf');
  const withoutTitle = zones.filter((zone) => zone.band !== '표제부');
  assert.deepEqual(parseDoc(model, withoutTitle), { status: 'FAILED', code: 'E04' });
});

test('처리 중 예외가 나도 던지지 않고 FAILED E99 를 돌려준다', () => {
  const broken = {
    pages: [
      {
        n: 1,
        w: 595,
        h: 842,
        get words() {
          throw new Error('boom');
        },
      },
    ],
  };
  const result = parseDoc(broken, []);
  assert.equal(result.status, 'FAILED');
  assert.equal(result.code, 'E99');
});
