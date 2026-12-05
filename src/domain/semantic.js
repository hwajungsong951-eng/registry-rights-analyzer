// P4 의미 해석: 표제부 현재 값, 소유자, 근저당(부기·전부이전), 공동담보목록, 갑구 제한.
// 참조: reference_poc/poc5_semantic.py, poc6_golden.py, poc4_parse.kor_amount
import { crossCheck } from './strikeAudit.js';
import { judgeEntry } from './strike.js';

const nosp = (text) => (text || '').replace(/\s+/g, '');
const collapse = (text) => (text || '').replace(/\s+/g, ' ').trim();

const CORPORATE_PREFIXES = ['주식회사', '농업회사법인', '유한회사'];
const OWNER_ROLES = ['소유자', '공유자'];

// 비평가 지목(가치평가 비대상) — W18 정보 표시만 하고 행·소유자·근저당은 그대로 낸다.
// 목록은 여기 한 곳에만 둔다. (AGENTS.md D-9)
export const NON_EVALUABLE_CATEGORIES = new Set([
  '도로',
  '하천',
  '구거',
  '제방',
  '유지',
  '철도용지',
  '수도용지',
  '묘지',
]);

/** 원 단위 정수 금액. ① 아라비아 숫자 ② 한글 숫자(참조 kor_amount). */
export function korAmount(text) {
  const s = nosp(text);
  const digit = /금([\d,]+)원?/.exec(s);
  if (digit) return { amount: Number(digit[1].replace(/,/g, '')), kind: 'digit' };

  const hangul = /금([일이삼사오육칠팔구십백천만억조영]+)원/.exec(s);
  if (!hangul) return { amount: null, kind: null };

  const digits = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9, 영: 0 };
  let total = 0;
  let section = 0;
  let num = 0;
  for (const char of hangul[1]) {
    if (char in digits) num = digits[char];
    else if (char === '십') {
      section += (num || 1) * 10;
      num = 0;
    } else if (char === '백') {
      section += (num || 1) * 100;
      num = 0;
    } else if (char === '천') {
      section += (num || 1) * 1000;
      num = 0;
    } else if (char === '만') {
      total += (section + num || 1) * 10000;
      section = 0;
      num = 0;
    } else if (char === '억') {
      total += (section + num || 1) * 100000000;
      section = 0;
      num = 0;
    }
  }
  total += section + num;
  return { amount: total, kind: 'hangul' };
}

/** '2분의 1' → '1/2' (공백 허용). */
export function normalizeShare(text) {
  const match = /(\d+)분의\s*(\d+)/.exec(text || '');
  return match ? `${match[2]}/${match[1]}` : null;
}

/** 지분 문자열 배열의 합이 1인지. 파싱 실패는 false. */
export function shareSum(shares) {
  let total = 0;
  for (const share of shares || []) {
    const match = /^(\d+)\/(\d+)$/.exec(share || '');
    if (!match) return false;
    total += Number(match[1]) / Number(match[2]);
  }
  return Math.abs(total - 1) < 1e-9;
}

/** '소유자 홍길동 123456-******* 주소 …' → [{role,name,id,share,address}] */
export function parseParty(text, roles = OWNER_ROLES) {
  const t = collapse(text);
  const rolePattern = roles.join('|');
  const pattern = new RegExp(
    `(${rolePattern})\\s+(?:지분\\s+(\\d+)분의\\s*(\\d+)\\s+)?(.+?)\\s+(\\d{6}-[\\d*]{7})\\s*(.*?)(?=(?:${rolePattern})\\s|$)`,
    'g',
  );
  const out = [];
  for (const match of t.matchAll(pattern)) {
    out.push({
      role: match[1],
      name: match[4].trim(),
      id: match[5],
      share: match[2] ? `${match[3]}/${match[2]}` : null,
      address: match[6].trim(),
    });
  }
  return out;
}

/** 건물내역 → {structure, floors:[[층,㎡],…]}. 같은 층 2줄은 2항목, 층 표기 없으면 '단층'. */
export function parseFloors(text) {
  const t = collapse(text);
  const floors = [...t.matchAll(/((?:지하|옥탑)?\d*층)\s*([\d,]+(?:\.\d+)?)\s*㎡/g)].map((match) => [
    match[1],
    Number(match[2].replace(/,/g, '')),
  ]);
  const first = /((?:지하|옥탑)?\d*층)\s*[\d,.]+\s*㎡/.exec(t);
  let structure = first ? t.slice(0, first.index).trim() : t;

  if (!floors.length) {
    const tail = /([\d,]+(?:\.\d+)?)\s*㎡\s*$/.exec(t);
    if (tail) {
      floors.push(['단층', Number(tail[1].replace(/,/g, ''))]);
      structure = t.slice(0, tail.index).trim();
    }
  }
  return { structure, floors };
}

/** 등기목적에서 말소 대상 순위번호. '말소회복'은 제외. */
export function parseCancelTargets(purpose) {
  const text = nosp(purpose);
  if (!text.includes('말소') || text.includes('말소회복')) return [];
  const out = [];
  for (const match of text.matchAll(/(\d+(?:-\d+)?)번/g)) {
    if (!out.includes(match[1])) out.push(match[1]);
  }
  return out;
}

export function firstDate(text) {
  const match = /(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/.exec(text || '');
  if (!match) return null;
  return `${match[1]}-${String(Number(match[2])).padStart(2, '0')}-${String(Number(match[3])).padStart(2, '0')}`;
}

/**
 * 을구 행 → 근저당 목록. 주 항목 N 에 N-M 부기를 접수순(행 순서)으로 적용한다.
 * @param {Array<{no:string,purpose:string,recv:string,cause:string,party:string,struck:boolean,linked:boolean}>} rows
 * @returns {{mortgages:object[],warnings:Set<string>,review:boolean}}
 */
export function buildMortgages(rows) {
  const list = (rows || []).filter((row) => row && row.no);
  const warnings = new Set();
  let review = false;
  const mortgages = [];

  for (const main of list.filter((row) => !row.no.includes('-'))) {
    if (!nosp(main.purpose).startsWith('근저당권설정')) continue;
    const t = collapse(main.party);
    const amount = korAmount(t);
    const debtorMatch = /채무자\s+(.+?)\s+.*?근저당권자\s+(.+?)\s+(\d{6}-[\d*]{7})/.exec(t);
    let debtor = debtorMatch ? debtorMatch[1] : null;
    if (debtor) {
      const tokens = debtor.split(' ');
      debtor = CORPORATE_PREFIXES.includes(tokens[0]) ? tokens.slice(0, 2).join(' ') : tokens[0];
    }
    const creditorMatch = /근저당권자\s+(.+?)\s+(\d{6}-[\d*]{7})/.exec(t);
    const listMatch = /공동담보목록\s*제(\S+?)호/.exec(t);

    mortgages.push({
      no: main.no,
      settle: firstDate(main.recv),
      amount: amount.amount,
      debtor,
      debtor_current: null,
      creditor: creditorMatch ? creditorMatch[1].trim() : null,
      creditor_id: creditorMatch ? creditorMatch[2] : null,
      list_no: listMatch ? listMatch[1] : null,
      notes: [],
      creditor_history: [],
      _struck: Boolean(main.struck),
      _linked: Boolean(main.linked),
    });
  }

  for (const row of list) {
    if (!row.no.includes('-') || row.struck || row.linked) continue;
    const mainNo = row.no.split('-')[0];
    const record = mortgages.find((item) => item.no === mainNo);
    if (!record) continue;

    const purpose = nosp(row.purpose);
    const t = collapse(row.party);

    if (purpose.includes('근저당권변경') && t.includes('채권최고액')) {
      const next = korAmount(t);
      warnings.add('W16');
      if (next.amount == null) {
        // TODO(확인 필요): 실제 등기부에서 금액 표기가 더 복잡할 수 있다. 판독 실패는 notes 에 남기고 검토로 넘긴다.
        record.notes.push(`최고액변경 판독 실패 (부기 ${row.no})`);
        record.review = true;
        review = true;
        continue;
      }
      record.notes.push(`최고액변경 ${record.amount}→${next.amount} (부기 ${row.no})`);
      record.amount = next.amount;
    } else if (purpose.includes('근저당권변경') && t.includes('채무자')) {
      record.notes.push(`채무자 변경(부기 ${row.no}) 검토`);
      warnings.add('W24');
      record.review = true;
      review = true;
    } else if (purpose.includes('일부이전')) {
      const match = /변제액\s*(금[\d,]+원).*?근저당권자\s+(.+?)\s+(\d{6}-[\d*]{7})/.exec(t);
      const holder = match ? match[2] : '?';
      record.notes.push(`일부이전(부기 ${row.no}): ${holder}`);
      record.partial_transfer = holder;
      warnings.add('W17');
      review = true;
    } else if (purpose.includes('근저당권이전')) {
      const match = /근저당권자\s+(.+?)\s+(\d{6}-[\d*]{7})/.exec(t);
      if (match) {
        record.creditor_history.push({
          creditor: record.creditor,
          creditor_id: record.creditor_id,
          transfer_no: row.no,
          transfer_date: firstDate(row.recv),
        });
        record.creditor = match[1].trim();
        record.creditor_id = match[2];
        record.notes.push(`근저당권 전부이전(부기 ${row.no}): 현재 채권자 반영`);
        warnings.add('W22');
      } else {
        record.notes.push(`근저당권이전 부기 ${row.no}: 신 권리자 판독 실패 → 검토`);
        record.review = true;
        review = true;
        warnings.add('W17');
      }
    }
  }

  return { mortgages, warnings, review };
}

/** 열 머리글 문자열(금액 천원). */
export function mortgageHeader({ creditor, amount, debtor, settle }) {
  const thousand = Math.round((amount || 0) / 1000);
  const text = String(thousand).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${creditor}\n금${text}천원\n채무자:${debtor}\n(${(settle || '').replace(/-/g, '.')})`;
}

function publicMortgage(mortgage) {
  const out = {
    no: mortgage.no,
    settle: mortgage.settle,
    amount: mortgage.amount,
    debtor: mortgage.debtor,
    debtor_current: mortgage.debtor_current,
    creditor: mortgage.creditor,
    creditor_id: mortgage.creditor_id,
    list_no: mortgage.list_no,
    notes: mortgage.notes,
    creditor_history: mortgage.creditor_history,
  };
  if (mortgage.partial_transfer !== undefined) out.partial_transfer = mortgage.partial_transfer;
  if (mortgage.review) out.review = true;
  return out;
}

/** 표제부 하위 표에서 말소선 없는 마지막 행(현재 값). */
function lastUnstruck(sections, key, context) {
  const entries = sections[key] || [];
  const valid = entries.filter((entry) => !judgeEntry(entry, context).struck);
  return valid.length ? valid[valid.length - 1] : null;
}

/**
 * P2 파싱 결과 + P3 판정 문맥 → §4 파일 단위 추출 JSON.
 * @param {object} parsed parseDoc 결과
 * @param {object} context buildStrikeContext 결과
 */
export function analyzeDoc(parsed, context) {
  const sections = (parsed && parsed.sections) || {};
  const meta = (parsed && parsed.meta) || {};
  const cross = crossCheck(sections, context);
  const warnings = new Set(cross.warnings || []);
  let review = Boolean(cross.needsReview);

  const sectionRows = (section) => {
    const entries = sections[`${section}|`] || [];
    const judged = cross.rows.filter((row) => row.sec === section);
    return entries.map((entry, index) => {
      const row = judged[index] || {};
      return {
        entry,
        no: entry.no,
        purpose: nosp((entry.cols || {})[1]),
        recv: (entry.cols || {})[2] || '',
        cause: (entry.cols || {})[3] || '',
        party: (entry.cols || {})[4] || '',
        struck: Boolean(row.struck),
        linked: Boolean(row.linked),
      };
    });
  };

  const gapRows = sectionRows('갑구');
  const eulRows = sectionRows('을구');

  // 명칭(상호) 변경: 유효한 부기(N-M)의 '○○의 성명(명칭) △△'
  const nameChanges = {};
  for (const rows of [gapRows, eulRows]) {
    for (const row of rows) {
      if (!row.no || !row.no.includes('-') || row.struck || row.linked) continue;
      const match = /^(.+?)의\s*성명\(명칭\)\s*(.+)$/.exec(collapse(row.party));
      if (match) nameChanges[nosp(match[1])] = match[2].trim();
    }
  }

  // 소유자: 유효한 소유권 주 항목의 마지막.
  const ownerCandidates = gapRows.filter(
    (row) =>
      row.no &&
      !row.no.includes('-') &&
      /^소유권(보존|이전|일부이전)/.test(row.purpose) &&
      !row.purpose.includes('청구권') &&
      !row.purpose.includes('가등기') &&
      !row.struck &&
      !row.linked,
  );
  const lastOwner = ownerCandidates[ownerCandidates.length - 1];
  let ownerAuto = [];
  if (lastOwner) {
    const rawParty = collapse(lastOwner.party);
    if (/수탁자|신탁자/.test(rawParty)) {
      warnings.add('W15');
      review = true;
    }
    const parties = parseParty(rawParty, OWNER_ROLES);
    if (!parties.length) {
      warnings.add('W15');
      review = true;
    }
    ownerAuto = parties.map((party) => ({
      name: party.name,
      id: party.id,
      role: party.role,
      share: party.share,
    }));
  }

  for (const owner of ownerAuto) {
    owner.current_name = nameChanges[nosp(owner.name)] ?? owner.name;
    owner.is_corp = !owner.id.endsWith('*******');
  }

  const shares = ownerAuto.map((owner) => owner.share).filter(Boolean);
  if (shares.length && shares.length === ownerAuto.length && !shareSum(shares)) {
    warnings.add('W15');
    review = true;
  }

  const ownerSummary = (parsed && parsed.ownerSummary) || [];
  if (ownerSummary.length) {
    // 최종 지분은 요약면 값 우선(갑구 계산과 다르면 W19), 표시 순서도 요약면 순서.
    const ordered = [];
    let shareMismatch = false;
    for (const summaryOwner of ownerSummary) {
      const key = `${nosp(summaryOwner.name)}|${summaryOwner.id}`;
      const auto = ownerAuto.find((owner) => `${nosp(owner.current_name)}|${owner.id}` === key);
      if (!auto) continue;
      const normalized = normalizeShare(summaryOwner.share);
      if (normalized) {
        if (auto.share && auto.share !== normalized) shareMismatch = true;
        auto.share = normalized;
      }
      ordered.push(auto);
    }
    for (const owner of ownerAuto) if (!ordered.includes(owner)) ordered.push(owner);
    ownerAuto = ordered;
    if (shareMismatch) {
      warnings.add('W19');
      review = true;
    }

    const autoKeys = new Set(ownerAuto.map((owner) => `${nosp(owner.current_name)}|${owner.id}`));
    const summaryKeys = new Set(ownerSummary.map((owner) => `${nosp(owner.name)}|${owner.id}`));
    let mismatch = autoKeys.size !== summaryKeys.size;
    for (const key of autoKeys) if (!summaryKeys.has(key)) mismatch = true;
    for (const key of summaryKeys) if (!autoKeys.has(key)) mismatch = true;
    if (mismatch) {
      warnings.add('W15');
      review = true;
    }
  } else {
    // TODO(확인 필요): '요약면 없음' 정보 로그는 P7 리포트/진단에서 붙인다(§4 JSON 키가 아님).
  }

  // 표제부: 말소선 없는 마지막 행이 현재 값.
  const titleRows = [];
  for (const [key, entries] of Object.entries(sections)) {
    if (!key.startsWith('표제부|')) continue;
    for (const entry of entries) {
      titleRows.push({ sub: key.slice('표제부|'.length), entry, struck: judgeEntry(entry, context).struck });
    }
  }

  let properties = [];
  if (meta.type === '토지') {
    const valid = titleRows.filter((row) => !row.struck);
    const chosen = valid[valid.length - 1];
    if (chosen) {
      const cols = chosen.entry.cols || {};
      const area = /([\d,.]+)㎡/.exec(cols[4] || '');
      properties = [
        {
          kind: 'land',
          address: cols[2] || null,
          category: cols[3] || null,
          area: area ? Number(area[1].replace(/,/g, '')) : null,
          title_no: chosen.entry.no,
          title_rows: titleRows.length,
          title_struck: titleRows.filter((row) => row.struck).map((row) => row.entry.no),
        },
      ];
    } else {
      // TODO(확인 필요): 표제부 유효 행이 하나도 없을 때의 대체 값. 임의 확정하지 않는다.
      review = true;
    }
    if (properties[0] && NON_EVALUABLE_CATEGORIES.has(nosp(properties[0].category))) warnings.add('W18');
  } else if (meta.type === '건물') {
    const valid = titleRows.filter((row) => !row.struck);
    const chosen = valid[valid.length - 1];
    if (chosen) {
      const cols = chosen.entry.cols || {};
      const parsedFloors = parseFloors(cols[3] || '');
      properties = [
        {
          kind: 'building',
          address: (cols[2] || '').split(/\s*\[도로명주소\]/)[0].trim(),
          structure: parsedFloors.structure,
          floors: parsedFloors.floors,
        },
      ];
    } else {
      review = true;
    }
  } else if (meta.type === '집합건물') {
    const building = lastUnstruck(sections, '표제부|1동의건물의표시', context);
    const unit = lastUnstruck(sections, '표제부|전유부분의건물의표시', context);
    const site = lastUnstruck(sections, '표제부|대지권의표시', context);
    if (building && unit && site) {
      const bc = building.cols || {};
      const uc = unit.cols || {};
      const sc = site.cols || {};
      const areaMatch = /([\d,.]+)㎡/.exec(uc[3] || '');
      const area = areaMatch ? Number(areaMatch[1].replace(/,/g, '')) : null;
      const structure =
        areaMatch && area != null ? (uc[3] || '').split(areaMatch[1])[0].trim() : (uc[3] || '').trim();
      properties = [
        {
          kind: 'unit',
          address: `${(bc[2] || '').split(/\s*\[도로명주소\]/)[0].trim()} ${(uc[2] || '').trim()}`.trim(),
          structure,
          area,
          bldg_structure: parseFloors(bc[3] || '').structure,
          site_right: sc[2] || null,
        },
      ];
    } else {
      // TODO(확인 필요): 집합건물 4개 표 중 필수 표가 없을 때의 대체 값.
      review = true;
    }
  }

  // 근저당: 유효 주 항목만 출력, struck/linked 는 excluded 로.
  const eulRowInputs = eulRows.map((row) => ({
    no: row.no,
    purpose: row.purpose,
    recv: row.recv,
    cause: row.cause,
    party: row.party,
    struck: row.struck,
    linked: row.linked,
  }));
  const built = buildMortgages(eulRowInputs);
  for (const warning of built.warnings) warnings.add(warning);
  if (built.review) review = true;
  for (const mortgage of built.mortgages) {
    mortgage.debtor_current = mortgage.debtor ? nameChanges[nosp(mortgage.debtor)] ?? mortgage.debtor : null;
  }
  const mortgagesValid = built.mortgages
    .filter((mortgage) => !mortgage._struck && !mortgage._linked)
    .map(publicMortgage);

  const gapDerived = cross.rows.filter(
    (row) =>
      row.sec === '갑구' &&
      !row.struck &&
      !row.linked &&
      !row.purpose.includes('말소') &&
      !/^소유권(보존|이전|일부이전)$/.test(row.purpose),
  );
  const gapLimits = gapDerived.map((row) => row.no);
  const gapLimitPurposes = gapDerived
    .filter((row) => !row.purpose.includes('명의인표시변경'))
    .map((row) => row.purpose);

  const warningList = [...warnings].sort();
  const needsReview = review || cross.errors.length > 0;
  const grade = needsReview ? 'NEEDS_REVIEW' : warningList.length ? 'OK_WITH_WARNINGS' : 'OK';

  return {
    file: meta.file ?? null,
    producer: meta.producer ?? null,
    type: meta.type ?? null,
    title_line: meta.title_line ?? null,
    view_dates: meta.view_dates || [],
    owner_auto: ownerAuto,
    owner_summary: ownerSummary,
    properties,
    mortgages_valid: mortgagesValid,
    excluded: cross.excluded,
    gap_limits: gapLimits,
    gap_limit_purposes: gapLimitPurposes,
    strike_audit: cross.audit,
    summary_sets: (parsed && parsed.summarySets) || {},
    derived_extra_not_in_summary: cross.derivedExtra,
    lists: (parsed && parsed.lists) || {},
    name_changes: nameChanges,
    warnings: warningList,
    errors: cross.errors,
    needsReview,
    grade,
  };
}
