// P6: 그룹 JSON → 회사 양식 xlsx. 정답 셀(fixtures/xlsx_cells)과 대조한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { unzipSync } from 'fflate';
import { writeWorkbook } from '../src/excel/writer.js';
import { audit } from '../src/excel/audit.js';
import { validateTemplate } from '../src/excel/mapping.js';
import { dumpSheet, colName } from './helpers/miniCalc.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const templatePath = path.join(root, 'template_blank.xlsx');
const mapping = JSON.parse(fs.readFileSync(path.join(root, 'cell_mapping.json'), 'utf8'));
const groupsDir = path.join(root, 'fixtures', 'groups');
const cellsDir = path.join(root, 'fixtures', 'xlsx_cells');

const expectedGroups = JSON.parse(fs.readFileSync(path.join(groupsDir, 'expected_groups.json'), 'utf8'));
const stressGroups = JSON.parse(fs.readFileSync(path.join(groupsDir, 'stress_groups.json'), 'utf8'));
const templateBuf = fs.readFileSync(templatePath);

async function loadWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  return wb;
}

function closeTo(actual, expected, message) {
  assert.equal(typeof actual, 'number', `${message}: 숫자 아님 (${actual})`);
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} != ${expected}`);
}

function compareWithGolden(actual, golden, label) {
  assert.equal(actual.scale, golden.scale, `${label}: 인쇄배율`);
  assert.deepEqual(actual.merges, golden.merges, `${label}: 병합 목록`);

  const actualKeys = Object.keys(actual.cells).sort();
  const goldenKeys = Object.keys(golden.cells).sort();
  assert.deepEqual(actualKeys, goldenKeys, `${label}: 셀 목록`);
  for (const key of goldenKeys) {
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

test('정답 그룹 5개 → 정답 셀(수식·값·병합·배율)과 일치', async () => {
  const names = ['정답_01', '정답_02', '정답_03', '정답_04', '정답_05'];
  for (let i = 0; i < expectedGroups.length; i += 1) {
    const out = await writeWorkbook(templateBuf, expectedGroups[i], mapping);
    const wb = await loadWorkbook(out);
    const dump = dumpSheet(wb.getWorksheet('양식'));
    const golden = JSON.parse(fs.readFileSync(path.join(cellsDir, `${names[i]}.json`), 'utf8'));
    compareWithGolden(dump, golden, names[i]);
  }
});

test('스트레스 그룹(토지 12·건물 24·근저당 6열) → 정답 셀과 일치', async () => {
  const out = await writeWorkbook(templateBuf, stressGroups[0], mapping);
  const wb = await loadWorkbook(out);
  const dump = dumpSheet(wb.getWorksheet('양식'));
  const golden = JSON.parse(fs.readFileSync(path.join(cellsDir, '스트레스_01.json'), 'utf8'));
  compareWithGolden(dump, golden, '스트레스_01');
});

test('삽입 후 수식·병합·합계·안전액 참조가 이동한다', async () => {
  const out = await writeWorkbook(templateBuf, stressGroups[0], mapping);
  const wb = await loadWorkbook(out);
  const ws = wb.getWorksheet('양식');

  assert.equal(ws.getCell('S4').value.formula, 'SUM(M4:R4)');
  assert.equal(ws.getCell('E19').value.formula, 'SUM(E7:E18)');
  assert.equal(ws.getCell('E44').value.formula, 'SUM(E20:E43)');
  assert.equal(ws.getCell('E45').value.formula, '+E44+E19');
  assert.equal(ws.getCell('C49').value.formula, 'L45');
  assert.equal(ws.getCell('J49').value.formula, 'L45');
  assert.equal(ws.getCell('C53').value.formula, 'C51-C52');
  assert.equal(ws.getCell('J53').value.formula, 'J51-J52');
  assert.equal(ws.getCell('A2').value, '가상육 부동산 권리분석');
  assert.equal(ws.getCell('U4').value, '(단위 : 천원)');

  // 삽입한 근저당 6열과 토지 12행·건물 24행이 모두 기록됐다.
  assert.deepEqual(
    ['M', 'N', 'O', 'P', 'Q', 'R'].map((col) => ws.getCell(`${col}4`).value),
    stressGroups[0].mortgages.map((mortgage) => mortgage.amountK),
  );
  assert.equal(ws.getCell('A18').value, 12);
  assert.equal(ws.getCell('B43').value, '가상도 시험시 스트레스리 24 동24');
  assert.equal(ws.getCell('T43').value, '가상육');
  assert.equal(ws.getCell('U20').value, '제한 시험');
});

test('감사: 오류 셀·숫자 문자열 0·캐시된 수식 결과·범위 밖 참조가 없다', async () => {
  for (const [group, label] of [
    [expectedGroups[2], '정답_03'],
    [stressGroups[0], '스트레스_01'],
  ]) {
    const out = await writeWorkbook(templateBuf, group, mapping);
    const report = await audit(out, templateBuf, mapping, group);

    assert.deepEqual(report.errorCells, [], `${label}: 오류 셀`);
    assert.deepEqual(report.numericStringZeros, [], `${label}: 문자열 0`);
    assert.deepEqual(report.cachedFormulaCells, [], `${label}: 수식 캐시`);
    assert.deepEqual(report.outOfRangeRefs, [], `${label}: 범위 밖 참조`);
    assert.deepEqual(report.columnWidthChecks, [], `${label}: 열 너비`);
    assert.deepEqual(report.rowHeightChecks, [], `${label}: 행 높이`);
    assert.ok(report.mergedCount >= 31, `${label}: 병합 ${report.mergedCount}`);
    assert.equal(report.mergedCount, report.expectedMergedCount, `${label}: 병합 수`);
    assert.equal(report.formulaCount, report.expectedFormulaCount, `${label}: 수식 수`);
    for (const check of report.sumChecks) assert.ok(check.ok, `${label}: ${check.name} ${check.detail}`);
  }
});

test('저장 파일은 수식 캐시 없이 다시 열리고 fullCalcOnLoad 가 켜진다', async () => {
  const out = await writeWorkbook(templateBuf, expectedGroups[0], mapping);

  // ExcelJS 파서는 calcPr.fullCalcOnLoad 를 읽지 않으므로 원본 XML 로 확인한다.
  const zip = unzipSync(new Uint8Array(out));
  const workbookXml = Buffer.from(zip['xl/workbook.xml']).toString('utf8');
  assert.match(workbookXml, /<calcPr[^>]*fullCalcOnLoad="1"/);
  const sheetFile = Object.keys(zip).find((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name));
  const sheetXml = Buffer.from(zip[sheetFile]).toString('utf8');
  const formulaCells = [...sheetXml.matchAll(/<c\b[^>]*>[\s\S]*?<\/c>/g)]
    .map((match) => match[0])
    .filter((cell) => cell.includes('<f>'));
  assert.ok(formulaCells.length > 0);
  for (const cell of formulaCells) {
    assert.ok(!cell.includes('<v>'), `수식 캐시 값이 남아 있다: ${cell}`);
  }

  const wb = await loadWorkbook(out);
  const ws = wb.getWorksheet('양식');
  for (let row = 1; row <= ws.rowCount; row += 1) {
    for (let col = 1; col <= ws.columnCount; col += 1) {
      const cell = ws.getRow(row).getCell(col);
      const value = cell.value;
      if (value && typeof value === 'object' && value.formula) {
        assert.equal(value.result, undefined, `${cell.address}: 캐시 결과가 남아 있다`);
      }
    }
  }
});

test('E07: 기록 대상 입력 칸에 수식이 있으면 시작하지 않는다', async () => {
  const wb = await loadWorkbook(templateBuf);
  const ws = wb.getWorksheet('양식');
  ws.getCell('A2').value = { formula: '"제목"&"주입"' };
  const tampered = Buffer.from(await wb.xlsx.writeBuffer());

  const validation = validateTemplate(ws, mapping);
  assert.equal(validation.ok, false);
  assert.equal(validation.problems[0].code, 'E07');
  assert.match(validation.problems[0].message, /A2/);

  await assert.rejects(
    () => writeWorkbook(tampered, expectedGroups[0], mapping),
    (error) => {
      assert.equal(error.code, 'E07');
      assert.ok(error.cells.includes('A2'));
      return true;
    },
  );
});

test('E07: 양식에 없는 시트면 시작하지 않는다', async () => {
  const wb = await loadWorkbook(templateBuf);
  const ws = wb.getWorksheet('양식');
  ws.name = '다른양식';
  const tampered = Buffer.from(await wb.xlsx.writeBuffer());

  await assert.rejects(
    () => writeWorkbook(tampered, expectedGroups[0], mapping),
    (error) => {
      assert.equal(error.code, 'E07');
      return true;
    },
  );
});

test('열 삽입 뒤에도 열 너비·숨김 열이 함께 이동한다', async () => {
  const out = await writeWorkbook(templateBuf, stressGroups[0], mapping);
  const wb = await loadWorkbook(out);
  const ws = wb.getWorksheet('양식');

  const near = (actual, expected, message) => {
    assert.ok(Math.abs(actual - expected) < 0.1, `${message}: ${actual} != ${expected}`);
  };

  // 원본 숨김 S(용도지역)가 열 3개 삽입으로 V 로 이동하고, P10 에서 숨김을 푼다.
  assert.equal(ws.getColumn('V').hidden, false);
  near(ws.getColumn('V').width, mapping.landUse.width, 'V 열 너비');
  near(ws.getColumn('S').width, mapping.template.columnWidths.P, 'S 열 너비');
  near(ws.getColumn('T').width, mapping.template.columnWidths.Q, 'T 열 너비');
  near(ws.getColumn('U').width, mapping.template.columnWidths.R, 'U 열 너비');
  near(ws.getColumn('M').width, mapping.template.columnWidths.M, 'M 열 너비');
  assert.equal(colName(15 + 3), 'R');
});

test('writeWorkbook 은 브라우저에서도 쓸 수 있는 일반 Uint8Array 를 돌려준다', async () => {
  // 회사 PC 브라우저에는 Node Buffer 가 없다. Buffer 로 돌려주면 ZIP 에 xlsx 가
  // 빠지고 리포트만 남는다.
  const out = await writeWorkbook(templateBuf, expectedGroups[0], mapping);
  assert.equal(out.constructor, Uint8Array);
});

test('금액 셀 서식: 헤더·4행은 천원, P열 행 합계는 원 값을 천원으로 표시', async () => {
  const out = await writeWorkbook(templateBuf, expectedGroups[0], mapping);
  const ws = (await loadWorkbook(out)).getWorksheet('양식');
  // 4행·머리글 금액은 값 자체가 천원이다.
  assert.equal(ws.getCell('M4').numFmt, '#,##0');
  assert.equal(ws.getCell('N4').numFmt, '#,##0');
  assert.equal(ws.getCell('P4').numFmt, '#,##0');
  // P열 행별 합은 값은 원 단위지만 표시는 1000으로 나눠 천원으로 보여 준다.
  const rowSum = ws.getCell('P7');
  assert.equal(rowSum.numFmt, '#,##0,');
  assert.equal(typeof rowSum.value, 'number');
  assert.ok(rowSum.value >= 1000000, `원 단위 값 유지: ${rowSum.value}`);
});
