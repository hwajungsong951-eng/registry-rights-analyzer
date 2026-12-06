// 인증키 선택·인코딩 공통 규칙. 키 값은 어디에도 저장하지 않고 호출 직전에만 쓴다.
export const KEY_MODES = ['off', 'builtin', 'manual'];

/** 화면의 기본 키 모드. 키가 주입된 빌드에서만 내장 키를 기본으로 쓴다. */
export function defaultApiMode(hasBuiltinKey) {
  return hasBuiltinKey ? 'builtin' : 'off';
}

/**
 * 공공데이터포털/vworld 키 인코딩: `%`가 있으면 이미 인코딩된 키로 보고 그대로,
 * 없으면 encodeURIComponent 를 한 번만 적용한다.
 */
export function encodeKeyParam(raw) {
  const value = String(raw == null ? '' : raw);
  if (!value) return '';
  return value.includes('%') ? value : encodeURIComponent(value);
}

/** 옵션에서 키 모드를 읽는다. 예전 `{enabled:true, serviceKey}` 형태는 직접 입력으로 본다. */
export function keyMode(options = {}) {
  if (KEY_MODES.includes(options.mode)) return options.mode;
  if (options.enabled === false) return 'off';
  if (options.enabled) return 'manual';
  const raw = options.manualKey ?? options.serviceKey ?? options.key;
  return raw == null || raw === '' ? 'off' : 'manual';
}

/**
 * 인증키 오류(등록되지 않은 키·기간 만료 등)인지 판별한다.
 * `SERVICE_KEY`/`SERVICE KEY`처럼 구분자 표기가 달라도 같은 것으로 본다.
 */
export function isAuthFailure(resultCode, resultMsg) {
  const text = `${resultCode == null ? '' : resultCode} ${resultMsg == null ? '' : resultMsg}`
    .toUpperCase()
    .replace(/[^A-Z0-9가-힣]/g, '');
  return /SERVICEKEY|INVALIDKEY|INCORRECTKEY|UNAVAILABLEKEY|ACCESSDENIED|PERMISSIONDENIED|DEADLINEHASEXPIRED|등록되지않은|인증키.{0,6}(유효|올바르|만료)|사용기간.{0,4}만료/.test(
    text,
  );
}

/** data.go.kr 23(초당 요청 한도)인지 본다. 22(일일 한도)와 구분한다. */
export function isPerSecondFailure(resultCode, resultMsg) {
  const code = String(resultCode == null ? '' : resultCode).trim();
  if (code === '23') return true;
  const text = `${code} ${String(resultMsg == null ? '' : resultMsg)}`
    .toUpperCase()
    .replace(/[^A-Z0-9가-힣]/g, '');
  return /PER.{0,4}SECOND|초당/.test(text);
}

/** data.go.kr 22(일일 요청 한도)인지 본다. 23(초당 한도)은 제외한다. */
export function isDailyLimitFailure(resultCode, resultMsg) {
  const code = String(resultCode == null ? '' : resultCode).trim();
  if (code === '22') return true;
  if (isPerSecondFailure(resultCode, resultMsg)) return false;
  const text = `${code} ${String(resultMsg == null ? '' : resultMsg)}`
    .toUpperCase()
    .replace(/[^A-Z0-9가-힣]/g, '');
  return /LIMITEDNUMBEROFSERVICEREQUESTS|LIMITNUMBEROFSERVICEREQUESTS|DAILYLIMIT|QUOTA|일일.{0,4}한도|요청.{0,4}한도|트래픽/.test(
    text,
  );
}

/** 22·23(트래픽/초당 한도) 전체인지 본다. 키 오류와 구분한다. */
export function isQuotaFailure(resultCode, resultMsg) {
  return isDailyLimitFailure(resultCode, resultMsg) || isPerSecondFailure(resultCode, resultMsg);
}

/**
 * 모드에 따라 실제로 쓸 키를 고른다. 내장 키 문자열은 이 함수 밖으로 나가지 않는다.
 * @param {object} options `{mode, manualKey, serviceKey, key, enabled}`
 * @param {string} builtinKey 빌드 시 주입된 내장 키(없으면 '')
 * @returns {{mode:string, key:string, error:string|null}}
 *   error: 'builtin_unavailable' | 'key_required' | null
 */
export function selectKey(options = {}, builtinKey = '') {
  const mode = keyMode(options);
  if (mode === 'off') return { mode, key: '', error: null };
  if (mode === 'builtin') {
    const value = String(builtinKey == null ? '' : builtinKey);
    return value
      ? { mode, key: value, error: null }
      : { mode, key: '', error: 'builtin_unavailable' };
  }
  const raw = options.manualKey ?? options.serviceKey ?? options.key ?? '';
  const value = String(raw == null ? '' : raw);
  return value.trim() ? { mode, key: value, error: null } : { mode, key: '', error: 'key_required' };
}
