// 말소 판정 2·3층: 말소 등기 연결, 요약면 대조, 교차검증.
// 참조: reference_poc/poc5_semantic.analyze(targets/derived_valid), poc6_golden.build(strike_audit/excluded)
import { judgeEntry } from './strike.js';

const nosp = (text) => (text || '').replace(/\s+/g, '');
const SECTIONS = ['갑구', '을구'];

// 요약면이 생략하는 부기. 표시변경류는 그대로 허용하되, 근저당권변경은 등기원인이
// 상호·본점·주소·명칭 표시변경일 때만 허용한다(채권최고액·채무자 변경은 예외 아님).
const DISPLAY_CHANGE = /표시변경/;
const MORTGAGE_CHANGE = /근저당권변경/;
const ALLOWED_CAUSE = /(상호변경|본점이전|주소변경|등기명의인표시변경)/;

function entriesOf(sections, section) {
  return sections[`${section}|`] || [];
}

function purposeOf(entry) {
  return nosp(entry.cols && entry.cols[1]);
}

/** 등기목적에 '말소'가 있고 '말소회복'이 아닌 항목에서 대상 순위번호를 모은다. */
function collectTargets(entries) {
  const targets = new Map();
  for (const entry of entries) {
    const purpose = purposeOf(entry);
    if (!purpose.includes('말소') || purpose.includes('말소회복')) continue;
    for (const match of purpose.matchAll(/(\d+(?:-\d+)?)번/g)) targets.set(match[1], entry.no);
  }
  return targets;
}

function auditSection(sections, section, context) {
  const entries = entriesOf(sections, section);
  const targets = collectTargets(entries);
  const linked = new Set(targets.keys());
  for (const target of targets.keys()) {
    for (const entry of entries) {
      if (entry.no && entry.no.startsWith(`${target}-`)) linked.add(entry.no);
    }
  }
  return entries.map((entry) => {
    const judged = judgeEntry(entry, context);
    return {
      sec: section,
      no: entry.no,
      purpose: purposeOf(entry),
      cause: nosp(entry.cols && entry.cols[3]),
      struck: judged.struck,
      linked: linked.has(entry.no),
      partial: judged.partial,
      judged,
    };
  });
}

/** 요약면 생략이 허용되는 부기인지. 근저당권변경은 등기원인을 함께 본다. */
function isAllowedOmission(row) {
  if (!row || !row.no || !row.no.includes('-')) return false;
  if (DISPLAY_CHANGE.test(row.purpose)) return true;
  return MORTGAGE_CHANGE.test(row.purpose) && ALLOWED_CAUSE.test(row.cause || '');
}

/** strike_audit 골든과 같은 [구, 순위번호, struck, linked, partial] 배열. */
export function buildStrikeAudit(sections, context) {
  return SECTIONS.flatMap((section) => auditSection(sections, section, context)).map((row) => [
    row.sec,
    row.no,
    row.struck,
    row.linked,
    row.partial,
  ]);
}

/**
 * 1·2·3층 교차검증. 불일치는 임의로 확정하지 않고 NEEDS_REVIEW + 경고/오류 코드로 남긴다.
 * @returns {{rows:object[],audit:Array[],excluded:string[],derivedExtra:Object,warnings:string[],
 *   errors:string[],needsReview:boolean,grade:string}}
 */
export function crossCheck(sections, context) {
  const rows = SECTIONS.flatMap((section) => auditSection(sections, section, context));
  const warnings = new Set();
  const errors = [];
  let needsReview = false;

  // E06: 말소 등기가 가리키는 순위번호가 그 구에 없다.
  for (const section of SECTIONS) {
    const entries = entriesOf(sections, section);
    const existing = new Set(entries.map((entry) => entry.no));
    for (const target of collectTargets(entries).keys()) {
      if (!existing.has(target)) {
        errors.push('E06');
        needsReview = true;
      }
    }
  }

  // 1층 검출 불가(문서 어디에도 걸린 줄이 없음) 판단.
  const struckLines = rows.reduce((total, row) => total + row.judged.struckLineCount, 0);
  const layer1Unavailable = struckLines === 0;

  for (const row of rows) {
    if (row.linked && !row.struck) {
      if (layer1Unavailable) {
        // 말소선을 못 찾은 PDF(이미지·흑백) → 2층(말소 등기 연결) 결과를 사용한다.
        warnings.add('W12');
      } else {
        warnings.add('W03');
        needsReview = true;
      }
    } else if (row.struck && !row.linked) {
      warnings.add('W03');
      needsReview = true;
    }
  }

  // D-13: 말소·말소 연결된 근저당(을구 주 항목)은 출력에서 제외한다.
  const excluded = rows
    .filter(
      (row) =>
        row.sec === '을구' &&
        row.no &&
        !row.no.includes('-') &&
        row.purpose.startsWith('근저당권설정') &&
        (row.struck || row.linked),
    )
    .map((row) => row.no);

  // 3층: 파생 유효 집합과 요약면 집합을 비교한다.
  const summary = {};
  for (const [key, list] of Object.entries(sections)) {
    if (!key.startsWith('요약|')) continue;
    summary[key.slice('요약|'.length)] = new Set(list.map((entry) => entry.no));
  }

  const derivedExtra = {};
  for (const section of SECTIONS) {
    const summarySet = summary[section === '갑구' ? '1' : '2'] || new Set();
    const rowByNo = new Map(rows.filter((row) => row.sec === section).map((row) => [row.no, row]));
    const derived = new Set();
    for (const row of rowByNo.values()) {
      if (row.struck || row.linked || row.purpose.includes('말소')) continue;
      if (section === '갑구' && /^소유권(보존|이전|일부이전)$/.test(row.purpose)) continue;
      derived.add(row.no);
    }

    const extras = [...derived].filter((no) => !summarySet.has(no));
    const missing = [...summarySet].filter((no) => !derived.has(no));
    if (extras.length) derivedExtra[section] = extras;

    const unexpected = extras.filter((no) => !isAllowedOmission(rowByNo.get(no)));
    if (unexpected.length || missing.length) {
      warnings.add('W19');
      needsReview = true;
    }
  }

  const warningList = [...warnings].sort();
  let grade = 'OK';
  if (needsReview || errors.length) grade = 'NEEDS_REVIEW';
  else if (warningList.length) grade = 'OK_WITH_WARNINGS';

  return {
    rows,
    audit: rows.map((row) => [row.sec, row.no, row.struck, row.linked, row.partial]),
    excluded,
    derivedExtra,
    warnings: warningList,
    errors: [...new Set(errors)],
    needsReview,
    grade,
  };
}
