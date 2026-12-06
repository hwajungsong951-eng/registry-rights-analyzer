// 설정 화면의 API 연결 시험. 공개 테스트 주소 1건으로 세 API를 한 번씩 호출하고
// 성공/실패와 원인 분류만 돌려준다. 키 값·응답 원문은 결과에 담지 않는다.
import { resolveBuildingYears } from './bldreg.js';
import { keyMode } from './key.js';
import { resolveLandPrices } from './landprice.js';
import { LAND_USE_NOTE, resolveLandUses } from './landuse.js';

// 개인 등기부가 아닌 공개 행정주소. 지번·법정동 코드 매칭만 확인한다.
export const CONNECTION_TEST_ADDRESS = '서울특별시 종로구 청운동 1';

function classifyText(value, auth = false) {
  const text = String(value == null ? '' : value).toUpperCase();
  if (/PER.{0,4}SECOND|초당/.test(text)) return 'per_second';
  if (/LIMIT|QUOTA|TRAFFIC|한도|트래픽/.test(text)) return 'daily_limit';
  if (auth || /SERVICEKEY|INVALIDKEY|AUTH|KEY|인증키|등록되지/.test(text)) return 'auth';
  return 'network';
}

function firstResult(map) {
  if (!map || typeof map.values !== 'function') return {};
  return map.values().next().value || {};
}

async function buildingTest(options) {
  if (keyMode(options.bldreg) === 'off') return { ok: null, category: 'off' };
  const doc = {
    file: '연결시험',
    type: '건물',
    properties: [{ kind: 'building', address: CONNECTION_TEST_ADDRESS }],
  };
  return resolveBuildingYears([doc], options.bldreg).then((resolved) => {
    const info = firstResult(resolved.results);
    if (info.year) return { ok: true, category: null };
    const category = info.category || (resolved.keyError && resolved.keyError.category) || 'no_result';
    return { ok: false, category };
  });
}

async function landPriceTest(options) {
  if (keyMode(options.landPrice) === 'off') return { ok: null, category: 'off' };
  const doc = {
    file: '연결시험',
    type: '토지',
    properties: [{ kind: 'land', address: CONNECTION_TEST_ADDRESS }],
  };
  // 연결 시험은 1회 호출만 한다. 연도 fallback 으로 여러 번 부르지 않는다.
  const landPriceOptions = {
    ...options.landPrice,
    years: options.landPrice.years || [new Date().getFullYear()],
  };
  return resolveLandPrices([doc], landPriceOptions).then((resolved) => {
    const info = firstResult(resolved.results);
    if (info.price != null) return { ok: true, category: null };
    if (resolved.keyError) {
      const reason = resolved.keyError.reason;
      return {
        ok: false,
        category:
          reason === 'key_required' || reason === 'builtin_unavailable'
            ? 'key_missing'
            : classifyText(resolved.keyError.error, Boolean(resolved.keyError.authError)),
      };
    }
    if (info.reason === 'no_address' || info.reason === 'no_jibun') return { ok: false, category: 'address' };
    if (info.errorKind === 'quota') return { ok: false, category: 'daily_limit' };
    if (info.errorKind === 'per_second') return { ok: false, category: 'per_second' };
    if (info.errorKind === 'daily_limit') return { ok: false, category: 'daily_limit' };
    if (info.errorKind === 'parse') return { ok: false, category: 'parse' };
    if (info.errorKind === 'auth') return { ok: false, category: 'auth' };
    if (info.error) return { ok: false, category: classifyText(info.error) };
    return { ok: false, category: 'no_result' };
  });
}

async function landUseTest(options) {
  if (!options.landUse || keyMode(options.landUse) === 'off') return { ok: null, category: 'off' };
  const row = { file: '연결시험', address: CONNECTION_TEST_ADDRESS };
  return resolveLandUses([row], options.landUse).then((resolved) => {
    const info = firstResult(resolved.results);
    if (info.text && info.text !== LAND_USE_NOTE) return { ok: true, category: null };
    if (resolved.keyError) {
      const reason = resolved.keyError.reason;
      return {
        ok: false,
        category:
          reason === 'key_required' || reason === 'builtin_unavailable'
            ? 'key_missing'
            : classifyText(resolved.keyError.error, Boolean(resolved.keyError.authError)),
      };
    }
    const category = info.errorKind || (resolved.errors && Object.keys(resolved.errors)[0]) || 'no_result';
    return { ok: false, category: category === 'no_data' ? 'no_result' : category };
  });
}

/**
 * 세 API를 각각 1회 호출한다. 네트워크가 꺼진 기능은 `ok:null`(사용 안 함)로 표시한다.
 * @param {{bldreg?:object, landPrice?:object, landUse?:object}} [options]
 * @returns {Promise<{results:Array<{name:string, ok:boolean|null, category:string|null}>}>}
 */
export async function runConnectionTest(options = {}) {
  const safeRun = async (name, run) => {
    try {
      return { name, ...(await run(options)) };
    } catch {
      // 한 API 의 예외가 나머지 시험 결과를 가리지 않게 한다. 원문은 담지 않는다.
      return { name, ok: false, category: 'network' };
    }
  };
  const results = await Promise.all([
    safeRun('건축물대장', buildingTest),
    safeRun('공시지가', landPriceTest),
    safeRun('용도지역', landUseTest),
  ]);
  return { results };
}
