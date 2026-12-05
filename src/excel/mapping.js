// P6: cell_mapping.json 해석과 양식 검증(E07).
// cell_mapping.json 은 양식 구조의 기준이다. 행·열 삽입 뒤에는 규칙에 따라 주소가 이동한다.

export function isFormulaValue(value) {
  return Boolean(value && typeof value === 'object' && (value.formula || value.sharedFormula));
}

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
 * E07 검증. 입력 칸에 수식이 있으면 시작 중단, 병합이 기준과 다르면 경고.
 * @returns {{ok:boolean, problems:object[], warnings:object[]}}
 */
export function validateTemplate(worksheet, mapping) {
  const problems = [];
  const warnings = [];
  if (!worksheet) {
    problems.push({ code: 'E07', message: '양식 시트를 찾을 수 없습니다.' });
    return { ok: false, problems, warnings };
  }

  for (const address of inputCellAddresses(mapping)) {
    const cell = worksheet.getCell(address);
    if (isFormulaValue(cell.value)) {
      problems.push({
        code: 'E07',
        cell: cell.master?.address || address,
        message: `E07: 입력 칸 ${address}에 수식이 있습니다.`,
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

  return { ok: problems.length === 0, problems, warnings };
}
