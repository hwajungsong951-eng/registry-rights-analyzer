// P8: 건축HUB 건축물대장 표제부 API. 기본 비활성. 인증키는 메모리에서만 쓰고 저장하지 않는다.
// 이 파일이 제품의 유일한 네트워크 모듈이다(check:offline).
import { extractDongName, lookupBjd, parcelToApi, pnuFromAddress } from './bjd.js';

export const BLDREG_BASE_URL = 'https://apis.data.go.kr/1613000/BldRgstHubService';
export const BLDREG_OPERATION = 'getBrTitleInfo';
export const AUTH_ERROR_MESSAGE = '건축물대장 조회 실패(네트워크/키)';
export const BUILDING_YEAR_NOTE = '건축년도 확인 필요';

// 토지 공시지가(vworld 국가중점데이터). 브라우저 CORS가 없어 JSONP로 호출한다.
export const VWORLD_LAND_PRICE_URL = 'https://api.vworld.kr/ned/data/getIndvdLandPriceAttr';
export const LAND_PRICE_NOTE = '공시지가 확인 필요';
export const LAND_PRICE_ERROR_MESSAGE = '공시지가 조회 실패(vworld 키/네트워크)';

const NOTE = BUILDING_YEAR_NOTE;

const pad4 = (value) => String(value || '0').replace(/\D/g, '').padStart(4, '0').slice(-4);
const safe = (value) => String(value == null ? '' : value);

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
  const resultCode = tagText(payload, 'resultCode');
  const resultMsg = tagText(payload, 'resultMsg');
  const itemBlocks = [...payload.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((match) => match[1]);
  let items = itemBlocks.map((block) => ({
    dongNm: tagText(block, 'dongNm'),
    useAprDay: tagText(block, 'useAprDay'),
    platPlc: tagText(block, 'platPlc'),
  }));
  if (items.length === 0 && tagText(payload, 'useAprDay')) {
    items = [
      {
        dongNm: tagText(payload, 'dongNm'),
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
  // P8 보완: `%`가 있으면 이미 인코딩된 키로 보고 그대로 쓴다. 없으면 한 번만 인코딩한다.
  const encodeServiceKey = params.encodeServiceKey === false ? false : !rawServiceKey.includes('%');
  const entries = [
    ['serviceKey', rawServiceKey, encodeServiceKey],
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
      const response = parsed.response || parsed;
      const header = response.header || {};
      const body = response.body || {};
      resultCode = safe(header.resultCode == null ? '00' : header.resultCode);
      resultMsg = safe(header.resultMsg);
      const rawItems = body.items && typeof body.items === 'object' && 'item' in body.items ? body.items.item : body.items;
      if (rawItems !== undefined) items = asArray(rawItems);
    }

    if (resultCode !== '00') {
      return {
        ok: false,
        resultCode,
        resultMsg,
        items: [],
        item: null,
        year: null,
        yearMonth: null,
        note: NOTE,
        authError: true,
        error: AUTH_ERROR_MESSAGE,
      };
    }

    let selected = null;
    if (items.length === 1) {
      selected = items[0];
    } else if (items.length > 1) {
      const dong = normalizeDong(options.dongNm);
      const matches = dong ? items.filter((item) => normalizeDong(item.dongNm) === dong) : [];
      if (matches.length === 1) selected = matches[0];
    }

    const year = selected ? extractUseYear(selected.useAprDay) : '';
    const yearMonth = selected ? extractUseYearMonth(selected.useAprDay) : '';
    return {
      ok: true,
      resultCode,
      resultMsg,
      items,
      item: selected,
      year: year || null,
      yearMonth: yearMonth || null,
      note: year ? null : NOTE,
      authError: false,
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
      authError: false,
      error: '건축물대장 응답을 해석하지 못했습니다.',
    };
  }
}

/**
 * fetch 한 곳. 오류 메시지에 URL·키를 넣지 않는다.
 * @param {object} params buildBrTitleUrl 파라미터
 * @param {{fetchImpl?:Function}} [options]
 */
export async function fetchBrTitle(params, options = {}) {
  const fetchImpl = options.fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  if (!fetchImpl) {
    return {
      ok: false,
      resultCode: '',
      resultMsg: '',
      items: [],
      item: null,
      year: null,
      note: NOTE,
      authError: true,
      error: AUTH_ERROR_MESSAGE,
    };
  }
  const url = buildBrTitleUrl(params);
  try {
    const response = await fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json' } });
    if (response && response.ok === false) {
      return {
        ok: false,
        resultCode: '',
        resultMsg: '',
        items: [],
        item: null,
        year: null,
        note: NOTE,
        authError: true,
        error: AUTH_ERROR_MESSAGE,
      };
    }
    const text =
      response && typeof response.text === 'function'
        ? await response.text()
        : response && typeof response.json === 'function'
          ? JSON.stringify(await response.json())
          : String(response);
    return parseBrTitle(text, { dongNm: params.dongNm });
  } catch (error) {
    return {
      ok: false,
      resultCode: '',
      resultMsg: '',
      items: [],
      item: null,
      year: null,
      note: NOTE,
      authError: true,
      error: AUTH_ERROR_MESSAGE,
    };
  }
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let index = 0;
  let keyError = null;
  const run = async () => {
    while (index < items.length) {
      if (keyError) return;
      const current = index;
      index += 1;
      const parsed = await worker(items[current]);
      results[current] = parsed;
      if (parsed && parsed.authError) {
        keyError = parsed;
        return;
      }
    }
  };
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, run);
  await Promise.all(workers);
  items.forEach((item, i) => {
    if (!results[i]) results[i] = { ok: false, year: null, note: NOTE, skipped: true, item: null };
  });
  return { results, keyError };
}

/**
 * 건물·집합건물 문서들의 건축년도를 조회한다. 코드 매칭 실패는 W23, API 실패는 비고만 남긴다.
 * 동시 호출은 최대 3건, 인증키 오류가 나면 남은 호출은 건너뛴다.
 * @param {object[]} docs analyzeDoc 결과
 * @param {{serviceKey?:string, fetchImpl?:Function, concurrency?:number}} [options]
 * @returns {Promise<{results:Map<string,object>, keyError:object|null, requests:number, called:number}>}
 */
export async function resolveBuildingYears(docs, options = {}) {
  const results = new Map();
  const requests = [];
  for (const doc of Array.isArray(docs) ? docs : []) {
    if (!doc || (doc.type !== '건물' && doc.type !== '집합건물')) continue;
    const property =
      (doc.properties || []).find((item) => item.kind === 'building' || item.kind === 'unit') ||
      (doc.properties || [])[0];
    const address = property && property.address;
    if (!address) {
      results.set(doc.file, { year: null, warning: 'W23', note: NOTE, reason: 'no_address' });
      continue;
    }
    const match = lookupBjd(address);
    if (!match.ok) {
      results.set(doc.file, { year: null, warning: 'W23', note: NOTE, reason: match.reason });
      continue;
    }
    requests.push({
      file: doc.file,
      address,
      code: match.code,
      dongNm: extractDongName(address),
      ...parcelToApi(address),
    });
  }

  if (!requests.length) {
    return { results, keyError: null, requests: 0, called: 0 };
  }

  if (!options.serviceKey) {
    const keyError = { ok: false, authError: true, error: AUTH_ERROR_MESSAGE, note: NOTE, year: null };
    for (const request of requests) results.set(request.file, { year: null, note: NOTE, error: AUTH_ERROR_MESSAGE });
    return { results, keyError, requests: requests.length, called: 0 };
  }

  const { results: fetched, keyError } = await mapLimit(
    requests,
    Math.max(1, Math.min(3, options.concurrency || 3)),
    (request) => fetchBrTitle({ ...request, serviceKey: options.serviceKey }, { fetchImpl: options.fetchImpl }),
  );

  requests.forEach((request, index) => {
    const parsed = fetched[index] || {};
    results.set(
      request.file,
      parsed.year
        ? { year: parsed.year, yearMonth: parsed.yearMonth || parsed.year, note: null, warning: null }
        : {
            year: null,
            yearMonth: null,
            note: NOTE,
            warning: null,
            error: parsed.error || null,
            skipped: Boolean(parsed.skipped),
          },
    );
  });

  return {
    results,
    keyError,
    requests: requests.length,
    called: fetched.filter((item) => item && !item.skipped).length,
  };
}

/** vworld 개별공시지가속성조회 URL. JSONP면 callback을 붙인다. */
export function buildLandPriceUrl(params = {}) {
  const entries = [
    ['key', safe(params.key)],
    ['domain', safe(params.domain || 'localhost')],
    ['pnu', safe(params.pnu)],
    ['format', safe(params.format || 'json')],
    ['numOfRows', String(params.numOfRows || 10)],
    ['pageNo', String(params.pageNo || 1)],
  ];
  if (params.stdrYear) entries.push(['stdrYear', String(params.stdrYear)]);
  if (params.callback) entries.push(['callback', safe(params.callback)]);
  const query = entries.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
  return `${safe(params.baseUrl || VWORLD_LAND_PRICE_URL).replace(/\/$/, '')}?${query}`;
}

function landPriceFromItems(items, requestedYear) {
  const candidates = (Array.isArray(items) ? items : [])
    .map((item) => {
      const raw = item && (item.pblntfPclnd == null ? item.price : item.pblntfPclnd);
      const price = Number(String(raw == null ? '' : raw).replace(/,/g, ''));
      const year = Number(item && (item.stdrYear == null ? item.stdYear : item.stdrYear));
      return { price, year: Number.isFinite(year) && year > 0 ? year : null };
    })
    .filter((item) => Number.isFinite(item.price) && item.price > 0);
  if (!candidates.length) return { price: null, year: null };
  const matching = requestedYear
    ? candidates.filter((item) => item.year === Number(requestedYear))
    : [];
  const selected = matching.length
    ? matching[matching.length - 1]
    : candidates.reduce((best, item) => (!best || (item.year || 0) > (best.year || 0) ? item : best), null);
  return { price: selected ? selected.price : null, year: selected ? selected.year : null };
}

function authFailure(resultCode, resultMsg) {
  const text = `${resultCode || ''} ${resultMsg || ''}`.toUpperCase();
  return /INVALID_KEY|INCORRECT_KEY|UNAVAILABLE_KEY|SERVICE_KEY|ACCESS_DENIED|PERMISSION_DENIED|DEADLINE_HAS_EXPIRED|등록되지\s*않은|인증키.{0,6}(유효|올바르|만료)|사용기간.{0,4}만료/.test(
    text,
  );
}

/**
 * vworld/개별공시지가 응답(JSON 객체·문자열·XML) → { price, year }.
 * @returns {{ok:boolean, price:number|null, year:number|null, resultCode:string,
 *   resultMsg:string, authError:boolean, error:string|null, note:string|null}}
 */
export function parseLandPrice(payload, options = {}) {
  try {
    let data = payload;
    if (typeof payload === 'string') {
      const text = payload.trim();
      if (text.startsWith('<')) {
        const resultCode = tagText(text, 'resultCode') || '0';
        const resultMsg = tagText(text, 'resultMsg');
        const blocks = [...text.matchAll(/<field>([\s\S]*?)<\/field>/gi)].map((match) => match[1]);
        const items = blocks.length
          ? blocks.map((block) => ({
              pblntfPclnd: tagText(block, 'pblntfPclnd'),
              stdrYear: tagText(block, 'stdrYear') || tagText(block, 'stdYear'),
            }))
          : tagText(text, 'pblntfPclnd')
            ? [
                {
                  pblntfPclnd: tagText(text, 'pblntfPclnd'),
                  stdrYear: tagText(text, 'stdrYear') || tagText(text, 'stdYear'),
                },
              ]
            : [];
        if (authFailure(resultCode, resultMsg)) {
          return {
            ok: false,
            price: null,
            year: null,
            resultCode,
            resultMsg,
            authError: true,
            error: LAND_PRICE_ERROR_MESSAGE,
            note: LAND_PRICE_NOTE,
          };
        }
        const selected = landPriceFromItems(items, options.year);
        return {
          ok: true,
          ...selected,
          resultCode,
          resultMsg,
          authError: false,
          error: null,
          note: selected.price == null ? LAND_PRICE_NOTE : null,
        };
      }
      data = JSON.parse(text);
    }

    const vworld = data && data.indvdLandPrices;
    const response = data && data.response;
    // vworld 는 키 오류를 {error:{code,text}} 형태로도 돌려준다.
    const errorBlock = data && data.error && typeof data.error === 'object' ? data.error : null;
    const root = vworld || (response && (response.fields || response.body || response)) || data || {};
    const resultCode = safe(
      errorBlock && errorBlock.code != null
        ? errorBlock.code
        : root.resultCode == null
          ? response && response.header
            ? response.header.resultCode
            : '0'
          : root.resultCode,
    );
    const resultMsg = safe(
      errorBlock && errorBlock.text != null
        ? errorBlock.text
        : root.resultMsg == null
          ? response && response.header
            ? response.header.resultMsg
            : ''
          : root.resultMsg,
    );
    if (authFailure(resultCode, resultMsg)) {
      return {
        ok: false,
        price: null,
        year: null,
        resultCode,
        resultMsg,
        authError: true,
        error: LAND_PRICE_ERROR_MESSAGE,
        note: LAND_PRICE_NOTE,
      };
    }
    const raw =
      root.field ??
      (root.fields && root.fields.field) ??
      (root.items && root.items.item) ??
      (root.body && root.body.items && root.body.items.item);
    const items = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
    const selected = landPriceFromItems(items, options.year);
    return {
      ok: true,
      ...selected,
      resultCode,
      resultMsg,
      authError: false,
      error: null,
      note: selected.price == null ? LAND_PRICE_NOTE : null,
    };
  } catch (error) {
    return {
      ok: false,
      price: null,
      year: null,
      resultCode: '',
      resultMsg: '',
      authError: false,
      error: LAND_PRICE_ERROR_MESSAGE,
      note: LAND_PRICE_NOTE,
    };
  }
}

function jsonpCleanup(doc, script, name, timer) {
  if (timer) clearTimeout(timer);
  try {
    delete globalThis[name];
  } catch {
    globalThis[name] = undefined;
  }
  if (script && typeof script.remove === 'function') script.remove();
  else if (script && script.parentNode) script.parentNode.removeChild(script);
  void doc;
}

/**
 * JSONP 요청. vworld는 CORS 헤더가 없어 script 태그로 호출한다(옵션 켤 때만).
 * @param {string} url
 * @param {{document?:Document, timeoutMs?:number}} [options]
 */
export function jsonpRequest(url, options = {}) {
  const doc = options.document || (typeof document !== 'undefined' ? document : null);
  if (!doc || !doc.createElement) return Promise.reject(new Error('JSONP unavailable'));
  const name = `__vworld_cb_${Date.now()}_${Math.floor(Math.random() * 1000000)}`;
  const script = doc.createElement('script');
  return new Promise((resolve, reject) => {
    let timer = null;
    globalThis[name] = (data) => {
      jsonpCleanup(doc, script, name, timer);
      resolve(data);
    };
    script.onerror = () => {
      jsonpCleanup(doc, script, name, timer);
      reject(new Error('JSONP script error'));
    };
    timer = setTimeout(() => {
      jsonpCleanup(doc, script, name, timer);
      reject(new Error('JSONP timeout'));
    }, options.timeoutMs || 10000);
    script.src = `${url}${url.includes('?') ? '&' : '?'}callback=${encodeURIComponent(name)}`;
    doc.body.appendChild(script);
  });
}

/**
 * 같은 URL 을 fetch 로 조회한다. vworld 가 등록 도메인에 CORS 를 허용하는
 * 배포 형태(http/localhost)에서는 JSONP 보다 이 경로가 먼저 성공할 수 있다.
 * @param {string} url
 * @param {{fetchImpl?:Function, timeoutMs?:number}} [options]
 */
export async function fetchLandPrice(url, options = {}) {
  const impl =
    typeof options.fetchImpl === 'function'
      ? options.fetchImpl
      : typeof fetch === 'function'
        ? fetch
        : null;
  if (!impl) throw new Error('fetch unavailable');
  const response = await impl(url, {
    method: 'GET',
    credentials: 'omit',
    headers: { Accept: 'application/json' },
  });
  if (!response || response.ok === false) {
    throw new Error(`HTTP ${response && response.status ? response.status : 'error'}`);
  }
  return typeof response.text === 'function' ? response.text() : response.json();
}

function defaultLandPriceYears(runDate) {
  const year = Number(String(runDate || '').slice(0, 4)) || new Date().getFullYear();
  return [year, year - 1, year - 2, year - 3, year - 4];
}

/**
 * 토지 문서들의 공시지가(원/㎡)를 최신 연도부터 조회한다.
 * 건물·집합건물은 대상이 아니다. 키 오류가 나면 남은 호출은 건너뛴다.
 * @param {object[]} docs analyzeDoc 결과
 * @param {{key?:string, domain?:string, runDate?:string, years?:number[], jsonpImpl?:Function,
 *   document?:Document, concurrency?:number, timeoutMs?:number}} [options]
 */
export async function resolveLandPrices(docs, options = {}) {
  const results = new Map();
  const requests = [];
  let considered = 0;
  for (const doc of Array.isArray(docs) ? docs : []) {
    if (!doc || doc.type !== '토지') continue;
    considered += 1;
    const property =
      (doc.properties || []).find((item) => item.kind === 'land') || (doc.properties || [])[0];
    const address = property && property.address;
    if (!address) {
      results.set(doc.file, { price: null, note: LAND_PRICE_NOTE, reason: 'no_address' });
      continue;
    }
    const pnu = pnuFromAddress(address);
    if (!pnu.ok) {
      results.set(doc.file, { price: null, note: LAND_PRICE_NOTE, reason: pnu.reason });
      continue;
    }
    requests.push({ file: doc.file, address, pnu: pnu.pnu });
  }

  if (!requests.length) {
    return { results, keyError: null, considered, requests: 0, called: 0, matched: 0, failed: considered, year: null };
  }

  if (!options.key) {
    const keyError = { error: LAND_PRICE_ERROR_MESSAGE, note: LAND_PRICE_NOTE, authError: true };
    for (const request of requests) {
      results.set(request.file, { price: null, note: LAND_PRICE_NOTE, error: LAND_PRICE_ERROR_MESSAGE });
    }
    return { results, keyError, considered, requests: requests.length, called: 0, matched: 0, failed: considered, year: null };
  }

  const years = Array.isArray(options.years) && options.years.length
    ? options.years.map(Number)
    : defaultLandPriceYears(options.runDate);
  const cache = new Map();
  const inflight = new Map();
  let called = 0;
  const jsonp =
    options.jsonpImpl ||
    ((url) => jsonpRequest(url, { document: options.document, timeoutMs: options.timeoutMs }));
  // JSONP 가 막히면(응답이 콜백으로 감싸지지 않거나 스크립트 차단) fetch 로 한 번 더 시도한다.
  const fetchFallback =
    options.jsonpImpl && !options.fetchImpl
      ? null
      : (url) => fetchLandPrice(url, { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs });

  const requestOnce = async (url) => {
    try {
      return await jsonp(url);
    } catch (error) {
      if (!fetchFallback) throw error;
      return fetchFallback(url);
    }
  };

  const resolveOne = async (request) => {
    for (const year of years) {
      called += 1;
      let payload;
      try {
        payload = await requestOnce(
          buildLandPriceUrl({
            key: options.key,
            domain: options.domain,
            pnu: request.pnu,
            stdrYear: year,
          }),
        );
      } catch {
        return { price: null, note: LAND_PRICE_NOTE, error: LAND_PRICE_ERROR_MESSAGE };
      }
      const parsed = parseLandPrice(payload, { year });
      if (parsed.authError) return parsed;
      if (parsed.price != null) {
        const result = { ...parsed, pnu: request.pnu, price: parsed.price, year: parsed.year || year };
        cache.set(request.pnu, result);
        return result;
      }
    }
    return { price: null, note: LAND_PRICE_NOTE, year: null };
  };

  const { results: fetched, keyError } = await mapLimit(
    requests,
    Math.max(1, Math.min(3, options.concurrency || 3)),
    (request) => {
      if (cache.has(request.pnu)) return cache.get(request.pnu);
      if (inflight.has(request.pnu)) return inflight.get(request.pnu);
      const promise = resolveOne(request);
      inflight.set(request.pnu, promise);
      return promise;
    },
  );

  requests.forEach((request, index) => {
    const parsed = fetched[index] || {};
    results.set(
      request.file,
      parsed.price != null
        ? { price: parsed.price, year: parsed.year || null, note: null, warning: null }
        : {
            price: null,
            year: null,
            note: LAND_PRICE_NOTE,
            warning: null,
            error: parsed.error || null,
            skipped: Boolean(parsed.skipped),
          },
    );
  });

  const values = [...results.values()].filter((item) => item.price != null);
  const year = values.length ? Math.max(...values.map((item) => item.year || 0)) : null;
  return {
    results,
    keyError,
    considered,
    requests: requests.length,
    called,
    matched: values.length,
    failed: considered - values.length,
    year: year || null,
  };
}
