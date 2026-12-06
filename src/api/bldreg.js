// P8: 건축HUB 건축물대장 표제부 API. 선택 기능이며 기본은 호출하지 않는다.
// 인증키는 빌드 시 주입된 내장 키 또는 화면에서 직접 입력한 키(메모리)만 쓴다.
// 네트워크 호출은 이 파일과 landprice.js 에만 둔다(check:offline).
import { lookupBjd, parseJibunList } from './bjd.js';
import { mapLimit } from './concurrency.js';
import {
  encodeKeyParam,
  isAuthFailure,
  isDailyLimitFailure,
  isPerSecondFailure,
  selectKey,
} from './key.js';

export const BLDREG_BASE_URL = 'https://apis.data.go.kr/1613000/BldRgstHubService';
export const BLDREG_OPERATION = 'getBrTitleInfo';
// data.go.kr 15134735 '건축HUB_건축물대장 총괄표제부 조회'. 표제부와 같은 요청변수를 쓴다.
export const BLDREG_RECAP_OPERATION = 'getBrRecapTitleInfo';
export const AUTH_ERROR_MESSAGE = '건축물대장 조회 실패(네트워크/키)';
export const DAILY_LIMIT_ERROR_MESSAGE = '건축물대장 조회 일일 한도 초과';
export const PER_SECOND_ERROR_MESSAGE = '건축물대장 조회 초당 한도 초과';
export const BUILDING_YEAR_NOTE = '건축년도 확인 필요';
export const BLDREG_CATEGORY_LABELS = {
  off: '키 없음(사용 안 함)',
  key_missing: '키 없음(사용 안 함)',
  auth: '키 오류',
  daily_limit: '일일 한도',
  per_second: '초당 한도',
  no_result: '결과 없음',
  network: '네트워크·CORS',
  parse: '응답 파싱 실패',
  address: '주소→법정동 코드 매칭 실패',
};

// npm run build 때 .env.local 의 BLDREG_KEY 를 esbuild define 으로 주입한다.
// 번들하지 않는 테스트(node --test)에서는 식별자가 없으므로 빈 값이 된다.
const BUILTIN_KEY = typeof __BLDREG_KEY__ === 'string' ? __BLDREG_KEY__ : '';
export const hasBuiltinKey = Boolean(BUILTIN_KEY);

const NOTE = BUILDING_YEAR_NOTE;

const pad4 = (value) => String(value || '0').replace(/\D/g, '').padStart(4, '0').slice(-4);
const safe = (value) => String(value == null ? '' : value);

function errorKindOf(resultCode, resultMsg) {
  if (isPerSecondFailure(resultCode, resultMsg)) return 'per_second';
  if (isDailyLimitFailure(resultCode, resultMsg)) return 'daily_limit';
  if (isAuthFailure(resultCode, resultMsg)) return 'auth';
  return 'api';
}

function combineRemark(...notes) {
  return notes.filter(Boolean).join('; ');
}

/** 조회 결과를 리포트용 원인 코드로 바꾼다. */
function categoryOf(parsed) {
  if (!parsed) return 'network';
  if (parsed.warning === 'W23') return 'address';
  if (parsed.authError || parsed.errorKind === 'auth') return 'auth';
  if (parsed.errorKind === 'per_second') return 'per_second';
  if (parsed.errorKind === 'daily_limit' || parsed.errorKind === 'quota') return 'daily_limit';
  if (parsed.errorKind === 'parse' || parsed.reason === 'parse') return 'parse';
  if (parsed.errorKind === 'network' || parsed.errorKind === 'http' || parsed.errorKind === 'api') {
    return 'network';
  }
  return 'no_result';
}

/** 사용승인일(YYYYMMDD) → 연도 문자열. 없으면 ''. */
export function extractUseYear(useAprDay) {
  const match = /^(\d{4})/.exec(safe(useAprDay).trim());
  return match ? match[1] : '';
}

/**
 * 사용승인일(YYYYMMDD) → `YYYY.MM` 문자열. 월이 없거나 00이면 연도만.
 * D열은 연도·월을 함께 표시한다.
 */
export function extractUseYearMonth(useAprDay) {
  const match = /^(\d{4})(\d{2})?/.exec(safe(useAprDay).trim());
  if (!match) return '';
  const month = match[2];
  if (!month || month === '00') return match[1];
  return `${match[1]}.${month}`;
}

function asArray(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') return value.trim() ? [value] : [];
  if (typeof value === 'object') return [value];
  return [];
}

function tagText(xml, tag) {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
  return match ? match[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
}

function parseXml(payload) {
  // 정상 응답은 resultCode/resultMsg, HTTP 403 오류 봉투는 returnReasonCode/errMsg 를 쓴다.
  const resultCode = tagText(payload, 'resultCode') || tagText(payload, 'returnReasonCode');
  const resultMsg = tagText(payload, 'resultMsg') || tagText(payload, 'errMsg') || tagText(payload, 'returnAuthMsg');
  const totalCount = Number(tagText(payload, 'totalCount')) || 0;
  const itemBlocks = [...payload.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((match) => match[1]);
  let items = itemBlocks.map((block) => ({
    dongNm: tagText(block, 'dongNm'),
    mainAtchGbCd: tagText(block, 'mainAtchGbCd'),
    mainAtchGbCdNm: tagText(block, 'mainAtchGbCdNm'),
    mainPurpsCdNm: tagText(block, 'mainPurpsCdNm'),
    totArea: tagText(block, 'totArea'),
    useAprDay: tagText(block, 'useAprDay'),
    platPlc: tagText(block, 'platPlc'),
  }));
  if (items.length === 0 && tagText(payload, 'useAprDay')) {
    items = [
      {
        dongNm: tagText(payload, 'dongNm'),
        mainAtchGbCd: tagText(payload, 'mainAtchGbCd'),
        mainAtchGbCdNm: tagText(payload, 'mainAtchGbCdNm'),
        mainPurpsCdNm: tagText(payload, 'mainPurpsCdNm'),
        totArea: tagText(payload, 'totArea'),
        useAprDay: tagText(payload, 'useAprDay'),
        platPlc: tagText(payload, 'platPlc'),
      },
    ];
  }
  return { resultCode, resultMsg, totalCount, items };
}

/**
 * 건축물대장 표제부 요청 URL. serviceKey 는 기본적으로 한 번 인코딩한다.
 * @param {{serviceKey:string, code?:string, sigunguCd?:string, bjdongCd?:string,
 *   platGbCd?:string, bun?:string, ji?:string, numOfRows?:number, pageNo?:number,
 *   encodeServiceKey?:boolean, dongNm?:string, baseUrl?:string, operation?:string}} params
 */
export function buildBrTitleUrl(params = {}) {
  const code = safe(params.code);
  const sigunguCd = safe(params.sigunguCd || code.slice(0, 5));
  const bjdongCd = safe(params.bjdongCd || code.slice(5, 10));
  const rawServiceKey = safe(params.serviceKey);
  // `%`가 있으면 이미 인코딩된 키로 보고 그대로 쓴다. 없으면 한 번만 인코딩한다.
  const encodeServiceKey = params.encodeServiceKey === false ? false : true;
  const keyValue = encodeServiceKey ? encodeKeyParam(rawServiceKey) : rawServiceKey;
  const entries = [
    ['serviceKey', keyValue, false],
    ['sigunguCd', sigunguCd, true],
    ['bjdongCd', bjdongCd, true],
    ['platGbCd', safe(params.platGbCd || '0'), true],
    ['bun', pad4(params.bun), true],
    ['ji', pad4(params.ji), true],
    ['_type', 'json', true],
    ['numOfRows', String(Number(params.numOfRows) > 0 ? Number(params.numOfRows) : 100), true],
    ['pageNo', String(Number(params.pageNo) > 0 ? Number(params.pageNo) : 1), true],
  ];
  const query = entries
    .map(([key, value, encode]) => `${key}=${encode ? encodeURIComponent(value) : value}`)
    .join('&');
  const base = safe(params.baseUrl || BLDREG_BASE_URL).replace(/\/$/, '');
  const operation = safe(params.operation || BLDREG_OPERATION);
  return `${base}/${operation}?${query}`;
}

function normalizeDongKey(value) {
  const text = safe(value).replace(/\s+/g, '').replace(/^제/, '');
  if (!text) return '';
  const digits = /(\d+)/.exec(text);
  // 제2동 = 2동 = 제2동호 → 숫자만 비교한다.
  return digits ? `n:${Number(digits[1])}` : `t:${text.replace(/호$/, '')}`;
}

function areaOf(item) {
  const value = Number(safe(item && item.totArea).replace(/,/g, ''));
  return Number.isFinite(value) ? value : 0;
}

function withinArea(item, area) {
  const target = Number(area);
  if (!Number.isFinite(target) || target <= 0) return false;
  return Math.abs(areaOf(item) - target) <= target * 0.01;
}

function isAttachedBuilding(item) {
  const code = safe(item && item.mainAtchGbCd).replace(/\s+/g, '');
  if (code) return code !== '0';
  const name = safe(item && item.mainAtchGbCdNm).replace(/\s+/g, '');
  return name.includes('부속');
}

function fallbackSelection(items, allowAttached = false) {
  const eligible = allowAttached ? items : items.filter((item) => !isAttachedBuilding(item));
  if (!eligible.length) return { item: null, remark: null, matched: 'fallback' };
  const mains = eligible.filter((item) => !isAttachedBuilding(item));
  const candidates = mains.length ? mains : eligible;
  const selected = candidates.reduce((best, item) => (areaOf(item) > areaOf(best) ? item : best), candidates[0]);
  return { item: selected, remark: '동 특정 불가, 확인 필요', matched: 'fallback' };
}

/**
 * 한 지번의 대장 후보에서 (a) 동명칭, (b) 등기부 면적 ±1%, (c) 주건축물 최대
 * 순서로 고른다. matched 는 dong/area/single/fallback 이며, fallback 이면
 * 이 지번에서는 동·면적 일치를 못 찾았다는 뜻이다.
 * 부속건축물(mainAtchGbCd≠0)은 동명칭이 정확히 일치할 때만 후보로 쓴다.
 */
function selectBuildingItem(items, dongNm, registryArea) {
  if (!items.length) return { item: null, remark: null, matched: 'fallback' };
  const dong = normalizeDongKey(dongNm);
  const area = Number(registryArea);
  const hasArea = Number.isFinite(area) && area > 0;
  const hasCriteria = Boolean(dong) || hasArea;
  const dongMatches = dong ? items.filter((item) => normalizeDongKey(item.dongNm) === dong) : [];
  // 동명칭이 맞지 않는 부속건축물은 면적만으로 고르지 않는다.
  const areaMatches = hasArea
    ? items.filter((item) => !isAttachedBuilding(item) && withinArea(item, area))
    : [];

  // 동·면적 단서가 전혀 없으면 주건축물 1건만 그대로 쓴다.
  if (!hasCriteria) {
    if (items.length === 1 && !isAttachedBuilding(items[0])) {
      return { item: items[0], remark: null, matched: 'single' };
    }
    return fallbackSelection(items);
  }

  if (dongMatches.length) {
    if (dongMatches.length === 1) return { item: dongMatches[0], remark: null, matched: 'dong' };
    const areaInDong = hasArea ? dongMatches.filter((item) => withinArea(item, area)) : [];
    if (areaInDong.length === 1) return { item: areaInDong[0], remark: null, matched: 'dong' };
    const pool = areaInDong.length > 1 ? areaInDong : dongMatches;
    return { ...fallbackSelection(pool, true), matched: 'dong' };
  }

  if (areaMatches.length) {
    if (areaMatches.length === 1) return { item: areaMatches[0], remark: null, matched: 'area' };
    return { ...fallbackSelection(areaMatches), matched: 'area' };
  }

  return fallbackSelection(items);
}

/**
 * 건축물대장 응답(JSON 객체·문자열·XML) → 건축년도 후보.
 * @param {object|string} payload
 * @param {{dongNm?:string, registryArea?:number}} [options]
 * @returns {{ok:boolean, resultCode:string, resultMsg:string, items:object[],
 *   item:object|null, year:string|null, note:string|null, authError:boolean, error:string|null}}
 */
export function parseBrTitle(payload, options = {}) {
  try {
    let resultCode = '00';
    let resultMsg = '';
    let items = [];
    let totalCount = 0;
    let parsed = payload;

    if (typeof payload === 'string') {
      if (payload.trim().startsWith('<')) {
        const xml = parseXml(payload);
        resultCode = xml.resultCode || '00';
        resultMsg = xml.resultMsg || '';
        totalCount = xml.totalCount || 0;
        items = xml.items;
      } else {
        parsed = JSON.parse(payload);
      }
    }

    if (Array.isArray(parsed)) {
      items = asArray(parsed);
      totalCount = totalCount || items.length;
    } else if (parsed && typeof parsed === 'object') {
      // data.go.kr 는 키 오류·트래픽 초과를 HTTP 403 + OpenAPI_ServiceResponse 로도 준다.
      const openApi = parsed.OpenAPI_ServiceResponse;
      if (openApi && typeof openApi === 'object') {
        const header = openApi.cmmMsgHeader || {};
        resultCode = safe(header.returnReasonCode || header.resultCode || '99');
        resultMsg = safe(header.returnAuthMsg || header.errMsg || header.resultMsg || '');
      } else {
        const response = parsed.response || parsed;
        const header = response.header || {};
        const body = response.body || {};
        resultCode = safe(header.resultCode == null ? '00' : header.resultCode);
        resultMsg = safe(header.resultMsg);
        totalCount = Number(body.totalCount) || 0;
        const rawItems =
          body.items && typeof body.items === 'object' && 'item' in body.items ? body.items.item : body.items;
        if (rawItems !== undefined) items = asArray(rawItems);
        if (!totalCount) totalCount = items.length;
      }
    }

    // 일부 API 는 성공 코드를 '0' 으로 준다. '03'(NODATA)은 결과 없음으로 본다.
    if (resultCode !== '00' && resultCode !== '0' && resultCode !== '03') {
      const kind = errorKindOf(resultCode, resultMsg);
      return {
        ok: false,
        resultCode,
        resultMsg,
        totalCount,
        items: [],
        item: null,
        year: null,
        yearMonth: null,
        note: NOTE,
        remark: null,
        authError: kind === 'auth',
        errorKind: kind,
        category:
          kind === 'per_second'
            ? 'per_second'
            : kind === 'daily_limit'
              ? 'daily_limit'
              : kind === 'auth'
                ? 'auth'
                : 'network',
        reason: kind,
        error:
          kind === 'per_second'
            ? PER_SECOND_ERROR_MESSAGE
            : kind === 'daily_limit'
              ? DAILY_LIMIT_ERROR_MESSAGE
              : AUTH_ERROR_MESSAGE,
      };
    }

    const selection = selectBuildingItem(items, options.dongNm, options.registryArea);
    const selected = selection.item;
    const year = selected ? extractUseYear(selected.useAprDay) : '';
    const yearMonth = selected ? extractUseYearMonth(selected.useAprDay) : '';
    const reason = !items.length
      ? 'no_result'
      : !selected
        ? 'no_dong_match'
        : year
          ? null
          : 'no_useAprDay';
    return {
      ok: true,
      resultCode,
      resultMsg,
      totalCount,
      items,
      item: selected,
      year: year || null,
      yearMonth: yearMonth || null,
      note: year ? null : NOTE,
      remark: year ? selection.remark : null,
      authError: false,
      errorKind: null,
      reason,
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      resultCode: '',
      resultMsg: '',
      totalCount: 0,
      items: [],
      item: null,
      year: null,
      yearMonth: null,
      note: NOTE,
      remark: null,
      authError: false,
      errorKind: 'parse',
      reason: 'parse',
      error: '건축물대장 응답을 해석하지 못했습니다.',
    };
  }
}

/** 캐시한 응답에서 이 건물(동·면적)에 맞는 1건을 다시 고른다. */
function applySelection(parsed, request) {
  if (!parsed || parsed.ok === false) return parsed;
  if (!Array.isArray(parsed.items) || parsed.items.length === 0) return parsed;
  const selection = selectBuildingItem(parsed.items, request.dongNm, request.registryArea);
  const selected = selection.item;
  const year = selected ? extractUseYear(selected.useAprDay) : '';
  const yearMonth = selected ? extractUseYearMonth(selected.useAprDay) : '';
  return {
    ...parsed,
    item: selected,
    year: year || null,
    yearMonth: yearMonth || null,
    note: year ? null : NOTE,
    remark: year ? selection.remark : null,
    matchKind: selection.matched,
    reason: selected ? (year ? null : 'no_useAprDay') : 'no_dong_match',
  };
}

/** 건물 표제부의 층별 면적 합(집합건물은 전유면적)을 등기부 면적으로 쓴다. */
function propertyArea(property) {
  if (!property) return null;
  if (property.kind === 'unit') {
    const area = Number(property.area);
    return Number.isFinite(area) && area > 0 ? area : null;
  }
  const floors = Array.isArray(property.floors) ? property.floors : [];
  const total = floors.reduce((sum, entry) => {
    const area = Number(Array.isArray(entry) ? entry[1] : entry && entry.area);
    return sum + (Number.isFinite(area) ? area : 0);
  }, 0);
  return total > 0 ? total : null;
}

/**
 * fetch 한 곳. 오류 메시지에 URL·키를 넣지 않는다.
 * 23(초당 한도)은 1초 간격으로 최대 2번 더 시도하고, 22(일일 한도)는 재시도하지 않는다.
 * 네트워크·CORS·HTTP 실패는 2초 뒤 1번 더 시도한다.
 * @param {object} params buildBrTitleUrl 파라미터
 * @param {{fetchImpl?:Function, sleepImpl?:Function, retryDelayMs?:number,
 *   networkRetryDelayMs?:number}} [options]
 */
export async function fetchBrTitle(params, options = {}) {
  const fetchImpl = options.fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  const sleep = options.sleepImpl || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const failure = (resultCode = '', resultMsg = '', errorKind = 'http') => ({
    ok: false,
    resultCode,
    resultMsg,
    totalCount: 0,
    items: [],
    item: null,
    year: null,
    yearMonth: null,
    note: NOTE,
    remark: null,
    authError: false,
    errorKind,
    reason: errorKind,
    error: AUTH_ERROR_MESSAGE,
  });
  if (!fetchImpl) return failure('', '', 'network');

  const pageSize = Number(params.numOfRows) > 0 ? Number(params.numOfRows) : 100;
  const maxPages = 10;
  const requestOnce = async (pageNo) => {
    const url = buildBrTitleUrl({ ...params, numOfRows: pageSize, pageNo });
    try {
      const response = await fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json' } });
      // HTTP 403 이어도 본문에 SERVICE_KEY/TRAFFIC 오류 코드가 들어 있다. 먼저 읽어서 분류한다.
      const text =
        response && typeof response.text === 'function'
          ? await response.text()
          : response && typeof response.json === 'function'
            ? JSON.stringify(await response.json())
            : String(response);
      const parsed = parseBrTitle(text, { dongNm: params.dongNm, registryArea: params.registryArea });
      if (response && response.ok === false) {
        return parsed && parsed.ok === false
          ? parsed
          : failure(parsed && parsed.resultCode, parsed && parsed.resultMsg, 'http');
      }
      return parsed;
    } catch (error) {
      return failure('', '', 'network');
    }
  };

  // 23(초당 한도)만 1초 간격으로 최대 2번 더 시도한다. 22(일일 한도)는 재시도하지 않는다.
  const withPerSecondRetry = async (pageNo) => {
    let parsed = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      parsed = await requestOnce(pageNo);
      if (!parsed || parsed.errorKind !== 'per_second' || attempt === 2) return parsed;
      await sleep(options.retryDelayMs == null ? 1000 : options.retryDelayMs);
    }
    return parsed;
  };

  const requestPage = async (pageNo) => {
    let parsed = await withPerSecondRetry(pageNo);
    // 네트워크·CORS·HTTP 실패는 2초 뒤 1번만 더 시도한다.
    if (parsed && (parsed.errorKind === 'network' || parsed.errorKind === 'http')) {
      await sleep(options.networkRetryDelayMs == null ? 2000 : options.networkRetryDelayMs);
      parsed = await withPerSecondRetry(pageNo);
    }
    return parsed;
  };

  const first = await requestPage(1);
  if (!first || first.ok === false) return first;

  const items = [...(first.items || [])];
  let totalCount = Number(first.totalCount) || items.length;
  let page = 1;
  while (items.length < totalCount && page < maxPages) {
    page += 1;
    const next = await requestPage(page);
    if (!next || next.ok === false) {
      // 뒤 페이지가 실패해도 이미 받은 후보는 버리지 않는다.
      const partial = { ...first, items, totalCount, received: items.length, pages: page - 1 };
      partial.paginationError = (next && next.errorKind) || 'http';
      return applySelection(partial, { dongNm: params.dongNm, registryArea: params.registryArea });
    }
    const nextItems = next.items || [];
    if (!nextItems.length) break;
    items.push(...nextItems);
    totalCount = Math.max(totalCount, Number(next.totalCount) || 0, items.length);
  }

  return applySelection(
    { ...first, items, totalCount, received: items.length, pages: page },
    { dongNm: params.dongNm, registryArea: params.registryArea },
  );
}

/**
 * 건물·집합건물 문서들의 건축년도를 조회한다. 코드 매칭 실패는 W23, API 실패는 비고만 남긴다.
 * 동시 호출은 최대 3건. 인증키 오류와 22(일일 한도)면 남은 호출을 건너뛴다.
 * 23(초당 한도)은 해당 건만 1초 간격으로 3회 시도하고, 실패해도 다음 건은 계속한다.
 * 소재지의 지번이 여러 개면 첫 지번부터 순서대로 조회하고 지번당 한 번만 호출한다.
 * @param {object[]} docs analyzeDoc 결과
 * @param {{mode?:string, manualKey?:string, serviceKey?:string, enabled?:boolean,
 *   fetchImpl?:Function, sleepImpl?:Function, retryDelayMs?:number,
 *   networkRetryDelayMs?:number, concurrency?:number}} [options]
 * @returns {Promise<{results:Map<string,object>, targets:object[], keyError:object|null,
 *   requests:number, called:number, mode:string}>}
 */
export async function resolveBuildingYears(docs, options = {}) {
  const selection = selectKey(options, BUILTIN_KEY);
  const results = new Map();
  const targets = [];
  if (selection.mode === 'off') {
    return { results, targets, keyError: null, requests: 0, called: 0, mode: 'off' };
  }

  const setResult = (id, info, meta = {}) => {
    results.set(id, info);
    targets.push({ id, file: meta.file, address: meta.address || null, info });
  };

  const requests = [];
  for (const doc of Array.isArray(docs) ? docs : []) {
    if (!doc || (doc.type !== '건물' && doc.type !== '집합건물')) continue;
    const allProperties = doc.properties || [];
    const selectedProperties = allProperties.filter(
      (item) => item && (item.kind === 'building' || item.kind === 'unit'),
    );
    // 건물·집합건물 속성이 여러 개면 각각을 별도 대상으로 조회한다.
    const properties = selectedProperties.length ? selectedProperties : allProperties.slice(0, 1);
    if (!properties.length) {
      setResult(
        doc.file,
        { year: null, warning: 'W23', category: 'address', note: NOTE, reason: 'no_address', queries: [] },
        { file: doc.file },
      );
      continue;
    }
    const multiple = properties.length > 1;
    properties.forEach((property, index) => {
      const id = multiple ? `${doc.file}#${index + 1}` : doc.file;
      const address = property && property.address;
      if (!address) {
        setResult(
          id,
          { year: null, warning: 'W23', category: 'address', note: NOTE, reason: 'no_address', queries: [] },
          { file: doc.file },
        );
        return;
      }
      const match = lookupBjd(address);
      if (!match.ok) {
        setResult(
          id,
          {
            year: null,
            warning: 'W23',
            category: 'address',
            note: NOTE,
            reason: match.reason,
            address,
            queries: [],
          },
          { file: doc.file, address },
        );
        return;
      }
      const jibuns = parseJibunList(address);
      if (!jibuns.parcels.length) {
        setResult(
          id,
          {
            year: null,
            warning: 'W23',
            category: 'address',
            note: NOTE,
            reason: 'no_jibun',
            address,
            queries: [],
          },
          { file: doc.file, address },
        );
        return;
      }
      requests.push({
        id,
        file: doc.file,
        type: doc.type,
        address,
        code: match.code,
        sigunguCd: match.sigunguCd || match.code.slice(0, 5),
        bjdongCd: match.bjdongCd || match.code.slice(5, 10),
        dongNm: jibuns.dongNm,
        registryArea: propertyArea(property),
        parcels: jibuns.parcels,
      });
    });
  }

  if (!requests.length) {
    return { results, targets, keyError: null, requests: 0, called: 0, mode: selection.mode };
  }

  if (selection.error) {
    const category = 'key_missing';
    const keyError = {
      ok: false,
      authError: false,
      category,
      errorKind: 'auth',
      error: AUTH_ERROR_MESSAGE,
      note: NOTE,
      year: null,
      reason: selection.error,
    };
    for (const request of requests) {
      setResult(
        request.id,
        {
          year: null,
          note: NOTE,
          category,
          errorKind: 'auth',
          error: AUTH_ERROR_MESSAGE,
          address: request.address,
          queries: [],
        },
        { file: request.file, address: request.address },
      );
    }
    return { results, targets, keyError, requests: requests.length, called: 0, mode: selection.mode };
  }

  const fetchOptions = {
    fetchImpl: options.fetchImpl,
    sleepImpl: options.sleepImpl,
    retryDelayMs: options.retryDelayMs,
    networkRetryDelayMs: options.networkRetryDelayMs,
  };
  const queryMeta = (request, parcel, overrides = {}) => ({
    sigunguCd: request.sigunguCd,
    bjdongCd: request.bjdongCd,
    platGbCd: parcel.platGbCd,
    bun: parcel.bun,
    ji: overrides.ji == null ? parcel.ji : pad4(overrides.ji),
    address: request.address,
  });

  // 같은 지번(과 오퍼레이션)은 여러 동이 같은 PDF에 있어도 한 번만 조회한다.
  const queryCache = new Map();
  const queryParcel = (request, parcel, overrides = {}) => {
    const operation = overrides.operation || BLDREG_OPERATION;
    const ji = overrides.ji == null ? parcel.ji : pad4(overrides.ji);
    const key = [
      request.sigunguCd,
      request.bjdongCd,
      parcel.platGbCd,
      parcel.bun,
      ji,
      operation,
    ].join('|');
    if (!queryCache.has(key)) {
      queryCache.set(
        key,
        fetchBrTitle(
          {
            serviceKey: selection.key,
            sigunguCd: request.sigunguCd,
            bjdongCd: request.bjdongCd,
            platGbCd: parcel.platGbCd,
            bun: parcel.bun,
            ji,
            operation,
            dongNm: request.dongNm,
            registryArea: request.registryArea,
          },
          fetchOptions,
        ),
      );
    }
    return queryCache.get(key);
  };

  // 첫 지번부터 조회한다. 대장이 있어도 동·면적 일치가 없으면 다음 지번을 본다.
  // 모든 지번을 본 뒤에도 일치가 없을 때만 전체 후보에서 주건축물 최대를 고른다.
  // 모든 지번이 비었을 때만 ① 부번 0000, ② 집합건물 총괄표제부를 한 번 더 본다.
  const resolveRequest = async (request) => {
    const originalQueries = request.parcels.map((parcel) => queryMeta(request, parcel));
    let lastParsed = null;
    let found = null;
    let deferredItems = [];
    let deferredParsed = null;

    for (let index = 0; index < request.parcels.length; index += 1) {
      const parcel = request.parcels[index];
      const meta = originalQueries[index];
      const parsed = applySelection(await queryParcel(request, parcel), request);
      if (parsed) {
        meta.totalCount = Number(parsed.totalCount) || 0;
        meta.received = Array.isArray(parsed.items) ? parsed.items.length : 0;
      }
      if (!parsed || parsed.ok === false) {
        return {
          ...(parsed || {}),
          query: meta,
          queries: originalQueries.slice(0, index + 1),
          remark: (parsed && parsed.remark) || null,
          fallback: null,
        };
      }
      lastParsed = parsed;
      if (!Array.isArray(parsed.items) || parsed.items.length === 0) continue;
      // 동명칭이나 면적이 맞은 지번이면 여기서 확정한다.
      if (parsed.matchKind && parsed.matchKind !== 'fallback') {
        found = { parsed, parcel, meta, index };
        break;
      }
      // 이 지번의 대장은 동·면적이 맞지 않는다. 다음 지번을 더 본다.
      deferredItems = deferredItems.concat(parsed.items);
      deferredParsed = parsed;
    }

    if (found) {
      const remark =
        found.index > 0 ? combineRemark(`대장 지번 ${found.parcel.label}`, found.parsed.remark) : found.parsed.remark || null;
      return {
        ...found.parsed,
        query: found.meta,
        queries: originalQueries.slice(0, found.index + 1),
        remark,
        fallback: null,
      };
    }

    // 모든 지번에 대장은 있었지만 동·면적 일치가 하나도 없을 때만 전체 후보에서 고른다.
    if (deferredItems.length) {
      const merged = applySelection({ ...(deferredParsed || lastParsed || {}), items: deferredItems }, request);
      const remark =
        merged.matchKind === 'fallback'
          ? merged.item
            ? '동 특정 불가, 확인 필요'
            : null
          : merged.remark || null;
      return {
        ...merged,
        query: originalQueries[0],
        queries: originalQueries,
        remark,
        fallback: 'main',
      };
    }

    let fallback = null;
    for (const parcel of request.parcels) {
      if (parcel.ji === '0000') continue;
      fallback = 'ji0000';
      const meta = queryMeta(request, parcel, { ji: '0000' });
      const retried = applySelection(await queryParcel(request, parcel, { ji: '0000' }), request);
      if (!retried || retried.ok === false) {
        return {
          ...(retried || {}),
          query: meta,
          queries: originalQueries,
          remark: (retried && retried.remark) || null,
          fallback,
        };
      }
      lastParsed = retried || lastParsed;
      if (Array.isArray(retried.items) && retried.items.length > 0) {
        return {
          ...retried,
          query: meta,
          queries: originalQueries,
          remark: combineRemark('대장 지번 상이(부번 무시)', retried.remark),
          fallback,
        };
      }
    }

    if (request.type === '집합건물') {
      fallback = 'recap';
      const parcel = request.parcels[0];
      const meta = queryMeta(request, parcel);
      const recap = applySelection(
        await queryParcel(request, parcel, { operation: BLDREG_RECAP_OPERATION }),
        request,
      );
      if (!recap || recap.ok === false) {
        return {
          ...(recap || {}),
          query: meta,
          queries: originalQueries,
          remark: (recap && recap.remark) || null,
          fallback,
        };
      }
      lastParsed = recap || lastParsed;
      if (Array.isArray(recap.items) && recap.items.length > 0) {
        return {
          ...recap,
          query: meta,
          queries: originalQueries,
          remark: combineRemark('총괄표제부 기준', recap.remark),
          fallback,
        };
      }
    }

    return {
      ...(lastParsed || {}),
      query: originalQueries[0],
      queries: originalQueries,
      remark: (lastParsed && lastParsed.remark) || null,
      fallback,
    };
  };

  const { results: fetched, keyError } = await mapLimit(
    requests,
    Math.max(1, Math.min(3, options.concurrency || 3)),
    resolveRequest,
    // 22(일일 한도)만 남은 호출을 멈춘다. 23(초당 한도)은 해당 건만 실패하고 계속한다.
    (result) => Boolean(result && (result.authError || result.errorKind === 'daily_limit')),
  );

  requests.forEach((request, index) => {
    const parsed = fetched[index] || {};
    if (parsed.year) {
      setResult(
        request.id,
        {
          year: parsed.year,
          yearMonth: parsed.yearMonth || parsed.year,
          note: null,
          warning: null,
          category: null,
          remark: parsed.remark || null,
          query: parsed.query || null,
          queries: parsed.queries || [],
          fallback: parsed.fallback || null,
          address: request.address,
        },
        { file: request.file, address: request.address },
      );
      return;
    }
    const category =
      parsed.warning === 'W23'
        ? 'address'
        : !fetched[index] && keyError
          ? keyError.category || 'network'
          : categoryOf(parsed);
    setResult(
      request.id,
      {
        year: null,
        yearMonth: null,
        note: NOTE,
        warning: parsed.warning || null,
        category,
        error: parsed.error || (keyError && keyError.error) || null,
        errorKind: parsed.errorKind || (keyError && keyError.errorKind) || null,
        reason: parsed.reason || null,
        remark: parsed.remark || null,
        query: parsed.query || null,
        queries: parsed.queries || [],
        fallback: parsed.fallback || null,
        skipped: Boolean(parsed.skipped) || (!fetched[index] && Boolean(keyError)),
        address: request.address,
      },
      { file: request.file, address: request.address },
    );
  });

  return {
    results,
    targets,
    keyError,
    requests: requests.length,
    called: fetched.filter((item) => item && !item.skipped).length,
    mode: selection.mode,
  };
}
