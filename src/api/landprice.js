// 토지 개별공시지가(vworld 국가중점데이터) 조회. 선택 기능이며 기본은 호출하지 않는다.
// 인증키는 빌드 시 주입된 내장 키 또는 화면에서 직접 입력한 키(메모리)만 쓴다.
import { pnuFromAddress } from './bjd.js';
import { mapLimit } from './concurrency.js';
import { encodeKeyParam, isAuthFailure, isQuotaFailure, selectKey } from './key.js';

export const VWORLD_LAND_PRICE_URL = 'https://api.vworld.kr/ned/data/getIndvdLandPriceAttr';
export const LAND_PRICE_NOTE = '공시지가 확인 필요';
export const LAND_PRICE_ERROR_MESSAGE = '공시지가 조회 실패(vworld 키/네트워크)';

// npm run build 때 .env.local 의 LANDPRICE_KEY 를 esbuild define 으로 주입한다.
// 번들하지 않는 테스트(node --test)에서는 식별자가 없으므로 빈 값이 된다.
const BUILTIN_KEY = typeof __LANDPRICE_KEY__ === 'string' ? __LANDPRICE_KEY__ : '';
export const hasBuiltinKey = Boolean(BUILTIN_KEY);

const safe = (value) => String(value == null ? '' : value);

function tagText(xml, tag) {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
  return match ? match[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
}

/** vworld 개별공시지가속성조회 URL. 키는 % 포함 여부에 따라 한 번만 인코딩한다. */
export function buildLandPriceUrl(params = {}) {
  const entries = [
    ['key', encodeKeyParam(params.key)],
    ['domain', encodeURIComponent(safe(params.domain || 'localhost'))],
    ['pnu', encodeURIComponent(safe(params.pnu))],
    ['format', encodeURIComponent(safe(params.format || 'json'))],
    ['numOfRows', String(params.numOfRows || 10)],
    ['pageNo', String(params.pageNo || 1)],
  ];
  if (params.stdrYear) entries.push(['stdrYear', String(params.stdrYear)]);
  if (params.callback) entries.push(['callback', encodeURIComponent(safe(params.callback))]);
  const query = entries.map(([key, value]) => `${key}=${value}`).join('&');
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
  return isAuthFailure(resultCode, resultMsg);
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
        if (authFailure(resultCode, resultMsg) || isQuotaFailure(resultCode, resultMsg)) {
          return {
            ok: false,
            price: null,
            year: null,
            resultCode,
            resultMsg,
            authError: authFailure(resultCode, resultMsg),
            errorKind: authFailure(resultCode, resultMsg) ? 'auth' : 'quota',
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
    if (authFailure(resultCode, resultMsg) || isQuotaFailure(resultCode, resultMsg)) {
      const auth = authFailure(resultCode, resultMsg);
      return {
        ok: false,
        price: null,
        year: null,
        resultCode,
        resultMsg,
        authError: auth,
        errorKind: auth ? 'auth' : 'quota',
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
      errorKind: 'parse',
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
 * @param {{mode?:string, manualKey?:string, key?:string, enabled?:boolean, domain?:string,
 *   runDate?:string, years?:number[], jsonpImpl?:Function, fetchImpl?:Function,
 *   document?:Document, concurrency?:number, timeoutMs?:number}} [options]
 */
export async function resolveLandPrices(docs, options = {}) {
  const selection = selectKey(options, BUILTIN_KEY);
  const results = new Map();
  if (selection.mode === 'off') {
    return {
      results,
      keyError: null,
      considered: 0,
      requests: 0,
      called: 0,
      matched: 0,
      failed: 0,
      year: null,
      mode: 'off',
    };
  }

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
    return {
      results,
      keyError: null,
      considered,
      requests: 0,
      called: 0,
      matched: 0,
      failed: considered,
      year: null,
      mode: selection.mode,
    };
  }

  if (selection.error) {
    const keyError = {
      error: LAND_PRICE_ERROR_MESSAGE,
      note: LAND_PRICE_NOTE,
      authError: true,
      reason: selection.error,
    };
    for (const request of requests) {
      results.set(request.file, { price: null, note: LAND_PRICE_NOTE, error: LAND_PRICE_ERROR_MESSAGE });
    }
    return {
      results,
      keyError,
      considered,
      requests: requests.length,
      called: 0,
      matched: 0,
      failed: considered,
      year: null,
      mode: selection.mode,
    };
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
            key: selection.key,
            domain: options.domain,
            pnu: request.pnu,
            stdrYear: year,
          }),
        );
      } catch {
        return { price: null, note: LAND_PRICE_NOTE, errorKind: 'network', error: LAND_PRICE_ERROR_MESSAGE };
      }
      const parsed = parseLandPrice(payload, { year });
      if (parsed.authError || parsed.errorKind === 'quota' || parsed.errorKind === 'parse') return parsed;
      if (parsed.price != null) {
        const result = { ...parsed, pnu: request.pnu, price: parsed.price, year: parsed.year || year };
        cache.set(request.pnu, result);
        return result;
      }
    }
    return {
      price: null,
      note: LAND_PRICE_NOTE,
      year: null,
      errorKind: null,
      error: null,
    };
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
            errorKind: parsed.errorKind || null,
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
    mode: selection.mode,
  };
}
