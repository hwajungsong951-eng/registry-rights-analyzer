// P6: 시트 그룹 JSON → 회사 양식 xlsx 1개(새 파일). 수식·병합·서식을 보존한다.
// 참조 구현: fixtures/_gen/fill_groups.mjs (규칙이 모호하면 이 파일을 따른다).
import ExcelJS from 'exceljs';
import { colName, insertColumns, insertRows, stripCache, unshare } from './insert.js';
import { validateTemplate, isFormulaValue } from './mapping.js';

export class TemplateError extends Error {
  constructor(problems) {
    super(problems.map((problem) => problem.message).join(' '));
    this.name = 'TemplateError';
    this.code = 'E07';
    this.cells = problems.map((problem) => problem.cell).filter(Boolean);
    this.problems = problems;
  }
}

// 금액 표시 서식. 헤더·4행은 값 자체가 천원, P열 행별 합은 값이 원이므로
// 셀 서식으로 1000으로 나누어 표시한다(수식 값은 원 단위 그대로 유지).
const THOUSAND_WON_FORMAT = '#,##0';
const WON_TO_THOUSAND_FORMAT = '#,##0,';
const LAND_USE_DEFAULT_WIDTH = 15;
const A4_LANDSCAPE_WIDTH_PT = 841.89;
const EXCEL_CHAR_WIDTH_PT = 5.25;

const cloneStyle = (style) => JSON.parse(JSON.stringify(style || {}));

/** G열(공시지가 원/㎡)은 숫자 또는 공란만 허용한다. 문자열·쉼표·공백은 숫자로 바꾼다. */
function landPriceNumber(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  const text = String(value).trim();
  if (!text) return null;
  const price = Number(text.replace(/,/g, ''));
  return Number.isFinite(price) && price > 0 ? price : null;
}

function appendRemarkNote(remark, note) {
  const text = String(remark == null ? '' : remark);
  if (!note || text.includes(note)) return text;
  return [text, note].filter(Boolean).join('; ');
}

/**
 * 70% 인쇄에서 A4 가로 한 페이지에 들어가는지 추정한다.
 * 들어가지 않으면 `fitToPage`(너비 1페이지)를 켠다. Excel 실제 인쇄 결과는
 * 사람이 미리보기로 확인해야 하지만, 열 폭 합계로 명백한 초과를 잡는다.
 */
function computePrintFit(worksheet, lastCol) {
  let widthChars = 0;
  for (let col = 1; col <= lastCol; col += 1) {
    const column = worksheet.getColumn(col);
    if (!column.hidden) widthChars += Number(column.width) || 0;
  }
  const margins = worksheet.pageSetup?.margins || {};
  const left = Number(margins.left ?? 0.1968503937);
  const right = Number(margins.right ?? 0.1968503937);
  const printablePt = Math.max(0, (A4_LANDSCAPE_WIDTH_PT / 72 - left - right) * 72);
  const widthAt100 = Math.max(0.01, widthChars * EXCEL_CHAR_WIDTH_PT);
  const requiredScale = (printablePt / widthAt100) * 100;
  const scale = Number(worksheet.pageSetup?.scale) || 70;
  return {
    fitsAtScale: requiredScale + 0.5 >= scale,
    scale,
    requiredScale: Math.round(requiredScale * 10) / 10,
    widthChars: Math.round(widthChars * 10) / 10,
    printablePt: Math.round(printablePt * 10) / 10,
  };
}

function clearInputs(worksheet, mapping) {
  const clearCell = (address) => {
    const cell = worksheet.getCell(address);
    if (isFormulaValue(cell.value)) return;
    if (cell.isMerged && cell.master.address !== cell.address) return;
    cell.value = null;
  };

  for (const address of mapping.clearBeforeFill?.cells || []) clearCell(address);
  for (const range of mapping.clearBeforeFill?.ranges || []) {
    const [start, end = start] = range.split(':');
    const startMatch = /^([A-Z]+)(\d+)$/.exec(start);
    const endMatch = /^([A-Z]+)(\d+)$/.exec(end);
    if (!startMatch || !endMatch) continue;
    const startCol = startMatch[1];
    const endCol = endMatch[1];
    const startRow = Number(startMatch[2]);
    const endRow = Number(endMatch[2]);
    for (let row = Math.min(startRow, endRow); row <= Math.max(startRow, endRow); row += 1) {
      for (let colIndex = colToNumber(startCol); colIndex <= colToNumber(endCol); colIndex += 1) {
        clearCell(`${colName(colIndex)}${row}`);
      }
    }
  }
}

function colToNumber(name) {
  return String(name)
    .split('')
    .reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0);
}

function restoreLandFormulas(worksheet, mapping) {
  const rows = mapping.restoreFormulas?.land?.rows || '7:16';
  const [first, last] = rows.split(':').map(Number);
  const patterns = mapping.restoreFormulas?.land?.cells || {
    F: '+E{r}*0.3025',
    H: 'G{r}*3.3058',
    I: '+E{r}*G{r}',
    K: 'J{r}*3.3058',
    L: '+J{r}*E{r}',
  };
  for (let row = first; row <= last; row += 1) {
    for (const [column, pattern] of Object.entries(patterns)) {
      const cell = worksheet.getCell(`${column}${row}`);
      if (!isFormulaValue(cell.value)) cell.value = { formula: pattern.replace(/\{r\}/g, row) };
    }
  }
}

function ensureBuildingFormulas(worksheet, firstRow, lastRow) {
  const model = worksheet.getRow(firstRow + 3);
  for (let row = firstRow + 4; row <= lastRow; row += 1) {
    for (const column of ['F', 'K', 'L']) {
      const cell = worksheet.getCell(`${column}${row}`);
      if (isFormulaValue(cell.value)) continue;
      const source = model.getCell(column).value;
      if (!source || typeof source !== 'object' || !source.formula) continue;
      cell.value = {
        formula: source.formula.replace(
          /(\$?[A-Z]{1,3})(\$?)(\d+)/g,
          (match, letters, dollar, rowNumber) => letters + dollar + row,
        ),
      };
    }
  }
}

/**
 * 그룹 1개 → xlsx Buffer.
 * @param {Buffer|Uint8Array} templateBuf template_blank.xlsx (또는 사용자가 올린 양식)
 * @param {object} sheetGroup P5 시트 그룹
 * @param {object} mapping cell_mapping.json
 * @returns {Promise<Buffer>}
 */
export async function writeWorkbook(templateBuf, sheetGroup, mapping) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(templateBuf);

  const sheetName = mapping.template?.sheet || '양식';
  const worksheet = workbook.getWorksheet(sheetName);
  const validation = validateTemplate(worksheet, mapping);
  if (!validation.ok) throw new TemplateError(validation.problems);

  // 저장된 선택 셀이 J20 등이면 Excel이 그 위치로 스크롤해 내용이 안 보인다. 항상 A1에서 연다.
  worksheet.views = [
    { state: 'normal', activeCell: 'A1', topLeftCell: 'A1', showGridLines: false, zoomScale: 100 },
  ];

  unshare(worksheet);
  stripCache(worksheet);
  clearInputs(worksheet, mapping);
  restoreLandFormulas(worksheet, mapping);

  const landRows = sheetGroup.land || [];
  const buildingRows = sheetGroup.building || [];
  const mortgages = sheetGroup.mortgages || [];
  const landMax = mapping.blocks?.land?.capacity ?? 10;
  const buildingMax = mapping.blocks?.building?.capacity ?? 20;
  const addLand = Math.max(0, landRows.length - landMax);
  const addBuilding = Math.max(0, buildingRows.length - buildingMax);

  // ① 건물 행(아래 블록 먼저) ② 토지 행 ③ 근저당 열 (순서 고정)
  if (addBuilding > 0) {
    insertRows(
      worksheet,
      mapping.blocks.building.overflow.insertAt,
      addBuilding,
      mapping.blocks.building.overflow.modelRow,
      mapping.blocks.building.overflow.fillFormulaFromModel,
    );
  }
  if (addLand > 0) {
    insertRows(
      worksheet,
      mapping.blocks.land.overflow.insertAt,
      addLand,
      mapping.blocks.land.overflow.modelRow,
      mapping.blocks.land.overflow.fillFormulaFromModel,
    );
  }

  const buildingFirst = (mapping.blocks?.building?.firstRow ?? 18) + addLand;
  const buildingLast = (mapping.blocks?.building?.lastRow ?? 37) + addLand + addBuilding;
  ensureBuildingFormulas(worksheet, buildingFirst, buildingLast);

  const addMortgages = Math.max(0, mortgages.length - (mapping.mortgageColumns?.defaultCount ?? 3));
  if (addMortgages > 0) {
    insertColumns(
      worksheet,
      colToNumber(mapping.mortgageColumns.overflow.insertBeforeCol),
      addMortgages,
      colToNumber(mapping.mortgageColumns.overflow.modelCol),
      48 + addLand + addBuilding,
    );
  }

  const mortgageColumns = Array.from(
    { length: Math.max(mapping.mortgageColumns?.defaultCount ?? 3, mortgages.length) },
    (_, index) => colName(13 + index),
  );
  const sunColumn = colName(16 + addMortgages);
  const ownerColumn = colName(17 + addMortgages);
  const remarkColumn = colName(18 + addMortgages);
  // P10: 용도지역은 비고(R) 바로 오른쪽. 열 삽입이 있으면 함께 이동한다.
  const landUseColumn = colName(colToNumber(remarkColumn) + 1);
  const landUseWidth = mapping.landUse?.width ?? LAND_USE_DEFAULT_WIDTH;
  const landUseHeader = mapping.landUse?.header || '용도지역';

  // 숨김 S열을 풀고 머리글 병합·서식을 비고 열에서 복사한다.
  worksheet.getColumn(landUseColumn).hidden = false;
  worksheet.getColumn(landUseColumn).width = landUseWidth;
  const headerMerge = `${landUseColumn}${mapping.landUse?.headerMergeRows?.[0] ?? 5}:${landUseColumn}${mapping.landUse?.headerMergeRows?.[1] ?? 6}`;
  for (const range of [...(worksheet.model.merges || [])]) {
    if (range === headerMerge) worksheet.unMergeCells(range);
  }
  const headerRows = mapping.landUse?.headerMergeRows || [5, 6];
  for (const row of headerRows) {
    const source = worksheet.getCell(`${remarkColumn}${row}`);
    const target = worksheet.getCell(`${landUseColumn}${row}`);
    target.style = cloneStyle(source.style);
    if (row !== headerRows[0]) target.value = null;
  }
  worksheet.getCell(`${landUseColumn}${headerRows[0]}`).value = landUseHeader;
  worksheet.mergeCells(headerMerge);

  // 제목 병합을 새 마지막 열까지 늘린다(A2:R2 → A2:S2, 열 삽입 시 그 이상).
  const titleMerge = (worksheet.model.merges || []).find((range) => range.startsWith('A2:'));
  if (titleMerge) {
    const titleEnd = titleMerge.split(':')[1].replace(/\d+/g, '');
    if (titleEnd !== landUseColumn) {
      worksheet.unMergeCells(titleMerge);
      worksheet.mergeCells(`A2:${landUseColumn}2`);
    }
  } else {
    worksheet.mergeCells(`A2:${landUseColumn}2`);
  }

  worksheet.getCell(mapping.single.title.cell).value = `${sheetGroup.title} 부동산 권리분석`;
  worksheet.getCell(mapping.single.asOf.cell).value = `(기준 :  ${sheetGroup.asof || ''})`;

  mortgages.forEach((mortgage, index) => {
    const amountCell = worksheet.getCell(
      `${mortgageColumns[index]}${mapping.single.mortgageAmountRow.row}`,
    );
    amountCell.value = mortgage.amountK;
    amountCell.numFmt = THOUSAND_WON_FORMAT;
    worksheet.getCell(`${mortgageColumns[index]}${mapping.single.mortgageHeaderRow.row}`).value = mortgage.header;
  });
  worksheet.getCell(`${sunColumn}${mapping.single.mortgageAmountRow.row}`).numFmt = THOUSAND_WON_FORMAT;

  const amountOf = (marks) => marks.reduce((sum, index) => sum + mortgages[index].amount, 0);

  const setRowSum = (row, marks) => {
    const cell = worksheet.getCell(`${sunColumn}${row}`);
    if ((marks || []).length) cell.value = amountOf(marks);
    // 값은 원 단위, 표시는 천원 단위.
    cell.numFmt = WON_TO_THOUSAND_FORMAT;
    return cell;
  };

  // G열 값과 연도를 먼저 정리한다. 머리글에는 실제로 가장 많이 쓴 조회 연도를 넣는다.
  const landPriceRows = landRows.map((property) => {
    const year = Number(property.landPriceYear);
    return {
      price: landPriceNumber(property.landPrice),
      year: Number.isFinite(year) && year > 0 ? year : null,
    };
  });
  const yearCounts = new Map();
  for (const price of landPriceRows) {
    if (price.price == null || price.year == null) continue;
    yearCounts.set(price.year, (yearCounts.get(price.year) || 0) + 1);
  }
  let headerYear = null;
  for (const [year, count] of yearCounts) {
    const bestCount = headerYear == null ? -1 : yearCounts.get(headerYear);
    // 동수면 더 최근 연도를 쓴다(결정적 tie-break).
    if (count > bestCount || (count === bestCount && year > headerYear)) headerYear = year;
  }

  landRows.forEach((property, index) => {
    const row = (mapping.blocks?.land?.firstRow ?? 7) + index;
    worksheet.getCell(`A${row}`).value = index + 1;
    worksheet.getCell(`B${row}`).value = property.address;
    worksheet.getCell(`C${row}`).value = property.category;
    worksheet.getCell(`E${row}`).value = property.area;
    const price = landPriceRows[index];
    const priceCell = worksheet.getCell(`G${row}`);
    priceCell.value = price.price;
    if (price.price != null) priceCell.numFmt = THOUSAND_WON_FORMAT;
    for (const mark of property.marks || []) worksheet.getCell(`${mortgageColumns[mark]}${row}`).value = 'O';
    setRowSum(row, property.marks);
    worksheet.getCell(`${ownerColumn}${row}`).value = property.owner;
    let remark = property.remark;
    if (price.price != null && headerYear != null && price.year != null && price.year !== headerYear) {
      remark = appendRemarkNote(remark, `공시지가 ${price.year}년 기준`);
    }
    if (remark) worksheet.getCell(`${remarkColumn}${row}`).value = remark;
    const landUseCell = worksheet.getCell(`${landUseColumn}${row}`);
    landUseCell.style = cloneStyle(worksheet.getCell(`${remarkColumn}${row}`).style);
    landUseCell.value = property.landUse || null;
  });
  // 공시지가 조회를 끄면(연도 없음) 원본 머리글을 그대로 둔다.
  if (headerYear != null) worksheet.getCell('G5').value = `공시 지가 (${headerYear})`;

  let sequence = 0;
  buildingRows.forEach((property, index) => {
    const row = buildingFirst + index;
    if (property.first) {
      sequence += 1;
      worksheet.getCell(`A${row}`).value = sequence;
      worksheet.getCell(`B${row}`).value = property.address;
    }
    worksheet.getCell(`C${row}`).value = property.struct;
    worksheet.getCell(`E${row}`).value = property.area;
    if (property.builtYearMonth != null && property.builtYearMonth !== '') {
      worksheet.getCell(`D${row}`).value = String(property.builtYearMonth);
    } else if (property.builtYear != null && property.builtYear !== '') {
      const year = Number(property.builtYear);
      worksheet.getCell(`D${row}`).value = Number.isNaN(year) ? property.builtYear : year;
    }
    for (const mark of property.marks || []) worksheet.getCell(`${mortgageColumns[mark]}${row}`).value = 'O';
    setRowSum(row, property.marks);
    worksheet.getCell(`${ownerColumn}${row}`).value = property.owner;
    if (property.remark) worksheet.getCell(`${remarkColumn}${row}`).value = property.remark;
  });

  if (addMortgages > 0) {
    worksheet.pageSetup.scale = Math.floor((70 * 262) / (262 + 13.3 * addMortgages));
  }

  // 인쇄 영역도 용도지역 열까지 늘린다.
  const lastRow = 48 + addLand + addBuilding;
  worksheet.pageSetup.printArea = `A2:${landUseColumn}${lastRow}`;
  const fit = computePrintFit(worksheet, colToNumber(landUseColumn));
  worksheet.pageSetup.fitToWidth = 1;
  if (fit.fitsAtScale) {
    worksheet.pageSetup.fitToPage = false;
  } else {
    // 70%로 한 페이지에 들어가지 않으면 너비 1페이지 맞춤으로 전환한다.
    worksheet.pageSetup.fitToPage = true;
    worksheet.pageSetup.fitToHeight = 0;
  }

  // 캐시 결과 없이 저장하고, 엑셀이 열 때 전체 재계산하게 한다.
  stripCache(worksheet);
  workbook.calcProperties.fullCalcOnLoad = true;
  workbook.creator = 'registry-rights-analyzer';
  workbook.lastModifiedBy = 'registry-rights-analyzer';

  const output = await workbook.xlsx.writeBuffer();
  // 브라우저에는 Node Buffer 가 없다. ExcelJS 는 Node 에서 Buffer, 브라우저에서
  // ArrayBuffer 를 돌려주므로 항상 일반 Uint8Array 로 맞춘다.
  const buffer = new Uint8Array(output);
  buffer.printFit = {
    mode: fit.fitsAtScale ? 'scale' : 'fitToWidth',
    scale: fit.scale,
    requiredScale: fit.requiredScale,
    widthChars: fit.widthChars,
    printablePt: fit.printablePt,
    lastColumn: landUseColumn,
  };
  return buffer;
}
