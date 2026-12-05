// P5: 파일 단위 추출 JSON → 소유자 시트 그룹 + 리포트. 골든 fixtures/groups 와 비교.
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
import { analyzeDoc } from '../src/domain/semantic.js';
import { groupFiles, ownerKey, viewOlderThanMonths, fileKey } from '../src/domain/grouping.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'fixtures', 'pdf');
const expectedDir = path.join(root, 'fixtures', 'expected');
const groupsDir = path.join(root, 'fixtures', 'groups');
const unitCases = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'unit_cases.json'), 'utf8'));
const RUN_DATE = '2026-12-05';

const pdfNames = fs.readdirSync(pdfDir).filter((name) => name.endsWith('.pdf')).sort();
const expectedExtractions = pdfNames.map((name) =>
  JSON.parse(fs.readFileSync(path.join(expectedDir, name.replace(/\.pdf$/, '.json')), 'utf8')),
);
const expectedGroups = JSON.parse(fs.readFileSync(path.join(groupsDir, 'expected_groups.json'), 'utf8'));
const expectedReport = JSON.parse(fs.readFileSync(path.join(groupsDir, 'expected_report.json'), 'utf8'));

const cache = new Map();
const rasterCache = new Map();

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

before(async () => {
  for (const name of pdfNames) await getParsed(name);
});

function minimalDoc(file, owners) {
  return {
    file,
    type: '토지',
    title_line: `[토지] ${file}`,
    view_dates: ['2026.11.20.'],
    producer: null,
    owner_auto: owners,
    owner_summary: [],
    properties: [
      {
        kind: 'land',
        address: `가상도 시험시 ${file}`,
        category: '전',
        area: 100,
        title_no: '1',
        title_rows: 1,
        title_struck: [],
      },
    ],
    mortgages_valid: [],
    excluded: [],
    gap_limits: [],
    gap_limit_purposes: [],
    lists: {},
    name_changes: {},
    warnings: [],
  };
}

function mortgage(overrides = {}) {
  return {
    no: '1',
    settle: '2026-01-01',
    amount: 100000000,
    debtor: '가상일',
    debtor_current: '가상일',
    creditor: '테스트은행',
    creditor_id: '990000-0000001',
    list_no: null,
    notes: [],
    creditor_history: [],
    ...overrides,
  };
}

test('P5 골든: expected 추출 JSON 8개 → expected_groups·expected_report 와 deepEqual', () => {
  const { sheets, report } = groupFiles(expectedExtractions, { runDate: RUN_DATE });

  assert.deepEqual(sheets, expectedGroups);
  assert.deepEqual(report, expectedReport);
});

test('P5 실제 파이프라인: P2 파싱 + P4 의미 해석 결과 → 같은 그룹·리포트', async () => {
  const extractions = [];
  for (const name of pdfNames) {
    const { parsed } = await getParsed(name);
    const withFile = { ...parsed, meta: { ...parsed.meta, file: name } };
    extractions.push(analyzeDoc(withFile, await getContext(name)));
  }

  const { sheets, report } = groupFiles(extractions, { runDate: RUN_DATE });

  assert.deepEqual(sheets, expectedGroups);
  assert.deepEqual(report, expectedReport);
});

test('소유자 키: unit_cases.owner_key 와 일치(동명이인·법인 상호변경 포함)', () => {
  for (const item of unitCases.owner_key) {
    assert.equal(
      JSON.stringify(ownerKey(item.a)) === JSON.stringify(ownerKey(item.b)),
      item.same,
      `${item.a.name} / ${item.b.name}: ${item.why}`,
    );
  }
});

test('법인 상호변경 후에도 키는 법인등록번호 그대로, 시트 제목만 현재 상호', () => {
  const f07 = expectedExtractions.find((doc) => doc.file.startsWith('F07'));
  const { sheets } = groupFiles([f07], { runDate: RUN_DATE });

  assert.deepEqual(sheets[0].key, ['C', '990000-0000100']);
  assert.equal(sheets[0].title, '주식회사테스트푸즈');
});

test('동명이인(이름 같고 생년월일 다름)은 다른 시트', () => {
  const a = minimalDoc('A.pdf', [
    { name: '가상일', id: '010203-*******', current_name: '가상일', is_corp: false, role: '소유자', share: null },
  ]);
  const b = minimalDoc('B.pdf', [
    { name: '가상일', id: '990101-*******', current_name: '가상일', is_corp: false, role: '소유자', share: null },
  ]);

  const { sheets } = groupFiles([a, b], { runDate: RUN_DATE });

  assert.equal(sheets.length, 2);
  assert.deepEqual(sheets.map((sheet) => sheet.key), [
    ['P', '가상일', '010203'],
    ['P', '가상일', '990101'],
  ]);
});

test('공유자 집합이 같은 PDF 둘은 1시트', () => {
  const owners = [
    { name: '가상일', id: '010203-*******', current_name: '가상일', is_corp: false, role: '공유자', share: '1/2' },
    { name: '가상사', id: '091011-*******', current_name: '가상사', is_corp: false, role: '공유자', share: '1/2' },
  ];
  const a = minimalDoc('A.pdf', owners);
  const b = minimalDoc('B.pdf', owners);

  const { sheets } = groupFiles([a, b], { runDate: RUN_DATE });

  assert.equal(sheets.length, 1);
  assert.deepEqual(sheets[0].files, ['A', 'B']);
  assert.equal(sheets[0].title, '가상일·가상사');
  assert.deepEqual(sheets[0].warnings, ['W21']);
});

test('단독↔공유가 같은 인물을 포함하면 양쪽에 related + W21', () => {
  const f01 = expectedExtractions.find((doc) => doc.file.startsWith('F01'));
  const f04 = expectedExtractions.find((doc) => doc.file.startsWith('F04'));
  const { sheets, report } = groupFiles([f01, f04], { runDate: RUN_DATE });

  const single = sheets.find((sheet) => sheet.title === '가상일');
  const shared = sheets.find((sheet) => sheet.title === '가상일·가상사');
  assert.deepEqual(single.related, ['가상일·가상사']);
  assert.deepEqual(shared.related, ['가상일']);
  assert.ok(report.files[fileKey(f01)].codes.includes('W21'));
  assert.ok(report.files[fileKey(f04)].codes.includes('W21'));
});

test('3개월 경계: unit_cases.view_date_3m 와 일치', () => {
  for (const [view, runDate, expected] of unitCases.view_date_3m) {
    assert.equal(viewOlderThanMonths(view, runDate, 3), expected, `${view} / ${runDate}`);
  }
});

test('같은 근저당 키인데 설정일이 다르면 1열 + W10', () => {
  const owner = [
    { name: '가상일', id: '010203-*******', current_name: '가상일', is_corp: false, role: '소유자', share: null },
  ];
  const a = minimalDoc('A.pdf', owner);
  const b = minimalDoc('B.pdf', owner);
  a.mortgages_valid = [mortgage({ settle: '2026-01-01' })];
  b.mortgages_valid = [mortgage({ settle: '2026-03-01' })];

  const { sheets, report } = groupFiles([a, b], { runDate: RUN_DATE });

  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].mortgages.length, 1);
  assert.equal(sheets[0].mortgages[0].first, '2026-01-01');
  assert.ok(report.files.A.codes.includes('W10'));
  assert.ok(report.files.B.codes.includes('W10'));
});

test('같은 법인 키인데 현재 상호 표기가 다르면 W11', () => {
  const a = minimalDoc('A.pdf', [
    { name: '주식회사테스트푸드', id: '990000-0000100', current_name: '주식회사테스트푸드', is_corp: true, role: '소유자', share: null },
  ]);
  const b = minimalDoc('B.pdf', [
    { name: '주식회사테스트푸즈', id: '990000-0000100', current_name: '주식회사테스트푸즈', is_corp: true, role: '소유자', share: null },
  ]);

  const { sheets, report } = groupFiles([a, b], { runDate: RUN_DATE });

  assert.equal(sheets.length, 1);
  assert.deepEqual(sheets[0].key, ['C', '990000-0000100']);
  assert.ok(report.files.A.codes.includes('W11'));
  assert.ok(report.files.B.codes.includes('W11'));
});

test('근저당 열이 8개를 넘으면 시트 W20', () => {
  const owner = [
    { name: '가상일', id: '010203-*******', current_name: '가상일', is_corp: false, role: '소유자', share: null },
  ];
  const doc = minimalDoc('A.pdf', owner);
  doc.mortgages_valid = Array.from({ length: 9 }, (_, index) =>
    mortgage({
      no: String(index + 1),
      settle: `2026-01-${String(index + 1).padStart(2, '0')}`,
      creditor: `채권자${index + 1}`,
      creditor_id: `990000-00000${String(index + 10).slice(-2)}`,
    }),
  );

  const { sheets, report } = groupFiles([doc], { runDate: RUN_DATE });

  assert.equal(sheets[0].mortgages.length, 9);
  assert.ok(sheets[0].warnings.includes('W20'));
  assert.ok(report.files.A.codes.includes('W20'));
});

test('P5 리포트도 W18(비평가 지목)을 파일 코드와 문구로 표시한다', () => {
  const owner = [
    { name: '가상일', id: '010203-*******', current_name: '가상일', is_corp: false, role: '소유자', share: null },
  ];
  const doc = minimalDoc('A.pdf', owner);
  doc.properties[0].category = '도로';
  doc.warnings = ['W18'];

  const { sheets, report } = groupFiles([doc], { runDate: RUN_DATE });

  assert.ok(report.files.A.codes.includes('W18'));
  assert.ok(report.files.A.messages.includes('가치평가 비대상 지목 포함'));
  assert.ok(sheets[0].warnings.includes('W18'));
});

test('stress_groups.json 은 P6 입력 형식(토지 12·건물 24·근저당 6)을 유지한다', () => {
  const stress = JSON.parse(fs.readFileSync(path.join(groupsDir, 'stress_groups.json'), 'utf8'));

  assert.equal(stress.length, 1);
  assert.deepEqual(stress[0].files, ['stress']);
  assert.equal(stress[0].mortgages.length, 6);
  assert.equal(stress[0].land.length, 12);
  assert.equal(stress[0].building.length, 24);
  for (const mortgage of stress[0].mortgages) {
    assert.equal(mortgage.amountK, Math.floor(mortgage.amount / 1000));
    assert.match(mortgage.header, /^[^\n]+\n금[\d,]+천원\n채무자:[^\n]+\n\(\d{4}\.\d{2}\.\d{2}\)$/);
  }
});
