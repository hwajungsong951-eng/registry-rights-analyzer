// P6: cell_mapping.json 해석과 양식 검증(E07).
// cell_mapping.json 은 양식 구조의 기준이다. 행·열 삽입 뒤에는 규칙에 따라 주소가 이동한다.

export function isFormulaValue(value) {
  return Boolean(value && typeof value === 'object' && (value.formula || value.sharedFormula));
}

/** 업로드 양식의 핵심 머리글이 기준과 다를 때 화면에 보여줄 문구. */
export const TEMPLATE_STRUCTURE_MESSAGE = '양식 구조가 달라 기본 양식을 쓰거나 양식을 확인하세요.';

// cell_mapping.json 에 headerChecks 가 없어도 핵심 머리글은 항상 검사한다.
const DEFAULT_HEADER_CHECKS = [
  { cell: 'B5', label: '소재지', contains: ['부동산', '소재지'] },
  { cell: 'C5', label: '구분', contains: ['지목', '구조'] },
  { cell: 'P5', label: '근저당 머리글', contains: ['설정액', '합계'] },
  { cell: 'A38', label: '합계 행 라벨', contains: ['건물', '소계'] },
  { cell: 'A39', label: '합계 행 라벨', contains: ['부동산', '합계'] },
];

function cellText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && Array.isArray(value.richText)) {
    return value.richText.map((part) => part.text || '').join('');
  }
  if (typeof value === 'object' && value.result != null) return String(value.result);
  return String(value);
}

const compact = (text) => String(text || '').replace(/\s+/g, '');

export function cellListFromRange(range) {
  const [start, end = start] = String(range).split(':');
  const startMatch = /^([A-Z]+)(\d+)$/.exec(start);
  const endMatch = /^([A-Z]+)(\d+)$/.exec(end);
  if (!startMatch || !endMatch) return [];
  const startCol = colNum(startMatch[1]);
  const endCol = colNum(endMatch[1]);
  const startRow = Number(startMatch[2]);
  const endRow = Number(endMatch[2]);
  const cells = [];
  for (let row = Math.min(startRow, endRow); row <= Math.max(startRow, endRow); row += 1) {
    for (let col = Math.min(startCol, endCol); col <= Math.max(startCol, endCol); col += 1) {
      cells.push(`${colName(col)}${row}`);
    }
  }
  return cells;
}

function colNum(name) {
  return String(name)
    .split('')
    .reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0);
}

function colName(number) {
  let rest = number;
  let out = '';
  while (rest > 0) {
    const mod = (rest - 1) % 26;
    out = String.fromCharCode(65 + mod) + out;
    rest = Math.floor((rest - 1) / 26);
  }
  return out;
}

/** 기록하기 전에 비우는 칸(수식·병합 슬레이브 제외) 주소 목록. */
export function inputCellAddresses(mapping) {
  const addresses = new Set();
  for (const cell of mapping.clearBeforeFill?.cells || []) addresses.add(cell);
  for (const range of mapping.clearBeforeFill?.ranges || []) {
    for (const cell of cellListFromRange(range)) addresses.add(cell);
  }
  if (mapping.single?.title?.cell) addresses.add(mapping.single.title.cell);
  if (mapping.single?.asOf?.cell) addresses.add(mapping.single.asOf.cell);
  return [...addresses];
}

/**
 * E07 검증. 입력 칸 수식·핵심 머리글 불일치는 시작 중단, 병합·너비 차이는 경고.
 * @returns {{ok:boolean, problems:object[], warnings:object[]}}
 */
export function validateTemplate(worksheet, mapping) {
  const problems = [];
  const warnings = [];
  if (!worksheet) {
    problems.push({ code: 'E07', kind: 'sheet', message: '양식 시트를 찾을 수 없습니다.' });
    return { ok: false, problems, warnings };
  }

  for (const address of inputCellAddresses(mapping)) {
    const cell = worksheet.getCell(address);
    if (isFormulaValue(cell.value)) {
      problems.push({
        code: 'E07',
        kind: 'formula',
        cell: cell.master?.address || address,
        message: `E07: 입력 칸 ${address}에 수식이 있습니다.`,
      });
    }
  }

  // 핵심 머리글(구분·소재지·근저당 머리글·합계 행 라벨)이 다르면 구조 불일치로 중단한다.
  const headerChecks = Array.isArray(mapping.headerChecks) && mapping.headerChecks.length
    ? mapping.headerChecks
    : DEFAULT_HEADER_CHECKS;
  for (const check of headerChecks) {
    const text = compact(cellText(worksheet.getCell(check.cell).value));
    const missing = (check.contains || []).filter((part) => !text.includes(compact(part)));
    if (missing.length) {
      problems.push({
        code: 'E07',
        kind: 'header',
        cell: check.cell,
        label: check.label,
        message: `E07: 핵심 머리글 ${check.label}(${check.cell})이 기준과 다릅니다.`,
      });
    }
  }

  // 용도지역 칸(원본 S)은 비어 있거나 `용도지역` 머리글이어야 한다.
  // (P10 이전 양식은 숨김 빈 칸, 이후 양식은 머리글이 들어 있을 수 있다.)
  const landUse = mapping.landUse;
  if (landUse && landUse.headerCell) {
    const headerCell = worksheet.getCell(landUse.headerCell);
    const column = String(landUse.headerCell).replace(/\d+/g, '');
    const mergeRows = Array.isArray(landUse.headerMergeRows) ? landUse.headerMergeRows : [5, 6];
    const texts = mergeRows.map((row) => compact(cellText(worksheet.getCell(`${column}${row}`).value)));
    const hasText = texts.some(Boolean);
    const hasHeader = texts.some((text) => text.includes(compact(landUse.header || '용도지역')));
    if (hasText && !hasHeader) {
      problems.push({
        code: 'E07',
        kind: 'header',
        cell: headerCell.master?.address || landUse.headerCell,
        label: '용도지역',
        message: `E07: 용도지역 칸(${landUse.headerCell})이 비어 있지 않거나 머리글과 다릅니다.`,
      });
    }
  }

  const expected = [...(mapping.template?.mergedRanges || [])].sort();
  const actual = [...(worksheet.model.merges || [])].sort();
  if (expected.length && (expected.length !== actual.length || expected.some((range, i) => range !== actual[i]))) {
    warnings.push({
      code: 'MERGE_MISMATCH',
      message: '병합 목록이 cell_mapping.json 과 다릅니다. 업로드한 양식이 다를 수 있습니다.',
    });
  }

  // 열 너비는 인쇄 모양에만 영향을 주므로 경고만 한다. 숨김 열은 비교하지 않는다.
  for (const [column, expectedWidth] of Object.entries(mapping.template?.columnWidths || {})) {
    if (worksheet.getColumn(column).hidden) continue;
    const actualWidth = worksheet.getColumn(column).width;
    if (actualWidth == null || Math.abs(actualWidth - expectedWidth) > 0.1) {
      warnings.push({
        code: 'WIDTH_MISMATCH',
        column,
        message: `열 ${column} 너비가 기준과 다릅니다(${actualWidth} vs ${expectedWidth}).`,
      });
    }
  }

  return { ok: problems.length === 0, problems, warnings };
}
