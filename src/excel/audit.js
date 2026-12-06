// P6: 산출 xlsx 감사. 오류 셀·수식 이동·병합·합계·캐시 결과를 확인한다.
import ExcelJS from 'exceljs';
import { colName, colNum } from './insert.js';

function cellNumber(worksheet, address) {
  const value = worksheet.getCell(address).value;
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object' && (value.formula || value.sharedFormula)) {
    const result = evaluateSimple(worksheet, value.formula || value.sharedFormula);
    return result == null ? 0 : result;
  }
  if (value == null || value === '') return 0;
  const number = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(number) ? number : 0;
}

function sumRange(worksheet, start, end) {
  const startMatch = /^([A-Z]+)(\d+)$/.exec(start);
  const endMatch = /^([A-Z]+)(\d+)$/.exec(end);
  if (!startMatch || !endMatch) return null;
  let total = 0;
  for (let row = Number(startMatch[2]); row <= Number(endMatch[2]); row += 1) {
    for (let col = colNum(startMatch[1]); col <= colNum(endMatch[1]); col += 1) {
      total += cellNumber(worksheet, `${colName(col)}${row}`);
    }
  }
  return total;
}

/** 감사용 최소 평가기: SUM(범위), +로 이어진 셀 참조, 단일 셀 참조만 지원. */
function evaluateSimple(worksheet, formula) {
  const text = String(formula).replace(/^=/, '').trim();
  const sum = /^SUM\(\$?([A-Z]{1,3})\$?\d+:\$?([A-Z]{1,3})\$?\d+\)$/i.exec(text);
  if (sum) {
    const [start, end] = text.replace(/^SUM\(/i, '').replace(/\)$/, '').split(':');
    return sumRange(worksheet, start.replace(/\$/g, ''), end.replace(/\$/g, ''));
  }
  if (/^\+?\$?[A-Z]{1,3}\$?\d+(\+\$?[A-Z]{1,3}\$?\d+)+$/.test(text)) {
    return text
      .split('+')
      .filter(Boolean)
      .reduce((total, ref) => total + cellNumber(worksheet, ref.replace(/\$/g, '')), 0);
  }
  const single = /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(text);
  if (single) return cellNumber(worksheet, `${single[1]}${single[2]}`);
  return null;
}

function findSumHeaderColumn(worksheet, maxCol) {
  for (let col = 1; col <= maxCol; col += 1) {
    const value = worksheet.getCell(`${colName(col)}5`).value;
    if (typeof value === 'string' && value.replace(/\s+/g, '').includes('설정액합계')) return col;
  }
  return null;
}

/**
 * @param {Buffer|Uint8Array} outBuf 산출 xlsx
 * @param {Buffer|Uint8Array} templateBuf 원본 양식
 * @param {object} mapping cell_mapping.json
 * @param {object} [sheetGroup] 있으면 삽입 행·열과 합계를 함께 검증
 */
export async function audit(outBuf, templateBuf, mapping, sheetGroup) {
  const output = new ExcelJS.Workbook();
  await output.xlsx.load(outBuf);
  const template = new ExcelJS.Workbook();
  await template.xlsx.load(templateBuf);

  const sheetName = mapping.template?.sheet || '양식';
  const worksheet = output.getWorksheet(sheetName);
  const templateSheet = template.getWorksheet(sheetName);
  if (!worksheet || !templateSheet) {
    return {
      ok: false,
      errorCells: [{ address: '-', value: '양식 시트 없음' }],
      numericStringZeros: [],
      cachedFormulaCells: [],
      outOfRangeRefs: [],
      mergedCount: 0,
      expectedMergedCount: null,
      formulaCount: 0,
      expectedFormulaCount: null,
      sumChecks: [],
    };
  }

  const maxRow = Math.max(worksheet.rowCount || 0, worksheet.dimensions?.bottom || 0);
  const maxCol = Math.max(worksheet.columnCount || 0, worksheet.dimensions?.right || 0);
  const errorCells = [];
  const cachedFormulaCells = [];
  const formulaCells = [];
  const outOfRangeRefs = [];

  for (let row = 1; row <= maxRow; row += 1) {
    for (let col = 1; col <= maxCol; col += 1) {
      const cell = worksheet.getRow(row).getCell(col);
      if (cell.isMerged && cell.master.address !== cell.address) continue;
      const value = cell.value;
      if (typeof value === 'string' && value.startsWith('#')) {
        errorCells.push({ address: cell.address, value });
      }
      if (value && typeof value === 'object' && (value.formula || value.sharedFormula)) {
        formulaCells.push(cell.address);
        if (value.result !== undefined) cachedFormulaCells.push(cell.address);
        const formula = String(value.formula || value.sharedFormula);
        for (const match of formula.matchAll(/\$?([A-Z]{1,3})\$?(\d+)/g)) {
          const refCol = colNum(match[1]);
          const refRow = Number(match[2]);
          if (refCol < 1 || refCol > maxCol || refRow < 1 || refRow > maxRow) {
            outOfRangeRefs.push({ address: cell.address, ref: `${match[1]}${match[2]}` });
          }
        }
      }
    }
  }

  const addLand = sheetGroup ? Math.max(0, (sheetGroup.land || []).length - (mapping.blocks?.land?.capacity ?? 10)) : 0;
  const addBuilding = sheetGroup
    ? Math.max(0, (sheetGroup.building || []).length - (mapping.blocks?.building?.capacity ?? 20))
    : 0;
  const addMortgages = sheetGroup
    ? Math.max(0, (sheetGroup.mortgages || []).length - (mapping.mortgageColumns?.defaultCount ?? 3))
    : 0;

  const sumColumn = findSumHeaderColumn(worksheet, maxCol) || 18 + addMortgages;
  const numericColumns = new Set(['D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', colName(sumColumn)]);
  const numericStringZeros = [];
  const totalRow = 39 + addLand + addBuilding;
  for (let row = (mapping.blocks?.land?.firstRow ?? 7); row < totalRow; row += 1) {
    for (const column of numericColumns) {
      const value = worksheet.getCell(`${column}${row}`).value;
      if (typeof value === 'string' && value.trim() === '0') {
        numericStringZeros.push({ address: `${column}${row}`, value });
      }
    }
  }
  for (let col = colNum('M'); col <= colNum('M') + Math.max(0, addMortgages + 2); col += 1) {
    const value = worksheet.getCell(`${colName(col)}4`).value;
    if (typeof value === 'string' && value.trim() === '0') {
      numericStringZeros.push({ address: `${colName(col)}4`, value });
    }
  }

  const sumChecks = [];
  if (sheetGroup) {
    const landSubtotal = 17 + addLand;
    const buildingSubtotal = 38 + addLand + addBuilding;
    const landArea = (sheetGroup.land || []).reduce((total, row) => total + Number(row.area || 0), 0);
    const buildingArea = (sheetGroup.building || []).reduce((total, row) => total + Number(row.area || 0), 0);

    const check = (name, actual, expected) => {
      sumChecks.push({
        name,
        ok: Math.abs(Number(actual) - Number(expected)) < 1e-6,
        detail: `${actual} vs ${expected}`,
      });
    };
    check('토지 소계', cellNumber(worksheet, `E${landSubtotal}`), landArea);
    check('건물 소계', cellNumber(worksheet, `E${buildingSubtotal}`), buildingArea);
    check('부동산 합계', cellNumber(worksheet, `E${totalRow}`), landArea + buildingArea);

    const mortgageTotalK = (sheetGroup.mortgages || []).reduce((total, row) => total + Number(row.amountK || 0), 0);
    const mortgageFormulaCell = worksheet.getCell(`${colName(sumColumn)}4`).value;
    if (mortgageFormulaCell && typeof mortgageFormulaCell === 'object' && mortgageFormulaCell.formula) {
      check('근저당 설정액 합계', evaluateSimple(worksheet, mortgageFormulaCell.formula), mortgageTotalK);
    }
    check(
      '근저당 4행 금액',
      (sheetGroup.mortgages || []).reduce(
        (total, row, index) => total + cellNumber(worksheet, `${colName(13 + index)}4`),
        0,
      ),
      mortgageTotalK,
    );
  }

  const mergedCount = (worksheet.model.merges || []).length;
  const landUseMerge = mapping.landUse ? 1 : 0;
  const expectedMergedCount = sheetGroup
    ? (mapping.template?.mergedCount ?? 31) + addMortgages + landUseMerge
    : null;
  const expectedFormulaCount = sheetGroup
    ? (mapping.formulas?.count ?? 81) + (16 + addBuilding) * 3 + addLand * 5
    : null;

  const columnWidthChecks = [];
  const rowHeightChecks = [];
  if (sheetGroup) {
    const insertAt = colNum(mapping.mortgageColumns?.overflow?.insertBeforeCol || 'O');
    const modelCol = colNum(mapping.mortgageColumns?.overflow?.modelCol || 'N');
    const landUseOriginalCol = colNum(mapping.landUse?.originalColumn || 'S');
    const landUseWidth = mapping.landUse?.width ?? 15;
    const templateCols = templateSheet.columnCount || 0;
    for (let col = 1; col <= templateCols; col += 1) {
      const expectedCol = col < insertAt ? col : col + addMortgages;
      const isLandUse = Boolean(mapping.landUse) && col === landUseOriginalCol;
      const want = isLandUse ? landUseWidth : templateSheet.getColumn(col).width;
      const got = worksheet.getColumn(expectedCol).width;
      if (want != null && (got == null || Math.abs(got - want) > 0.1)) {
        columnWidthChecks.push({ column: colName(expectedCol), expected: want, actual: got });
      }
      const expectedHidden = isLandUse ? false : Boolean(templateSheet.getColumn(col).hidden);
      if (expectedHidden !== Boolean(worksheet.getColumn(expectedCol).hidden)) {
        columnWidthChecks.push({
          column: colName(expectedCol),
          expectedHidden,
          actualHidden: Boolean(worksheet.getColumn(expectedCol).hidden),
        });
      }
    }
    for (let offset = 0; offset < addMortgages; offset += 1) {
      const want = templateSheet.getColumn(modelCol).width;
      const got = worksheet.getColumn(insertAt + offset).width;
      if (want != null && (got == null || Math.abs(got - want) > 0.1)) {
        columnWidthChecks.push({ column: colName(insertAt + offset), expected: want, actual: got });
      }
    }

    const templateRows = templateSheet.rowCount || 0;
    for (let row = 1; row <= templateRows; row += 1) {
      const expectedRow = row + (row >= 16 ? addLand : 0) + (row >= 37 ? addBuilding : 0);
      const want = templateSheet.getRow(row).height;
      const got = worksheet.getRow(expectedRow).height;
      if (want != null && Math.abs((got || 0) - want) > 0.05) {
        rowHeightChecks.push({ row: expectedRow, expected: want, actual: got });
      }
    }
  }

  const expectedScale = addMortgages > 0 ? Math.floor((70 * 262) / (262 + 13.3 * addMortgages)) : 70;
  const ok =
    errorCells.length === 0 &&
    numericStringZeros.length === 0 &&
    cachedFormulaCells.length === 0 &&
    outOfRangeRefs.length === 0 &&
    columnWidthChecks.length === 0 &&
    rowHeightChecks.length === 0 &&
    (expectedMergedCount == null || mergedCount === expectedMergedCount) &&
    (expectedFormulaCount == null || formulaCells.length === expectedFormulaCount) &&
    sumChecks.every((check) => check.ok) &&
    worksheet.pageSetup.scale === expectedScale;

  return {
    ok,
    errorCells,
    numericStringZeros,
    cachedFormulaCells,
    outOfRangeRefs,
    columnWidthChecks,
    rowHeightChecks,
    mergedCount,
    expectedMergedCount,
    formulaCount: formulaCells.length,
    expectedFormulaCount,
    scale: worksheet.pageSetup.scale,
    expectedScale,
    fitToPage: Boolean(worksheet.pageSetup.fitToPage),
    fitToWidth: worksheet.pageSetup.fitToWidth,
    printArea: worksheet.pageSetup.printArea,
    landUseColumn: colName(19 + addMortgages),
    insert: { land: addLand, building: addBuilding, mortgageCols: addMortgages },
    sumChecks,
  };
}
