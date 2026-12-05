// P7: 일괄 처리(파일별 격리) · 리포트 · ZIP · 비식별 진단. 먼저 이 테스트를 실패시킨 뒤 구현한다.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { unzipSync, strFromU8 } from 'fflate';
import { createCanvas } from '@napi-rs/canvas';
import '../src/pdf/compat.js';
import { pdfToPageModel } from '../src/pdf/adapter.js';
import { runBatch, isOriginalRegistryPdf, isViewingCopy } from '../src/batch/pipeline.js';
import { buildDiagnostics } from '../src/ui/diag.js';
import { groupFiles, applyManualAssignments } from '../src/domain/grouping.js';
import { validateTemplate } from '../src/excel/mapping.js';
import { strings } from '../src/ui/strings.js';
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
const expectedGroups = JSON.parse(fs.readFileSync(path.join(groupsDir, 'expected_groups.json'), 'utf8'));

const normalNames = fs.readdirSync(pdfDir).filter((name) => name.endsWith('.pdf')).sort();
const expectedExtractions = normalNames.map((name) =>
  JSON.parse(fs.readFileSync(path.join(expectedDir, name.replace(/\.pdf$/, '.json')), 'utf8')),
);
const file = (name) => ({ name, data: new Uint8Array(fs.readFileSync(path.join(pdfDir, name))) });
const normalFiles = normalNames.map(file);

let fullPromise;
function fullBatch() {
  if (!fullPromise) {
    fullPromise = runBatch(normalFiles, {
      template: templateBuf,
      mapping,
      runDate: RUN_DATE,
      createCanvas,
    });
  }
  return fullPromise;
}

function unzip(buffer) {
  return unzipSync(new Uint8Array(buffer));
}

function closeTo(actual, expected, message) {
  assert.equal(typeof actual, 'number', `${message}: 숫자 아님 (${actual})`);
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} != ${expected}`);
}

function compareWithGolden(actual, golden, label) {
  assert.equal(actual.scale, golden.scale, `${label}: 인쇄배율`);
  assert.deepEqual(actual.merges, golden.merges, `${label}: 병합 목록`);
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

async function mutateTemplate(mutator) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(templateBuf);
  const ws = wb.getWorksheet('양식');
  mutator(ws, wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('8개 PDF 일괄 처리: ZIP에 xlsx 5개 + 리포트 2개, 등급·코드·시트 구성 일치', async () => {
  const { zipBlob, report, timingMs } = await fullBatch();
  assert.ok(zipBlob && typeof zipBlob.arrayBuffer === 'function');
  const zip = unzip(Buffer.from(await zipBlob.arrayBuffer()));
  const names = Object.keys(zip).sort();
  const xlsx = names.filter((name) => name.endsWith('.xlsx'));
  assert.deepEqual(xlsx, [
    '차주001_권리분석.xlsx',
    '차주002_권리분석.xlsx',
    '차주003_권리분석.xlsx',
    '차주004_권리분석.xlsx',
    '차주005_권리분석.xlsx',
  ]);
  assert.ok(names.includes('처리결과_리포트.csv'));
  assert.ok(names.includes('오류_리포트.txt'));

  // ZIP 안 파일명에 입력 PDF 이름·사람 이름·지번이 들어가지 않는다.
  for (const name of names) {
    assert.ok(!/F0\d|가상|테스트|연습리|샘플리/.test(name), `비식별 위반: ${name}`);
  }

  for (const [fileKey, want] of Object.entries(expectedReport.files)) {
    const got = report.files[fileKey];
    assert.ok(got, `리포트에 ${fileKey} 없음`);
    assert.equal(got.grade, want.grade, `${fileKey}: 등급`);
    assert.deepEqual(got.codes, want.codes, `${fileKey}: 코드`);
  }
  assert.deepEqual(
    report.sheets.map(({ title, files, related, warnings }) => ({ title, files, related, warnings })),
    expectedReport.sheets,
  );
  assert.equal(report.viewBadge, false);
  assert.deepEqual(report.stale.map((row) => row.file), ['F08_토지_래스터말소_3개월초과']);
  assert.match(report.stale[0].message, /3개월 초과/);
  assert.equal(report.failed.length, 0);
  assert.ok(Number.isFinite(timingMs) && timingMs >= 0, '처리 시간 보고');
  assert.deepEqual(report.sheets.map((sheet) => sheet.mortgageCount), [3, 3, 4, 3, 3]);
  assert.deepEqual(report.sheets.map((sheet) => sheet.rowCount), [2, 3, 3, 1, 1]);
});

test('ZIP 안 xlsx 5개가 P6 정답 셀(수식·값·병합·배율)과 일치', async () => {
  const { zipBlob } = await fullBatch();
  const zip = unzip(Buffer.from(await zipBlob.arrayBuffer()));
  const xlsxNames = Object.keys(zip)
    .filter((name) => name.endsWith('.xlsx'))
    .sort();
  const goldenNames = ['정답_01', '정답_02', '정답_03', '정답_04', '정답_05'];
  for (let i = 0; i < xlsxNames.length; i += 1) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(zip[xlsxNames[i]]));
    const dump = dumpSheet(wb.getWorksheet('양식'));
    const golden = JSON.parse(fs.readFileSync(path.join(cellsDir, `${goldenNames[i]}.json`), 'utf8'));
    compareWithGolden(dump, golden, goldenNames[i]);
  }
});

test('격리: 정상 7개는 그대로 처리되고 E01·E02·예외 1개는 FAILED, 예외 전파 0', async () => {
  const partialWords = [{ text: '고유번호', x0: 24, x1: 60, top: 100, bottom: 110, size: 10 }];
  for (let i = 0; i < 60; i += 1) {
    partialWords.push({
      text: '가상',
      x0: 24 + (i % 10) * 20,
      x1: 44 + (i % 10) * 20,
      top: 120 + Math.floor(i / 10) * 12,
      bottom: 130 + Math.floor(i / 10) * 12,
      size: 10,
    });
  }
  const injected = [
    ...normalNames.slice(0, 7).map(file),
    { name: '스캔_빈.pdf', data: new Uint8Array([0x25, 0x50, 0x41]) },
    { name: '일부사항.pdf', data: new Uint8Array([0x25, 0x50, 0x42]) },
    { name: '예외.pdf', data: new Uint8Array([0x25, 0x50, 0x43]) },
  ];
  const readPdf = async (bytes, meta) => {
    if (meta.name.startsWith('스캔')) {
      return { producer: null, pages: [{ n: 1, w: 595, h: 842, words: [], vsegs: [], hsegs: [], images: [] }] };
    }
    if (meta.name.startsWith('일부')) {
      return {
        producer: null,
        pages: [{ n: 1, w: 595, h: 842, words: partialWords, vsegs: [], hsegs: [], images: [] }],
      };
    }
    if (meta.name.startsWith('예외')) throw new Error('boom: 합성 예외');
    return pdfToPageModel(bytes);
  };

  const { report, zipBlob } = await runBatch(injected, {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
    readPdf,
  });

  const byPrefix = (prefix) =>
    Object.entries(report.files).find(([fileKey]) => fileKey.startsWith(prefix))[1];
  assert.equal(byPrefix('스캔').grade, 'FAILED');
  assert.deepEqual(byPrefix('스캔').codes, ['E01']);
  assert.equal(byPrefix('일부').grade, 'FAILED');
  assert.deepEqual(byPrefix('일부').codes, ['E02']);
  assert.equal(byPrefix('예외').grade, 'FAILED');
  assert.deepEqual(byPrefix('예외').codes, ['E99']);
  assert.equal(report.failed.length, 3);

  for (const name of normalNames.slice(0, 7)) {
    const key = name.replace(/\.pdf$/i, '');
    const want = expectedReport.files[key];
    assert.equal(report.files[key].grade, want.grade, `${name}: 등급`);
    assert.deepEqual(report.files[key].codes, want.codes, `${name}: 코드`);
  }
  assert.equal(report.sheets.length, 5);

  const zip = unzip(Buffer.from(await zipBlob.arrayBuffer()));
  assert.equal(Object.keys(zip).filter((name) => name.endsWith('.xlsx')).length, 5);
  const errorText = strFromU8(zip['오류_리포트.txt']);
  assert.match(errorText, /E01/);
  assert.match(errorText, /E02/);
  assert.match(errorText, /E99/);
  assert.ok(!errorText.includes('스캔_빈'), '오류 리포트에 입력 파일명이 들어가면 안 된다.');
  assert.ok(!errorText.includes('boom'), '예외 원문이 오류 리포트로 새면 안 된다.');
});

test('비식별 진단: 실제 8개 PDF 진단 JSON에 이름·번호·지번·주소·금액이 0회', async () => {
  const { report } = await fullBatch();
  const diagnostics = report.diagnostics;
  const json = JSON.stringify(diagnostics);

  const sensitive = new Set();
  for (const doc of expectedExtractions) {
    for (const owner of doc.owner_auto || []) {
      sensitive.add(owner.name);
      sensitive.add(owner.current_name);
      sensitive.add(owner.id);
    }
    for (const owner of doc.owner_summary || []) {
      sensitive.add(owner.name);
      sensitive.add(owner.id);
    }
    for (const property of doc.properties || []) {
      sensitive.add(property.address);
      sensitive.add(property.structure);
    }
    for (const mortgage of doc.mortgages_valid || []) {
      sensitive.add(mortgage.creditor);
      sensitive.add(mortgage.debtor);
      sensitive.add(mortgage.debtor_current);
      sensitive.add(mortgage.creditor_id);
      sensitive.add(String(mortgage.amount));
      sensitive.add(String(Math.floor(mortgage.amount / 1000)));
    }
    sensitive.add(doc.title_line);
  }

  for (const value of sensitive) {
    if (!value || String(value).length < 2) continue;
    assert.equal(json.includes(String(value)), false, `진단 JSON에 민감 문자열: ${value}`);
  }

  assert.equal(diagnostics.files.length, 8);
  assert.ok(diagnostics.totals.pages > 0);
  assert.ok(diagnostics.totals.entries > 0);
  const allowed = new Set([
    'no',
    'type',
    'grade',
    'failed',
    'pages',
    'zones',
    'columnBounds',
    'entries',
    'strikes',
    'warnings',
    'summaryDiff',
  ]);
  for (const item of diagnostics.files) {
    for (const key of Object.keys(item)) assert.ok(allowed.has(key), `허용하지 않은 진단 필드: ${key}`);
  }
});

test('buildDiagnostics 는 허용 필드만 복사한다(자유 텍스트·이름·주소·금액 주입 무시)', () => {
  const diagnostics = buildDiagnostics(
    [
      {
        no: 1,
        type: '토지',
        grade: 'OK_WITH_WARNINGS',
        failed: false,
        pages: 2,
        zones: 3,
        columnBounds: 18,
        entries: { title: 1, gap: 2, eul: 1, lists: 0, summary1: 1, summary2: 1 },
        strikes: { total: 4, full: 2, partial: 1, none: 1 },
        warnings: ['W07'],
        errors: [],
        summaryDiff: { count: 0, kinds: [] },
        file: '가상비밀.pdf',
        name: '가상비밀',
        address: '가상도 비밀리 1',
        amount: 987654321,
        message: '가상비밀 주소',
      },
    ],
    { runDate: RUN_DATE },
  );
  const json = JSON.stringify(diagnostics);
  for (const forbidden of ['가상비밀', '가상도', '987654321']) {
    assert.equal(json.includes(forbidden), false, `진단에 ${forbidden} 포함`);
  }
  assert.deepEqual(diagnostics.files[0].warnings, ['W07']);
  assert.equal(diagnostics.files[0].no, 1);
  assert.equal(diagnostics.run_date, RUN_DATE);
});

test('양식 핵심 머리글(구분·소재지·근저당·합계 행)이 다르면 E07 시작 중단 + 사용자 문구', async () => {
  const cases = [
    ['B5', '다른 소재지'],
    ['C5', '다른 구분'],
    ['P5', '다른 합계'],
    ['A38', '다른 소계'],
    ['A39', '다른 합계'],
  ];
  for (const [cell, value] of cases) {
    const tampered = await mutateTemplate((ws) => {
      ws.getCell(cell).value = value;
    });
    const { zipBlob, report } = await runBatch([file(normalNames[0])], {
      template: tampered,
      mapping,
      runDate: RUN_DATE,
      createCanvas,
    });
    assert.equal(zipBlob, null, `${cell}: 시작 중단`);
    assert.equal(report.template.ok, false, `${cell}: 양식 오류`);
    assert.equal(report.template.error.code, 'E07', `${cell}: E07`);
    assert.match(
      report.template.error.message,
      new RegExp(strings.templateStructureMismatch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `${cell}: 사용자 문구`,
    );
    assert.ok(report.template.error.cells.includes(cell), `${cell}: 셀 주소`);
    assert.equal(Object.keys(report.files).length, 0, `${cell}: PDF 처리 안 함`);
  }
});

test('입력 칸 수식(E07)도 사용자 문구와 셀 주소로 리포트에 표시', async () => {
  const tampered = await mutateTemplate((ws) => {
    ws.getCell('A2').value = { formula: '"가상"&"제목"' };
  });
  const { zipBlob, report } = await runBatch([file(normalNames[0])], {
    template: tampered,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
  });
  assert.equal(zipBlob, null);
  assert.equal(report.template.error.code, 'E07');
  assert.ok(report.template.error.cells.includes('A2'));
  assert.match(report.template.error.message, /A2/);
  assert.equal(Object.keys(report.files).length, 0);
});

test('병합·너비 차이는 경고만 하고 처리를 계속한다', async () => {
  const widened = await mutateTemplate((ws) => {
    ws.getColumn('B').width = 20;
  });
  const { zipBlob, report } = await runBatch([file(normalNames[0])], {
    template: widened,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
  });
  assert.ok(zipBlob, '너비 차이는 중단하지 않는다.');
  assert.equal(report.template.ok, true);
  assert.ok(report.template.warnings.some((warning) => warning.code === 'WIDTH_MISMATCH'));
  assert.equal(report.failed.length, 0);

  const unmerged = await mutateTemplate((ws) => {
    ws.unMergeCells('G41:L41');
  });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(unmerged);
  const validation = validateTemplate(wb.getWorksheet('양식'), mapping);
  assert.equal(validation.ok, true, '병합 차이는 E07 이 아니다.');
  assert.ok(validation.warnings.some((warning) => warning.code === 'MERGE_MISMATCH'));
});

test('수동 보정: PDF를 다른 시트로 옮기면 그룹이 바뀌고 변경이 기록된다', async () => {
  const assignments = { [normalNames[1]]: '가상일' };
  const { report } = await runBatch([file(normalNames[0]), file(normalNames[1])], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
    assignments,
  });
  assert.equal(report.sheets.length, 1);
  assert.equal(report.sheets[0].title, '가상일');
  assert.deepEqual(
    [...report.sheets[0].files].sort(),
    [normalNames[0].replace(/\.pdf$/i, ''), normalNames[1].replace(/\.pdf$/i, '')].sort(),
  );
  assert.deepEqual(report.manualChanges, [
    { file: normalNames[1].replace(/\.pdf$/i, ''), from: '가상이', to: '가상일' },
  ]);
});

test('applyManualAssignments 는 옮긴 PDF를 대상 제목 그룹으로 합치고 빈 그룹을 없앤다', () => {
  const { sheets } = groupFiles(expectedExtractions, { runDate: RUN_DATE });
  const target = '가상일';
  const moved = normalNames[1].replace(/\.pdf$/i, '');
  const groups = applyManualAssignments(sheets, { [moved]: target });
  assert.ok(groups.some((group) => group.title === target && group.files.includes(moved)));
  assert.ok(!groups.some((group) => group.title === '가상이'));
});

test('Abort: 첫 파일 뒤 취소하면 남은 파일을 처리하지 않고 ZIP을 만들지 않는다', async () => {
  const controller = new AbortController();
  let lastDone = 0;
  const { zipBlob, report } = await runBatch(normalFiles.slice(0, 3), {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
    signal: controller.signal,
    onProgress: ({ done }) => {
      lastDone = done;
      if (done === 1) controller.abort();
    },
  });
  assert.equal(report.cancelled, true);
  assert.equal(lastDone, 1);
  assert.equal(zipBlob, null);
  assert.equal(report.fileList.length, 1);
});

test('열람용 워터마크가 있는 PDF는 리포트에 열람용 기준 배지를 단다', async () => {
  const page = {
    n: 1,
    w: 595,
    h: 842,
    words: [{ text: '열람용', x0: 24, x1: 60, top: 100, bottom: 110, size: 10 }],
    vsegs: [],
    hsegs: [],
    images: [],
  };
  assert.equal(isViewingCopy({ pages: [page] }), true);
  const { report } = await runBatch([{ name: '열람.pdf', data: new Uint8Array() }], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
    readPdf: async () => ({ producer: null, pages: [page] }),
  });
  assert.equal(report.viewBadge, true);
});

test('원본 PDF 판별: 빈 Info·1.4·A4 만 원본, Producer/다른 Info/버전/크기는 비원본', () => {
  const base = {
    producer: null,
    info: { Producer: '', Creator: '', Title: '', Author: '' },
    pdfVersion: '1.4',
    pages: [{ w: 595.276, h: 841.89 }],
  };
  assert.equal(isOriginalRegistryPdf(base), true);
  assert.equal(isOriginalRegistryPdf({ ...base, producer: 'Microsoft: Print To PDF' }), false);
  assert.equal(isOriginalRegistryPdf({ ...base, info: { ...base.info, Producer: 'x' } }), false);
  assert.equal(isOriginalRegistryPdf({ ...base, info: { ...base.info, Creator: 'x' } }), false);
  assert.equal(isOriginalRegistryPdf({ ...base, info: { ...base.info, Title: 'x' } }), false);
  assert.equal(isOriginalRegistryPdf({ ...base, info: { ...base.info, Author: 'x' } }), false);
  assert.equal(isOriginalRegistryPdf({ ...base, pdfVersion: '1.7' }), false);
  assert.equal(isOriginalRegistryPdf({ ...base, pages: [{ w: 600, h: 800 }] }), false);
});

test('래스터 재렌더: 비원본은 돌고, 원본은 벡터선 0+말소 연결일 때만 돈다', async () => {
  const run = async (pdfName, overrides = {}) => {
    let calls = 0;
    await runBatch([file(pdfName)], {
      template: templateBuf,
      mapping,
      runDate: RUN_DATE,
      createCanvas,
      readPdf: async (bytes) => {
        const model = await pdfToPageModel(bytes);
        const pages = model.pages.map((page, index) =>
          index === 0 ? { ...page, ...(overrides.page || {}) } : page,
        );
        return {
          ...model,
          producer: overrides.producer === undefined ? null : overrides.producer,
          info: overrides.info || { Producer: '', Creator: '', Title: '', Author: '' },
          pdfVersion: overrides.pdfVersion || '1.4',
          pages,
        };
      },
      readRasterMasks: async () => {
        calls += 1;
        return {};
      },
    });
    return calls;
  };

  assert.equal(await run(normalNames[0]), 0, '원본 + 벡터선 존재 → 생략');
  assert.equal(await run(normalNames[7]), 1, '원본이지만 벡터선 0 + 말소 연결 → 재렌더');
  assert.equal(await run(normalNames[0], { producer: 'Microsoft: Print To PDF' }), 1, 'Print-To-PDF');
  assert.equal(await run(normalNames[0], { info: { Producer: '', Creator: 'x', Title: '', Author: '' } }), 1, 'Creator 있음');
  assert.equal(await run(normalNames[0], { pdfVersion: '1.7' }), 1, '버전 1.7');
  assert.equal(await run(normalNames[0], { page: { w: 600, h: 800 } }), 1, 'A4 아님');
});

test('같은 입력 두 번 실행 결과 동일(리포트·진단)', async () => {
  const first = await fullBatch();
  const second = await runBatch(normalFiles, {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
  });
  assert.deepEqual(second.report.files, first.report.files);
  assert.deepEqual(
    second.report.sheets.map(({ title, files, related, warnings }) => ({ title, files, related, warnings })),
    first.report.sheets.map(({ title, files, related, warnings }) => ({ title, files, related, warnings })),
  );
  assert.deepEqual(second.report.diagnostics, first.report.diagnostics);
});
