// P7: 비식별 진단 JSON. 이름·번호·지번·주소·금액·자유 텍스트는 절대 넣지 않는다.
// 입력 레코드에 어떤 필드가 더 있어도 아래 허용 필드만 골라 복사한다.

export const DIAG_VERSION = 1;
const TYPES = new Set(['토지', '건물', '집합건물']);
const GRADES = new Set(['OK', 'OK_WITH_WARNINGS', 'NEEDS_REVIEW', 'FAILED']);
const ENTRY_KEYS = ['title', 'gap', 'eul', 'lists', 'summary1', 'summary2'];
const CODE = /^[EW]\d{2}$/;

const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const codes = (value) =>
  [...new Set((Array.isArray(value) ? value : []).filter((code) => typeof code === 'string' && CODE.test(code)))].sort();

function entries(value) {
  const source = value && typeof value === 'object' ? value : {};
  const result = {};
  for (const key of ENTRY_KEYS) result[key] = number(source[key]);
  return result;
}

function strikes(value) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    total: number(source.total),
    full: number(source.full),
    partial: number(source.partial),
    none: number(source.none),
  };
}

/**
 * 파일별 통계 레코드 → 진단 JSON.
 * @param {object[]} records 허용 필드(no/type/grade/failed/pages/zones/columnBounds/entries/strikes/warnings/errors/summaryDiff)
 * @param {{runDate?:string}} [options]
 */
export function buildDiagnostics(records, options = {}) {
  const files = (Array.isArray(records) ? records : []).map((record, index) => {
    const source = record && typeof record === 'object' ? record : {};
    const warnings = codes(source.warnings);
    const errors = codes(source.errors);
    const summary = source.summaryDiff && typeof source.summaryDiff === 'object' ? source.summaryDiff : {};
    const kinds = codes(summary.kinds == null ? errors : summary.kinds);
    return {
      no: number(source.no == null ? index + 1 : source.no),
      type: TYPES.has(source.type) ? source.type : null,
      grade: GRADES.has(source.grade) ? source.grade : null,
      failed: Boolean(source.failed),
      pages: number(source.pages),
      zones: number(source.zones),
      columnBounds: number(source.columnBounds),
      entries: entries(source.entries),
      strikes: strikes(source.strikes),
      warnings,
      summaryDiff: {
        count: number(summary.count == null ? errors.length : summary.count),
        kinds,
      },
    };
  });

  const totals = {
    files: files.length,
    failed: files.filter((file) => file.failed).length,
    pages: files.reduce((sum, file) => sum + file.pages, 0),
    zones: files.reduce((sum, file) => sum + file.zones, 0),
    columnBounds: files.reduce((sum, file) => sum + file.columnBounds, 0),
    entries: files.reduce(
      (sum, file) => sum + Object.values(file.entries).reduce((inner, count) => inner + count, 0),
      0,
    ),
    strikes: files.reduce(
      (sum, file) => ({
        total: sum.total + file.strikes.total,
        full: sum.full + file.strikes.full,
        partial: sum.partial + file.strikes.partial,
        none: sum.none + file.strikes.none,
      }),
      { total: 0, full: 0, partial: 0, none: 0 },
    ),
  };

  return {
    product: 'registry-rights-analyzer',
    diag_version: DIAG_VERSION,
    run_date: options.runDate || null,
    files,
    totals,
  };
}
