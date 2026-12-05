// P6: ExcelJS 행·열 삽입. spliceColumns 는 수식·병합을 갱신하지 않으므로 쓰지 않는다.
// 참조 구현: fixtures/_gen/lib_insert.mjs (규칙이 모호하면 이 파일을 따른다).

export const colNum = (name) =>
  String(name)
    .replace(/\$/g, '')
    .split('')
    .reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0);

export const colName = (number) => {
  let rest = number;
  let out = '';
  while (rest > 0) {
    const mod = (rest - 1) % 26;
    out = String.fromCharCode(65 + mod) + out;
    rest = Math.floor((rest - 1) / 26);
  }
  return out;
};

/** 수식 문자열의 행/열 참조를 삽입 위치 기준으로 이동한다. */
export function shiftRef(formula, axis, at, count) {
  return String(formula).replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)/g, (match, dollar1, column, dollar2, row) => {
    if (axis === 'row') {
      const number = Number(row);
      return dollar1 + column + dollar2 + (number >= at ? number + count : number);
    }
    const number = colNum(column);
    return dollar1 + (number >= at ? colName(number + count) : column) + dollar2 + row;
  });
}

export function unshare(worksheet) {
  worksheet.eachRow((row) => {
    row.eachCell((cell) => {
      const value = cell.value;
      if (value && typeof value === 'object' && value.sharedFormula) {
        cell.value = { formula: value.formula || value.sharedFormula };
      }
    });
  });
}

/** 수식 셀의 캐시 결과를 제거한다. 병합 슬레이브는 건드리지 않는다(이중 이동 방지). */
export function stripCache(worksheet) {
  worksheet.eachRow((row) => {
    row.eachCell((cell) => {
      if (cell.isMerged && cell.master.address !== cell.address) return;
      const value = cell.value;
      if (value && typeof value === 'object' && (value.formula || value.sharedFormula)) {
        cell.value = { formula: value.formula || value.sharedFormula };
      }
    });
  });
}

const clone = (value) => JSON.parse(JSON.stringify(value));

function remapFormulas(worksheet, axis, at, count) {
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (cell.isMerged && cell.master.address !== cell.address) return;
      const value = cell.value;
      if (value && typeof value === 'object' && (value.formula || value.sharedFormula)) {
        cell.value = { formula: shiftRef(value.formula || value.sharedFormula, axis, at, count) };
      }
    });
  });
}

/**
 * 행 삽입. 합계 범위 안(소계 직전 행)에서 호출해야 SUM 범위가 자동 확장된다.
 * 모델 행의 서식·높이와 지정 열의 수식을 새 행에 복제한다.
 */
export function insertRows(worksheet, at, count, modelRow, formulaCols, lastCol = 19) {
  if (count <= 0) return;
  unshare(worksheet);
  const merges = [...(worksheet.model.merges || [])];
  merges.forEach((range) => worksheet.unMergeCells(range));
  worksheet.spliceRows(at, 0, ...Array.from({ length: count }, () => []));
  merges.forEach((range) => worksheet.mergeCells(shiftRef(range, 'row', at, count)));
  remapFormulas(worksheet, 'row', at, count);

  const sourceRow = modelRow >= at ? modelRow + count : modelRow;
  const model = worksheet.getRow(sourceRow);
  for (let row = at; row < at + count; row += 1) {
    const target = worksheet.getRow(row);
    target.height = model.height;
    for (let col = 1; col <= lastCol; col += 1) {
      target.getCell(col).style = clone(model.getCell(col).style);
    }
    for (const column of formulaCols) {
      const value = model.getCell(column).value;
      if (value && typeof value === 'object' && value.formula) {
        target.getCell(column).value = {
          formula: value.formula.replace(
            /(\$?[A-Z]{1,3})(\$?)(\d+)/g,
            (match, letters, dollar, rowNumber) => letters + dollar + row,
          ),
        };
      }
    }
  }
}

/**
 * 열 삽입. spliceColumns 대신 셀 값·서식을 오른쪽에서 왼쪽으로 수동 이동한다.
 * 병합·수식·열 너비·숨김을 함께 이동하고, 모델 열(N)의 머리글 병합을 새 열마다 복제한다.
 */
export function insertColumns(worksheet, at, count, modelCol, maxRow) {
  if (count <= 0) return;
  unshare(worksheet);

  const merges = [...(worksheet.model.merges || [])];
  merges.forEach((range) => worksheet.unMergeCells(range));

  const lastCol = worksheet.columnCount;
  const original = {};
  for (let col = 1; col <= lastCol; col += 1) {
    const column = worksheet.getColumn(col);
    original[col] = { width: column.width, hidden: column.hidden };
  }

  for (let row = 1; row <= maxRow; row += 1) {
    const target = worksheet.getRow(row);
    for (let col = lastCol; col >= at; col -= 1) {
      const sourceCell = target.getCell(col);
      const destCell = target.getCell(col + count);
      destCell.value = sourceCell.value;
      destCell.style = clone(sourceCell.style);
    }
    for (let offset = 0; offset < count; offset += 1) {
      const cell = target.getCell(at + offset);
      cell.value = null;
      cell.style = clone(target.getCell(modelCol).style);
    }
  }

  for (let col = lastCol; col >= at; col -= 1) {
    const column = worksheet.getColumn(col + count);
    column.width = original[col].width;
    column.hidden = Boolean(original[col].hidden);
  }
  for (let offset = 0; offset < count; offset += 1) {
    const column = worksheet.getColumn(at + offset);
    column.width = original[modelCol].width;
    column.hidden = false;
  }

  merges.forEach((range) => worksheet.mergeCells(shiftRef(range, 'col', at, count)));
  const modelLetter = colName(modelCol);
  const headerMerges = merges.filter((range) => {
    const [start, end] = range.split(':');
    return start.replace(/\d+/g, '') === modelLetter && end.replace(/\d+/g, '') === modelLetter;
  });
  for (let offset = 0; offset < count; offset += 1) {
    const letter = colName(at + offset);
    for (const range of headerMerges) {
      const [start, end] = range.split(':');
      const startRow = start.replace(/^\$?[A-Z]+/, '');
      const endRow = end.replace(/^\$?[A-Z]+/, '');
      worksheet.mergeCells(`${letter}${startRow}:${letter}${endRow}`);
    }
  }

  remapFormulas(worksheet, 'col', at, count);
}
