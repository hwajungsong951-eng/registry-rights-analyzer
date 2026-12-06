// P9: 종단 회귀. 8개 합성 PDF → ZIP → xlsx 정답·리포트 일치, 오류 5종 비치명 처리.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { unzipSync, strFromU8 } from 'fflate';
import { createCanvas } from '@napi-rs/canvas';
import '../src/pdf/compat.js';
import { pdfToPageModel } from '../src/pdf/adapter.js';
import { runBatch, pageFeatureWarnings } from '../src/batch/pipeline.js';
import { dumpSheet } from './helpers/miniCalc.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'fixtures', 'pdf');
const expectedDir = path.join(root, 'fixtures', 'expected');
const groupsDir = path.join(root, 'fixtures', 'groups');
const cellsDir = path.join(root, 'fixtures', 'xlsx_cells');
const RUN_DATE = '2026-12-05';

const templateBuf = fs.readFileSync(path.join(root, 'template_blank.xlsx'));
const mapping = JSON.parse(fs.readFileSync(path.join(root, 'cell_mapping.json'), 'utf8'));
const expectedReport = JSON.parse(fs.readFileSync(path.join(groupsDir, 'expected_report.json'), 'utf8'));
const normalNames = fs.readdirSync(pdfDir).filter((name) => name.endsWith('.pdf')).sort();
const expectedExtractions = normalNames.map((name) =>
  JSON.parse(fs.readFileSync(path.join(expectedDir, name.replace(/\.pdf$/, '.json')), 'utf8')),
);

const file = (name, data) => ({
  name,
  data: data || new Uint8Array(fs.readFileSync(path.join(pdfDir, name))),
});
const normalFiles = normalNames.map((name) => file(name));

let mainPromise;
function mainBatch() {
  if (!mainPromise) {
    mainPromise = runBatch(normalFiles, {
      template: templateBuf,
      mapping,
      runDate: RUN_DATE,
      createCanvas,
    });
  }
  return mainPromise;
}

function closeTo(actual, expected, message) {
  assert.equal(typeof actual, 'number', `${message}: 숫자 아님`);
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} != ${expected}`);
}

function compareWithGolden(actual, golden, label) {
  assert.equal(actual.scale, golden.scale, `${label}: 인쇄배율`);
  assert.deepEqual(actual.merges, golden.merges, `${label}: 병합`);
  assert.deepEqual(Object.keys(actual.cells).sort(), Object.keys(golden.cells).sort(), `${label}: 셀 목록`);
  for (const key of Object.keys(golden.cells)) {
    const got = actual.cells[key];
    const want = golden.cells[key];
    if (want.f) {
      assert.equal(got.f, want.f, `${label} ${key}: 수식`);
      closeTo(got.v, want.v, `${label} ${key}`);
    } else {
      assert.deepEqual(got.v, want.v, `${label} ${key}: 값`);
    }
  }
}

test('e2e: 8개 PDF → ZIP 5개 xlsx + 리포트, 셀 정답·리포트 일치', async () => {
  const { zipBlob, report, timingMs } = await mainBatch();
  const zip = unzipSync(new Uint8Array(await zipBlob.arrayBuffer()));
  const xlsxNames = Object.keys(zip).filter((name) => name.endsWith('.xlsx')).sort();
  assert.equal(xlsxNames.length, 5);
  assert.ok(Object.keys(zip).includes('처리결과_리포트.csv'));
  assert.ok(Object.keys(zip).includes('오류_리포트.txt'));

  const goldenNames = ['정답_01', '정답_02', '정답_03', '정답_04', '정답_05'];
  for (let i = 0; i < xlsxNames.length; i += 1) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(zip[xlsxNames[i]]));
    const golden = JSON.parse(fs.readFileSync(path.join(cellsDir, `${goldenNames[i]}.json`), 'utf8'));
    compareWithGolden(dumpSheet(wb.getWorksheet('양식')), golden, goldenNames[i]);
  }

  for (const [key, want] of Object.entries(expectedReport.files)) {
    assert.equal(report.files[key].grade, want.grade, `${key}: 등급`);
    assert.deepEqual(report.files[key].codes, want.codes, `${key}: 코드`);
  }
  assert.deepEqual(
    report.sheets.map(({ title, files, related, warnings }) => ({ title, files, related, warnings })),
    expectedReport.sheets,
  );
  assert.ok(report.stale.some((row) => row.file.startsWith('F08')), '3개월 초과');
  assert.ok(Number.isFinite(timingMs), '처리 시간');
});

test('e2e 오류 1: 빈 PDF는 E01, 나머지는 계속', async () => {
  const emptyPage = { n: 1, w: 595.28, h: 841.89, words: [], vsegs: [], hsegs: [], images: [] };
  let calls = 0;
  const result = await runBatch(
    [file('정상.pdf', fs.readFileSync(path.join(pdfDir, normalNames[0]))), file('빈.pdf', new Uint8Array([0x25, 0x50]))],
    {
      template: templateBuf,
      mapping,
      runDate: RUN_DATE,
      createCanvas,
      readPdf: async (bytes, meta) => {
        calls += 1;
        if (meta.name === '빈.pdf') return { producer: null, info: {}, pdfVersion: '1.4', pages: [emptyPage] };
        return pdfToPageModel(bytes);
      },
    },
  );
  assert.equal(calls, 2);
  assert.equal(result.report.files['빈'].grade, 'FAILED');
  assert.deepEqual(result.report.files['빈'].codes, ['E01']);
  assert.ok(result.report.sheets.length >= 1, '정상 PDF는 계속 처리');
});

test('e2e 오류 2: 비PDF는 E99로 보고하고 죽지 않는다', async () => {
  const result = await runBatch([{ name: '비PDF.pdf', data: new Uint8Array([1, 2, 3, 4]) }], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
  });
  assert.equal(result.report.files['비PDF'].grade, 'FAILED');
  assert.deepEqual(result.report.files['비PDF'].codes, ['E99']);
  assert.equal(result.report.sheets.length, 0);
  assert.equal(result.zipBlob, null, '시트가 0개면 ZIP 을 만들지 않는다.');
  assert.ok(result.reportBlob, '대신 리포트 텍스트를 만든다.');
  const reportText = strFromU8(new Uint8Array(await result.reportBlob.arrayBuffer()));
  assert.match(reportText, /실패 1개/);
});

test('e2e 오류 3: 중복 업로드는 W27로 보고하고 1번만 처리', async () => {
  const result = await runBatch([file(normalNames[0]), file(normalNames[0])], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
  });
  assert.equal(result.report.duplicates.length, 1);
  assert.equal(result.report.duplicates[0].code, 'W27');
  assert.equal(result.report.fileList.length, 1);
  assert.equal(result.report.sheets.length, 1);
});

test('e2e 오류 3-1: 파일명이 달라도 내용이 같으면(=SHA-256) W27 중복', async () => {
  const bytes = fs.readFileSync(path.join(pdfDir, normalNames[0]));
  const result = await runBatch(
    [file('첫번째.pdf', bytes), file('두번째.pdf', bytes)],
    {
      template: templateBuf,
      mapping,
      runDate: RUN_DATE,
      createCanvas,
    },
  );
  assert.equal(result.report.duplicates.length, 1);
  assert.equal(result.report.duplicates[0].code, 'W27');
  assert.equal(result.report.duplicates[0].file, '두번째');
  assert.equal(result.report.duplicates[0].firstNo, 1);
  assert.equal(result.report.fileList.length, 1);
});

test('e2e 오류 3-2: 파일명이 같아도 내용이 다르면 중복이 아니고 둘 다 처리', async () => {
  const first = fs.readFileSync(path.join(pdfDir, normalNames[0]));
  const second = fs.readFileSync(path.join(pdfDir, normalNames[1]));
  const result = await runBatch(
    [file('같은이름.pdf', first), file('같은이름.pdf', second)],
    {
      template: templateBuf,
      mapping,
      runDate: RUN_DATE,
      createCanvas,
    },
  );
  assert.equal(result.report.duplicates.length, 0);
  assert.equal(result.report.fileList.length, 2);
  assert.equal(Object.keys(result.report.files).length, 2);
});

test('e2e 오류 4: 양식 변조는 E07로 시작 중단', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(templateBuf);
  wb.getWorksheet('양식').getCell('B5').value = '다른 머리글';
  const tampered = Buffer.from(await wb.xlsx.writeBuffer());
  const result = await runBatch([file(normalNames[0])], {
    template: tampered,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
  });
  assert.equal(result.zipBlob, null);
  assert.equal(result.report.template.error.code, 'E07');
  assert.equal(Object.keys(result.report.files).length, 0);
});

test('e2e 오류 5: 3개월 초과 F08은 W14 경고 후 계속', async () => {
  const result = await runBatch([file(normalNames[7])], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
  });
  const key = normalNames[7].replace(/\.pdf$/i, '');
  assert.ok(result.report.files[key].codes.includes('W14'));
  assert.ok(result.report.stale.some((row) => row.file === key));
});

test('P9 보완: 회전 페이지·곡선 경로는 W25·W26 경고를 남긴다', async () => {
  assert.deepEqual(pageFeatureWarnings({ pages: [{ rotation: 90 }] }), ['W25']);
  assert.deepEqual(pageFeatureWarnings({ pages: [{ curves: true }] }), ['W26']);
  assert.deepEqual(pageFeatureWarnings({ pages: [{ rotation: 0, curves: false }] }), []);

  const result = await runBatch([file(normalNames[0])], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
    readPdf: async (bytes) => {
      const model = await pdfToPageModel(bytes);
      model.pages[0] = { ...model.pages[0], rotation: 90, curves: true };
      return model;
    },
  });
  const key = normalNames[0].replace(/\.pdf$/i, '');
  assert.ok(result.report.files[key].codes.includes('W25'));
  assert.ok(result.report.files[key].codes.includes('W26'));
});

test('e2e 비식별: 리포트 CSV·진단 JSON에 합성 이름·식별번호·주소가 없다', async () => {
  const { zipBlob, report } = await mainBatch();
  const zip = unzipSync(new Uint8Array(await zipBlob.arrayBuffer()));
  const csv = strFromU8(zip['처리결과_리포트.csv']);
  const diagnostics = JSON.stringify(report.diagnostics);

  const sensitive = new Set();
  for (const doc of expectedExtractions) {
    for (const owner of doc.owner_auto || []) {
      sensitive.add(owner.name);
      sensitive.add(owner.current_name);
      sensitive.add(owner.id);
    }
    for (const property of doc.properties || []) sensitive.add(property.address);
    for (const mortgage of doc.mortgages_valid || []) {
      sensitive.add(mortgage.creditor);
      sensitive.add(mortgage.debtor);
      sensitive.add(mortgage.creditor_id);
    }
  }

  for (const value of sensitive) {
    if (!value || String(value).length < 2) continue;
    assert.equal(csv.includes(String(value)), false, `CSV 에 민감 문자열: ${value}`);
    assert.equal(diagnostics.includes(String(value)), false, `진단에 민감 문자열: ${value}`);
  }
  assert.match(csv, /\*\*/, '마스킹 표시가 있어야 한다.');
});
