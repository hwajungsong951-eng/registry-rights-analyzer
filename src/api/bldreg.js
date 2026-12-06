// P8: 건축HUB 건축물대장 표제부 API. 선택 기능이며 기본은 호출하지 않는다.
// 인증키는 빌드 시 주입된 내장 키 또는 화면에서 직접 입력한 키(메모리)만 쓴다.
// 네트워크 호출은 이 파일과 landprice.js 에만 둔다(check:offline).
import { extractDongName, lookupBjd, parcelToApi } from './bjd.js';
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

function queryOf(request, overrides = {}) {
  return {
    sigunguCd: request.sigunguCd,
    bjdongCd: request.bjdongCd,
    platGbCd: request.platGbCd,
    bun: request.bun,
    ji: overrides.ji == null ? request.ji : overrides.ji,
    address: request.address,
  };
}

function isEmptyResult(parsed) {
  return Boolean(parsed && parsed.ok && Array.isArray(parsed.items) && parsed.items.length === 0);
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
  const itemBlocks = [...payload.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((match) => match[1]);
  let items = itemBlocks.map((block) => ({
    dongNm: tagText(block, 'dongNm'),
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
        mainAtchGbCdNm: tagText(payload, 'mainAtchGbCdNm'),
        mainPurpsCdNm: tagText(payload, 'mainPurpsCdNm'),
        totArea: tagText(payload, 'totArea'),
        useAprDay: tagText(payload, 'useAprDay'),
        platPlc: tagText(payload, 'platPlc'),
      },
    ];
  }
  return { resultCode, resultMsg, items };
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
    ['numOfRows', String(params.numOfRows || 10), true],
    ['pageNo', String(params.pageNo || 1), true],
  ];
  const query = entries
    .map(([key, value, encode]) => `${key}=${encode ? encodeURIComponent(value) : value}`)
    .join('&');
  const base = safe(params.baseUrl || BLDREG_BASE_URL).replace(/\/$/, '');
  const operation = safe(params.operation || BLDREG_OPERATION);
  return `${base}/${operation}?${query}`;
}

function normalizeDong(value) {
  return safe(value).replace(/\s+/g, '').replace(/^제/, '');
}

function areaOf(item) {
  const value = Number(safe(item && item.totArea).replace(/,/g, ''));
  return Number.isFinite(value) ? value : 0;
}

/**
 * 한 지번에 대장이 여러 건이면 주건축물 중 연면적 최대를 쓴다.
 * 주부속 구분이 없는 예전 응답은 동명 일치 1건으로 폴백한다.
 */
function selectBuildingItem(items, dongNm) {
  if (items.length === 1) return { item: items[0], remark: null };
  const hasMainField = items.some((item) => safe(item.mainAtchGbCdNm).trim());
  const mains = items.filter((item) => safe(item.mainAtchGbCdNm).replace(/\s+/g, '').includes('주건축물'));
  // 주부속 구분이 아예 없는 예전 응답은 연면적 최대로 고른다.
  const candidates = mains.length ? mains : hasMainField ? [] : items;
  if (candidates.length) {
    const selected = candidates.reduce((best, item) => (areaOf(item) > areaOf(best) ? item : best), candidates[0]);
    return { item: selected, remark: `대장 ${items.length}건 중 주건축물` };
  }
  const dong = normalizeDong(dongNm);
  const matches = dong ? items.filter((item) => normalizeDong(item.dongNm) === dong) : [];
  return matches.length === 1 ? { item: matches[0], remark: null } : { item: null, remark: null };
}

/**
 * 건축물대장 응답(JSON 객체·문자열·XML) → 건축년도 후보.
 * @param {object|string} payload
 * @param {{dongNm?:string}} [options]
 * @returns {{ok:boolean, resultCode:string, resultMsg:string, items:object[],
 *   item:object|null, year:string|null, note:string|null, authError:boolean, error:string|null}}
 */
export function parseBrTitle(payload, options = {}) {
  try {
    let resultCode = '00';
    let resultMsg = '';
    let items = [];
    let parsed = payload;

    if (typeof payload === 'string') {
      if (payload.trim().startsWith('<')) {
        const xml = parseXml(payload);
        resultCode = xml.resultCode || '00';
        resultMsg = xml.resultMsg || '';
        items = xml.items;
      } else {
        parsed = JSON.parse(payload);
      }
    }

    if (Array.isArray(parsed)) {
      items = asArray(parsed);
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
        const rawItems =
          body.items && typeof body.items === 'object' && 'item' in body.items ? body.items.item : body.items;
        if (rawItems !== undefined) items = asArray(rawItems);
      }
    }

    // 일부 API 는 성공 코드를 '0' 으로 준다. '03'(NODATA)은 결과 없음으로 본다.
    if (resultCode !== '00' && resultCode !== '0' && resultCode !== '03') {
      const kind = errorKindOf(resultCode, resultMsg);
      return {
        ok: false,
        resultCode,
        resultMsg,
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

    const selection = selectBuildingItem(items, options.dongNm);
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
  const url = buildBrTitleUrl(params);
  const requestOnce = async () => {
    try {
      const response = await fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json' } });
      // HTTP 403 이어도 본문에 SERVICE_KEY/TRAFFIC 오류 코드가 들어 있다. 먼저 읽어서 분류한다.
      const text =
        response && typeof response.text === 'function'
          ? await response.text()
          : response && typeof response.json === 'function'
            ? JSON.stringify(await response.json())
            : String(response);
      const parsed = parseBrTitle(text, { dongNm: params.dongNm });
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
  const withPerSecondRetry = async () => {
    let parsed = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      parsed = await requestOnce();
      if (!parsed || parsed.errorKind !== 'per_second' || attempt === 2) return parsed;
      await sleep(options.retryDelayMs == null ? 1000 : options.retryDelayMs);
    }
    return parsed;
  };

  let parsed = await withPerSecondRetry();
  // 네트워크·CORS·HTTP 실패는 2초 뒤 1번만 더 시도한다.
  if (parsed && (parsed.errorKind === 'network' || parsed.errorKind === 'http')) {
    await sleep(options.networkRetryDelayMs == null ? 2000 : options.networkRetryDelayMs);
    parsed = await withPerSecondRetry();
  }
  return parsed;
}

/**
 * 건물·집합건물 문서들의 건축년도를 조회한다. 코드 매칭 실패는 W23, API 실패는 비고만 남긴다.
 * 동시 호출은 최대 3건. 인증키 오류와 22(일일 한도)면 남은 호출을 건너뛴다.
 * 23(초당 한도)은 해당 건만 1초 간격으로 3회 시도하고, 실패해도 다음 건은 계속한다.
 * @param {object[]} docs analyzeDoc 결과
 * @param {{mode?:string, manualKey?:string, serviceKey?:string, enabled?:boolean,
 *   fetchImpl?:Function, sleepImpl?:Function, retryDelayMs?:number,
 *   networkRetryDelayMs?:number, concurrency?:number}} [options]
 * @returns {Promise<{results:Map<string,object>, keyError:object|null, requests:number,
 *   called:number, mode:string}>}
 */
export async function resolveBuildingYears(docs, options = {}) {
  const selection = selectKey(options, BUILTIN_KEY);
  const results = new Map();
  if (selection.mode === 'off') {
    return { results, keyError: null, requests: 0, called: 0, mode: 'off' };
  }
  const requests = [];
  for (const doc of Array.isArray(docs) ? docs : []) {
    if (!doc || (doc.type !== '건물' && doc.type !== '집합건물')) continue;
    const property =
      (doc.properties || []).find((item) => item.kind === 'building' || item.kind === 'unit') ||
      (doc.properties || [])[0];
    const address = property && property.address;
    if (!address) {
      results.set(doc.file, {
        year: null,
        warning: 'W23',
        category: 'address',
        note: NOTE,
        reason: 'no_address',
      });
      continue;
    }
    const match = lookupBjd(address);
    if (!match.ok) {
      results.set(doc.file, {
        year: null,
        warning: 'W23',
        category: 'address',
        note: NOTE,
        reason: match.reason,
      });
      continue;
    }
    const parcel = parcelToApi(address);
    requests.push({
      file: doc.file,
      type: doc.type,
      address,
      code: match.code,
      sigunguCd: match.sigunguCd || match.code.slice(0, 5),
      bjdongCd: match.bjdongCd || match.code.slice(5, 10),
      dongNm: extractDongName(address),
      platGbCd: parcel.platGbCd || '0',
      bun: pad4(parcel.bun || '0'),
      ji: pad4(parcel.ji || '0'),
    });
  }

  if (!requests.length) {
    return { results, keyError: null, requests: 0, called: 0, mode: selection.mode };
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
      results.set(request.file, {
        year: null,
        note: NOTE,
        category,
        errorKind: 'auth',
        error: AUTH_ERROR_MESSAGE,
      });
    }
    return { results, keyError, requests: requests.length, called: 0, mode: selection.mode };
  }

  const fetchOptions = {
    fetchImpl: options.fetchImpl,
    sleepImpl: options.sleepImpl,
    retryDelayMs: options.retryDelayMs,
    networkRetryDelayMs: options.networkRetryDelayMs,
  };
  const requestTitle = (request, overrides = {}) =>
    fetchBrTitle({ ...request, ...overrides, serviceKey: selection.key }, fetchOptions);

  // 결과 없음이면 ① 부번 0000 재조회, ② 집합건물이면 총괄표제부를 한 번 더 본다.
  const resolveRequest = async (request) => {
    const originalQuery = queryOf(request);
    let parsed = await requestTitle(request);
    let query = originalQuery;
    let fallback = null;
    if (parsed && parsed.year) {
      return { ...parsed, query, remark: parsed.remark || null, fallback };
    }
    if (!isEmptyResult(parsed)) {
      return { ...parsed, query, remark: parsed.remark || null, fallback };
    }

    if (request.ji !== '0000') {
      fallback = 'ji0000';
      const retried = await requestTitle(request, { ji: '0000' });
      query = queryOf(request, { ji: '0000' });
      if (retried && retried.year) {
        return {
          ...retried,
          query,
          remark: combineRemark('대장 지번 상이(부번 무시)', retried.remark),
          fallback,
        };
      }
      if (!isEmptyResult(retried)) {
        return { ...retried, query, remark: retried.remark || null, fallback };
      }
      parsed = retried || parsed;
      query = originalQuery;
    }

    if (request.type === '집합건물') {
      fallback = 'recap';
      const recap = await requestTitle(request, { operation: BLDREG_RECAP_OPERATION });
      query = queryOf(request);
      if (recap && recap.year) {
        return {
          ...recap,
          query,
          remark: combineRemark('총괄표제부 기준', recap.remark),
          fallback,
        };
      }
      if (!isEmptyResult(recap)) {
        return { ...recap, query, remark: recap.remark || null, fallback };
      }
      parsed = recap || parsed;
      query = originalQuery;
    }

    return { ...parsed, query: originalQuery, remark: parsed.remark || null, fallback };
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
      results.set(request.file, {
        year: parsed.year,
        yearMonth: parsed.yearMonth || parsed.year,
        note: null,
        warning: null,
        category: null,
        remark: parsed.remark || null,
        query: parsed.query || queryOf(request),
        fallback: parsed.fallback || null,
      });
      return;
    }
    const category =
      parsed.warning === 'W23'
        ? 'address'
        : !fetched[index] && keyError
          ? keyError.category || 'network'
          : categoryOf(parsed);
    results.set(request.file, {
      year: null,
      yearMonth: null,
      note: NOTE,
      warning: parsed.warning || null,
      category,
      error: parsed.error || (keyError && keyError.error) || null,
      errorKind: parsed.errorKind || (keyError && keyError.errorKind) || null,
      reason: parsed.reason || null,
      remark: parsed.remark || null,
      query: parsed.query || queryOf(request),
      fallback: parsed.fallback || null,
      skipped: Boolean(parsed.skipped) || (!fetched[index] && Boolean(keyError)),
    });
  });

  return {
    results,
    keyError,
    requests: requests.length,
    called: fetched.filter((item) => item && !item.skipped).length,
    mode: selection.mode,
  };
}
