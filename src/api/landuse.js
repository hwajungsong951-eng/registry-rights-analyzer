// 토지 용도지역(vworld 국가중점데이터 getLandUseAttr) 조회.
// 공시지가와 같은 vworld 키·도메인을 쓰며, 키가 꺼져 있으면 호출하지 않는다.
// 국토계획법상 용도지역만 골라 `이름(포함/저촉)` 형태로 잇고, 그 외 지구·구역은 제외한다.
import { pnuFromAddress } from './bjd.js';
import { mapLimit } from './concurrency.js';
import { encodeKeyParam, isAuthFailure, selectKey } from './key.js';
import { fetchLandPrice, jsonpRequest } from './landprice.js';

export const VWORLD_LAND_USE_URL = 'https://api.vworld.kr/ned/data/getLandUseAttr';
export const LAND_USE_NOTE = '확인 필요';
export const LAND_USE_ERROR_MESSAGE = '용도지역 조회 실패(vworld 키/네트워크)';
export const LAND_USE_BASIS =
  '국토계획법상 용도지역만(도시지역 세분·보전/생산/계획관리·농림·자연환경보전) + 개발제한구역·농업진흥/보호구역, 그 외 용도지구·구역 제외';

// npm run build 때 .env.local 의 LANDPRICE_KEY(또는 LANDUSE_KEY)를 주입한다.
// 테스트(node --test)에서는 식별자가 없으므로 빈 값이 된다.
const BUILTIN_KEY = typeof __LANDUSE_KEY__ === 'string' ? __LANDUSE_KEY__ : '';
export const hasBuiltinKey = Boolean(BUILTIN_KEY);

const safe = (value) => String(value == null ? '' : value);
const compact = (value) => safe(value).replace(/\s+/g, '');

const URBAN_DETAIL = /(?:주거|상업|공업|녹지)지역$/;
const LAND_USE_EXACT = new Set([
  '보전관리지역',
  '생산관리지역',
  '계획관리지역',
  '농림지역',
  '자연환경보전지역',
  '개발제한구역',
  '농업진흥구역',
  '농업보호구역',
]);

/** 국토계획법상 용도지역(또는 요구사항이 포함하라고 한 구역)인지 이름으로 판별한다. */
export function isLandUseZoneName(name) {
  const text = compact(name);
  if (!text) return false;
  if (LAND_USE_EXACT.has(text)) return true;
  return URBAN_DETAIL.test(text);
}

function statusOf(item) {
  const named = safe(item && item.cnflcAtNm).trim();
  if (named) return named;
  const code = safe(item && item.cnflcAt).trim();
  if (code === '1') return '포함';
  if (code === '2') return '저촉';
  return '포함';
}

/**
 * API 항목에서 국토계획법상 용도지역만 고른다.
 * `도시지역` 총칭은 세분된 도시지역이 없을 때만 쓴다(중복 방지).
 * @param {{name?:string,prposAreaDstrcCodeNm?:string,cnflcAt?:string,cnflcAtNm?:string}[]} items
 */
export function selectLandUseZones(items) {
  const list = Array.isArray(items) ? items : [];
  const detailed = [];
  const generic = [];
  const excluded = [];
  const seen = new Set();
  for (const item of list) {
    const name = safe(item && (item.name || item.prposAreaDstrcCodeNm)).trim();
    if (!name) continue;
    if (isLandUseZoneName(name)) {
      const zone = { name, status: statusOf(item), code: safe(item && (item.prposAreaDstrcCode || item.code)) };
      const key = `${zone.name}\u0000${zone.status}`;
      if (!seen.has(key)) {
        seen.add(key);
        detailed.push(zone);
      }
    } else if (compact(name) === '도시지역') {
      generic.push({ name, status: statusOf(item), code: safe(item && (item.prposAreaDstrcCode || item.code)) });
    } else {
      excluded.push(name);
    }
  }
  const selected = detailed.length ? detailed : generic;
  const text = selected.map((zone) => `${zone.name}(${zone.status})`).join('·');
  return {
    ok: true,
    zones: selected,
    text,
    detailed: detailed.length,
    generic: generic.length,
    excluded,
  };
}

function tagText(xml, tag) {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
  return match ? match[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
}

/** vworld 용도지역속성조회 URL. 키는 % 포함 여부에 따라 한 번만 인코딩한다. */
export function buildLandUseUrl(params = {}) {
  const entries = [
    ['key', encodeKeyParam(params.key)],
    ['domain', encodeURIComponent(safe(params.domain || 'localhost'))],
    ['pnu', encodeURIComponent(safe(params.pnu))],
    ['format', encodeURIComponent(safe(params.format || 'json'))],
    ['numOfRows', String(params.numOfRows || 1000)],
    ['pageNo', String(params.pageNo || 1)],
  ];
  if (params.callback) entries.push(['callback', encodeURIComponent(safe(params.callback))]);
  const query = entries.map(([key, value]) => `${key}=${value}`).join('&');
  return `${safe(params.baseUrl || VWORLD_LAND_USE_URL).replace(/\/$/, '')}?${query}`;
}

/** vworld 오류를 인증/도메인/일일한도/네트워크/파라미터로 나눈다. */
export function classifyLandUseError(resultCode, resultMsg) {
  const code = safe(resultCode).trim();
  const text = `${code} ${safe(resultMsg)}`.toUpperCase().replace(/[^A-Z0-9가-힣]/g, '');
  if (
    code === '22' ||
    code === '23' ||
    /LIMITEDNUMBEROFSERVICEREQUESTS|LIMITNUMBEROFSERVICEREQUESTS|DAILYLIMIT|QUOTA|일일.{0,4}한도|요청.{0,4}한도/.test(
      text,
    )
  ) {
    return 'daily_limit';
  }
  if (/INVALIDDOMAIN|INCORRECTDOMAIN|등록되지않은도메인|도메인.{0,8}(오류|다름|일치)/.test(text)) {
    return 'domain';
  }
  if (isAuthFailure(resultCode, resultMsg) || /INCORRECTKEY|INVALIDKEY|SERVICEKEY/.test(text)) {
    return 'auth';
  }
  if (/PARAMREQUIRED|INVALIDTYPE|INVALIDRANGE|필수파라미터/.test(text)) return 'param';
  return null;
}

function errorMessage(kind) {
  if (kind === 'daily_limit') return '용도지역 조회 일일 한도 초과';
  if (kind === 'domain') return '용도지역 조회 도메인 오류';
  if (kind === 'auth') return '용도지역 조회 인증키 오류';
  if (kind === 'network') return '용도지역 조회 네트워크/CORS 오류';
  if (kind === 'param') return '용도지역 조회 요청 파라미터 오류';
  return LAND_USE_ERROR_MESSAGE;
}

/**
 * vworld/용도지역 응답(JSON 객체·문자열·XML) → 용도지역 목록.
 * @returns {{ok:boolean, text:string, zones:object[], excluded:string[], resultCode:string,
 *   resultMsg:string, authError:boolean, errorKind:string|null, error:string|null, note:string|null}}
 */
export function parseLandUse(payload) {
  try {
    let data = payload;
    if (typeof payload === 'string') {
      const text = payload.trim();
      if (text.startsWith('<')) {
        const resultCode = tagText(text, 'resultCode') || '0';
        const resultMsg = tagText(text, 'resultMsg');
        const blocks = [...text.matchAll(/<field>([\s\S]*?)<\/field>/gi)].map((match) => match[1]);
        const items = blocks.map((block) => ({
          name: tagText(block, 'prposAreaDstrcCodeNm'),
          code: tagText(block, 'prposAreaDstrcCode'),
          cnflcAt: tagText(block, 'cnflcAt'),
          cnflcAtNm: tagText(block, 'cnflcAtNm'),
        }));
        const kind = classifyLandUseError(resultCode, resultMsg);
        if (kind) {
          return {
            ok: false,
            text: '',
            zones: [],
            excluded: [],
            resultCode,
            resultMsg,
            authError: kind === 'auth',
            errorKind: kind,
            error: errorMessage(kind),
            note: LAND_USE_NOTE,
          };
        }
        const selected = selectLandUseZones(items);
        return {
          ok: true,
          ...selected,
          resultCode,
          resultMsg,
          authError: false,
          errorKind: selected.text ? null : 'no_data',
          error: null,
          note: selected.text ? null : LAND_USE_NOTE,
        };
      }
      data = JSON.parse(text);
    }

    const root = (data && (data.landUses || data.response?.body || data.response || data)) || {};
    const errorBlock = data && data.error && typeof data.error === 'object' ? data.error : null;
    const resultCode = safe(
      errorBlock && errorBlock.code != null
        ? errorBlock.code
        : root.resultCode == null
          ? data && data.response && data.response.header
            ? data.response.header.resultCode
            : '0'
          : root.resultCode,
    );
    const resultMsg = safe(
      errorBlock && errorBlock.text != null
        ? errorBlock.text
        : root.resultMsg == null
          ? data && data.response && data.response.header
            ? data.response.header.resultMsg
            : ''
          : root.resultMsg,
    );
    const kind = classifyLandUseError(resultCode, resultMsg);
    if (kind && kind !== 'no_data') {
      return {
        ok: false,
        text: '',
        zones: [],
        excluded: [],
        resultCode,
        resultMsg,
        authError: kind === 'auth',
        errorKind: kind,
        error: errorMessage(kind),
        note: LAND_USE_NOTE,
      };
    }

    const raw =
      root.field ??
      (root.fields && root.fields.field) ??
      (root.items && root.items.item) ??
      (root.body && root.body.items && root.body.items.item);
    const items = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
    const selected = selectLandUseZones(items);
    return {
      ok: true,
      ...selected,
      resultCode,
      resultMsg,
      authError: false,
      errorKind: selected.text ? null : 'no_data',
      error: null,
      note: selected.text ? null : LAND_USE_NOTE,
    };
  } catch {
    return {
      ok: false,
      text: '',
      zones: [],
      excluded: [],
      resultCode: '',
      resultMsg: '',
      authError: false,
      errorKind: 'parse',
      error: '용도지역 응답을 읽지 못했습니다',
      note: LAND_USE_NOTE,
    };
  }
}

export function landUseKey(file, address) {
  return `${safe(file)}\u0000${safe(address)}`;
}

function failedInfo(kind, error) {
  return {
    text: LAND_USE_NOTE,
    zones: [],
    note: LAND_USE_NOTE,
    errorKind: kind || 'network',
    error: error || errorMessage(kind),
  };
}

/**
 * 토지 행들의 용도지역을 PNU 로 조회한다. 건물·집합건물 행은 넘기지 않는다.
 * 같은 PNU 는 한 번만 호출하고, 한 건이 실패해도 나머지는 계속한다.
 * @param {{file?:string,src?:string,address:string}[]} items 토지 행
 * @param {{mode?:string,manualKey?:string,key?:string,enabled?:boolean,domain?:string,
 *   jsonpImpl?:Function,fetchImpl?:Function,document?:Document,concurrency?:number,
 *   timeoutMs?:number}} [options]
 */
export async function resolveLandUses(items, options = {}) {
  const selection = selectKey(options, BUILTIN_KEY);
  const results = new Map();
  const rows = Array.isArray(items) ? items : [];
  if (selection.mode === 'off') {
    return {
      results,
      keyError: null,
      considered: 0,
      requests: 0,
      called: 0,
      matched: 0,
      failed: 0,
      mode: 'off',
      basis: LAND_USE_BASIS,
      errors: {},
    };
  }

  const requestsByPnu = new Map();
  let considered = 0;
  for (const item of rows) {
    const file = safe(item && (item.file || item.src));
    const address = safe(item && item.address);
    considered += 1;
    const key = landUseKey(file, address);
    if (!address) {
      results.set(key, failedInfo('no_address', '주소 없음'));
      continue;
    }
    const pnu = pnuFromAddress(address);
    if (!pnu.ok) {
      results.set(key, failedInfo('no_address', 'PNU 생성 실패'));
      continue;
    }
    if (!requestsByPnu.has(pnu.pnu)) {
      requestsByPnu.set(pnu.pnu, { pnu: pnu.pnu, address, keys: [] });
    }
    requestsByPnu.get(pnu.pnu).keys.push(key);
  }

  const requests = [...requestsByPnu.values()];
  if (!requests.length) {
    const values = [...results.values()];
    return {
      results,
      keyError: null,
      considered,
      requests: 0,
      called: 0,
      matched: 0,
      failed: values.length,
      mode: selection.mode,
      basis: LAND_USE_BASIS,
      errors: values.reduce((acc, item) => {
        if (item.note) acc[item.errorKind || 'no_data'] = (acc[item.errorKind || 'no_data'] || 0) + 1;
        return acc;
      }, {}),
    };
  }

  if (selection.error) {
    const keyError = {
      error: errorMessage('auth'),
      note: LAND_USE_NOTE,
      authError: true,
      errorKind: 'auth',
      reason: selection.error,
    };
    for (const request of requests) {
      for (const key of request.keys) results.set(key, failedInfo('auth'));
    }
    return {
      results,
      keyError,
      considered,
      requests: requests.length,
      called: 0,
      matched: 0,
      failed: considered,
      mode: selection.mode,
      basis: LAND_USE_BASIS,
      errors: { auth: considered },
    };
  }

  const cache = new Map();
  const inflight = new Map();
  let called = 0;
  const jsonp =
    options.jsonpImpl ||
    ((url) => jsonpRequest(url, { document: options.document, timeoutMs: options.timeoutMs }));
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
    called += 1;
    let payload;
    try {
      payload = await requestOnce(
        buildLandUseUrl({
          key: selection.key,
          domain: options.domain,
          pnu: request.pnu,
        }),
      );
    } catch {
      return {
        ok: false,
        text: '',
        zones: [],
        authError: false,
        errorKind: 'network',
        error: errorMessage('network'),
        note: LAND_USE_NOTE,
      };
    }
    return parseLandUse(payload);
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
    (result) =>
      Boolean(
        result &&
          (result.authError ||
            result.errorKind === 'daily_limit' ||
            result.errorKind === 'domain' ||
            result.errorKind === 'param'),
      ),
  );

  requests.forEach((request, index) => {
    const parsed = fetched[index] || {
      ok: false,
      errorKind: (keyError && keyError.errorKind) || 'network',
      error: (keyError && keyError.error) || LAND_USE_ERROR_MESSAGE,
      note: LAND_USE_NOTE,
    };
    const info =
      parsed.ok && parsed.text
        ? {
            text: parsed.text,
            zones: parsed.zones || [],
            note: null,
            errorKind: null,
            error: null,
          }
        : parsed.ok
          ? {
              text: LAND_USE_NOTE,
              zones: parsed.zones || [],
              note: LAND_USE_NOTE,
              errorKind: 'no_data',
              error: null,
            }
          : failedInfo(parsed.errorKind, parsed.error);
    if (parsed.ok && parsed.text) cache.set(request.pnu, parsed);
    for (const key of request.keys) results.set(key, { ...info });
  });

  const values = [...results.values()];
  const errors = {};
  for (const value of values) {
    if (!value.note) continue;
    const kind = value.errorKind || 'no_data';
    errors[kind] = (errors[kind] || 0) + 1;
  }
  return {
    results,
    keyError: keyError || null,
    considered,
    requests: requests.length,
    called,
    matched: values.filter((item) => item.text && item.text !== LAND_USE_NOTE).length,
    failed: values.filter((item) => item.text === LAND_USE_NOTE).length,
    mode: selection.mode,
    basis: LAND_USE_BASIS,
    errors,
  };
}
