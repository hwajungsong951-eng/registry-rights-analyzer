// 테스트용 소형 수식 계산기. P6 양식에 쓰인 SUM(범위), + - * /, 셀 참조, % 만 지원한다.
// 지원하지 않는 함수/문법을 만나면 예외를 던져 "양식에 새 함수가 생겼다"는 신호로 쓴다.

export function colNum(name) {
  return String(name)
    .replace(/\$/g, '')
    .split('')
    .reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0);
}

export function colName(number) {
  let rest = number;
  let out = '';
  while (rest > 0) {
    const mod = (rest - 1) % 26;
    out = String.fromCharCode(65 + mod) + out;
    rest = Math.floor((rest - 1) / 26);
  }
  return out;
}

const cellRef = (address) => ({
  col: colNum(address.replace(/\$?\d+/g, '')),
  row: Number(address.replace(/[^0-9]/g, '')),
});

function asNumber(value) {
  if (typeof value === 'number') return value;
  if (value == null || value === '') return 0;
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/,/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  throw new Error(`숫자가 아닌 값: ${String(value)}`);
}

class Parser {
  constructor(text, sheet) {
    this.text = text;
    this.sheet = sheet;
    this.index = 0;
  }

  skipSpace() {
    while (this.index < this.text.length && /\s/.test(this.text[this.index])) this.index += 1;
  }

  peek() {
    this.skipSpace();
    return this.text[this.index];
  }

  match(symbol) {
    this.skipSpace();
    if (this.text.startsWith(symbol, this.index)) {
      this.index += symbol.length;
      return true;
    }
    return false;
  }

  expect(symbol) {
    if (!this.match(symbol)) {
      throw new Error(`수식 파싱 실패: '${symbol}' 기대 (${this.text})`);
    }
  }

  readRef() {
    this.skipSpace();
    const match = /^\$?[A-Z]{1,3}\$?\d+/.exec(this.text.slice(this.index));
    if (!match) return null;
    this.index += match[0].length;
    return match[0].replace(/\$/g, '').toUpperCase();
  }

  readIdent() {
    this.skipSpace();
    const match = /^[A-Za-z]+/.exec(this.text.slice(this.index));
    if (!match) return null;
    this.index += match[0].length;
    return match[0].toUpperCase();
  }

  readNumber() {
    this.skipSpace();
    const match = /^\d+(?:\.\d+)?/.exec(this.text.slice(this.index));
    if (!match) return null;
    this.index += match[0].length;
    return Number(match[0]);
  }

  parse() {
    const value = this.parseExpression();
    this.skipSpace();
    if (this.index < this.text.length) {
      throw new Error(`수식 파싱 실패: 남은 문자열 '${this.text.slice(this.index)}'`);
    }
    return this.expand(value);
  }

  parseExpression() {
    let value = this.parseTerm();
    for (;;) {
      if (this.match('+')) value = asNumber(this.expand(value)) + asNumber(this.expand(this.parseTerm()));
      else if (this.match('-')) value = asNumber(this.expand(value)) - asNumber(this.expand(this.parseTerm()));
      else return value;
    }
  }

  parseTerm() {
    let value = this.parseUnary();
    for (;;) {
      if (this.match('*')) value = asNumber(this.expand(value)) * asNumber(this.expand(this.parseUnary()));
      else if (this.match('/')) value = asNumber(this.expand(value)) / asNumber(this.expand(this.parseUnary()));
      else return value;
    }
  }

  parseUnary() {
    if (this.match('+')) return asNumber(this.expand(this.parseUnary()));
    if (this.match('-')) return -asNumber(this.expand(this.parseUnary()));
    return this.parsePostfix();
  }

  parsePostfix() {
    let value = this.parsePrimary();
    while (this.peek() === '%') {
      this.index += 1;
      value = asNumber(this.expand(value)) / 100;
    }
    return value;
  }

  parsePrimary() {
    this.skipSpace();
    if (this.match('(')) {
      const value = this.parseExpression();
      this.expect(')');
      return value;
    }

    const ref = this.readRef();
    if (ref) {
      if (this.peek() === ':') {
        this.index += 1;
        const end = this.readRef();
        if (!end) throw new Error(`수식 범위 끝 주소 없음: ${this.text}`);
        return { range: [ref, end] };
      }
      return this.sheet(parseRefValue(ref));
    }

    const ident = this.readIdent();
    if (ident) {
      if (ident !== 'SUM') throw new Error(`지원하지 않는 함수: ${ident}`);
      this.expect('(');
      const total = this.parseSumArgs();
      this.expect(')');
      return total;
    }

    const number = this.readNumber();
    if (number != null) return number;
    throw new Error(`수식 파싱 실패: ${this.text} (위치 ${this.index})`);
  }

  parseSumArgs() {
    let total = 0;
    for (;;) {
      total += asNumber(this.expand(this.parseExpression()));
      if (this.match(',')) continue;
      return total;
    }
  }

  expand(value) {
    if (value && Array.isArray(value.range)) {
      const [start, end] = value.range.map(cellRef);
      let total = 0;
      for (let row = Math.min(start.row, end.row); row <= Math.max(start.row, end.row); row += 1) {
        for (let col = Math.min(start.col, end.col); col <= Math.max(start.col, end.col); col += 1) {
          total += asNumber(this.sheet(`${colName(col)}${row}`));
        }
      }
      return total;
    }
    return value;
  }
}

function parseRefValue(address) {
  return address;
}

export function createEvaluator(worksheet) {
  const memo = new Map();
  const active = new Set();

  function valueAt(address) {
    const key = String(address).replace(/\$/g, '').toUpperCase();
    if (memo.has(key)) return memo.get(key);
    if (active.has(key)) throw new Error(`순환 참조: ${key}`);
    active.add(key);

    const cell = worksheet.getCell(key);
    const value = cell.value;
    let result = 0;
    try {
      if (typeof value === 'number') result = value;
      else if (value == null || value === '') result = 0;
      else if (typeof value === 'string') {
        const text = value.trim();
        if (text.startsWith('=')) result = evaluateFormula(text.slice(1), worksheet, valueAt);
        else result = asNumber(text);
      } else if (typeof value === 'object' && (value.formula || value.sharedFormula)) {
        result = evaluateFormula(value.formula || value.sharedFormula, worksheet, valueAt);
      } else if (typeof value === 'object' && value.result != null) {
        result = asNumber(value.result);
      } else {
        throw new Error(`계산할 수 없는 셀 값: ${key}`);
      }
    } finally {
      active.delete(key);
    }
    memo.set(key, result);
    return result;
  }

  return { valueAt };
}

export function evaluateFormula(formula, worksheet, existing) {
  const evaluator = existing ? null : createEvaluator(worksheet);
  const get = existing || evaluator.valueAt;
  const text = String(formula).replace(/^=/, '');
  return new Parser(text, get).parse();
}

/** 정답 JSON(dump_cells.py)과 같은 형태로 워크시트를 덤프한다. */
export function dumpSheet(worksheet) {
  const evaluator = createEvaluator(worksheet);
  const cells = {};
  const maxRow = Math.max(worksheet.rowCount || 0, worksheet.dimensions?.bottom || 0);
  const maxCol = Math.max(worksheet.columnCount || 0, worksheet.dimensions?.right || 0);

  for (let row = 1; row <= maxRow; row += 1) {
    for (let col = 1; col <= maxCol; col += 1) {
      const cell = worksheet.getRow(row).getCell(col);
      if (cell.isMerged && cell.master.address !== cell.address) continue;
      const value = cell.value;
      if (value == null || value === '') continue;
      if (typeof value === 'object' && (value.formula || value.sharedFormula)) {
        cells[cell.address] = {
          f: `=${value.formula || value.sharedFormula}`,
          v: evaluator.valueAt(cell.address),
        };
      } else if (typeof value === 'object' && Array.isArray(value.richText)) {
        cells[cell.address] = { v: value.richText.map((part) => part.text).join('') };
      } else if (typeof value === 'object' && value.result !== undefined) {
        cells[cell.address] = { v: value.result };
      } else {
        cells[cell.address] = { v: value };
      }
    }
  }

  return {
    merges: [...(worksheet.model.merges || [])].sort(),
    scale: worksheet.pageSetup.scale,
    cells,
  };
}
