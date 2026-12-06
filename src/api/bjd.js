// P8: 내장 법정동 코드표 조회. fixtures/_gen/bjd_match.py 와 같은 결과를 내야 한다.
// 코드표는 data/bjd_codes.json 을 빌드 시 인라인한다(업로드 UI·런타임 fetch 없음).
import BJD_TABLE from '../../data/bjd_codes.json' with { type: 'json' };

const BUNJI = /(?:\s+산\s*\d+(?:-\d+)?|\s+\d+(?:\s*-\s*\d+)?(?:\s*(?:번지|호))?)(?:\s+.*)?$/;
const compact = (value) => String(value == null ? '' : value).replace(/\s+/g, '');
const PARCEL_TOKEN = /^(산)?\s*(\d+)(?:\s*-\s*(\d+))?(?:번지|호)?$/;
const DONG_TOKEN = /^(?:제\s*)?(?:\d+|[가-힣A-Za-z])\s*동(?:호)?$/;

function cleanToken(value) {
  return String(value == null ? '' : value).replace(/^[,\s]+|[,\s]+$/g, '');
}

/** 지번 앞부분만 남긴다. `[도로명주소]` 뒤와 지번 묶음(12-3, 269, 270, 산 12)을 잘라 낸다. */
export function headCut(address) {
  let text = String(address == null ? '' : address).trim().replace(/\s+/g, ' ');
  text = text.replace(/·/g, ' ');
  text = text.split('[도로명주소]')[0].trim();
  // 토큰 단위로 첫 지번(또는 '산 12') 앞을 자른다. '중앙동1가' 같은 법정동 이름은 지번이 아니다.
  const tokens = text.split(' ');
  const index = tokens.findIndex((token, position) => {
    const cleaned = cleanToken(token);
    return PARCEL_TOKEN.test(cleaned) || (cleaned === '산' && PARCEL_TOKEN.test(cleanToken(tokens[position + 1])));
  });
  if (index >= 0) return tokens.slice(0, index).join(' ').replace(/[,\s]+$/, '').trim();
  return text.replace(BUNJI, '').trim();
}

function failure(reason, extra = {}) {
  return {
    ok: false,
    code: null,
    sigunguCd: null,
    bjdongCd: null,
    warning: 'W23',
    reason,
    ...extra,
  };
}

function pickUmdRi(sggNode, afterTokens) {
  if (!afterTokens || afterTokens.length === 0) return [null, null, 'no_umd'];
  const umd = afterTokens[0];
  if (!Object.prototype.hasOwnProperty.call(sggNode, umd)) return [null, null, 'umd_unknown'];
  const umdNode = sggNode[umd];
  const ri = afterTokens.length > 1 ? afterTokens[1] : '';
  if (ri && Object.prototype.hasOwnProperty.call(umdNode, ri)) return [umd, ri, 'ok'];
  if (ri && !Object.prototype.hasOwnProperty.call(umdNode, ri)) return [null, null, 'ri_unknown'];
  if (Object.prototype.hasOwnProperty.call(umdNode, '') && Object.keys(umdNode).length === 1) {
    return [umd, '', 'ok'];
  }
  if (Object.prototype.hasOwnProperty.call(umdNode, '') && Object.keys(umdNode).length > 1) {
    return [null, null, 'ri_required'];
  }
  if (!Object.prototype.hasOwnProperty.call(umdNode, '')) return [null, null, 'ri_required'];
  return [umd, '', 'ok'];
}

function searchNodes(nodes, afterTokens) {
  const hits = [];
  const reasons = new Set();
  for (const [gname, gnode] of nodes) {
    const [umd, ri, status] = pickUmdRi(gnode || {}, afterTokens);
    if (status === 'ok') hits.push([gname, umd, ri, gnode[umd][ri]]);
    else reasons.add(status);
  }
  return [hits, reasons];
}

/**
 * 주소 → 10자리 법정동코드.
 * 성공: {ok:true, code, sigunguCd, bjdongCd, sido, sigungu, umd, ri, warning:null, reason:'ok'}
 * 실패: {ok:false, code:null, warning:'W23', reason, ...}
 */
export function lookupBjd(address, table = BJD_TABLE) {
  const aliases = table.sido_aliases || {};
  const tree = table.tree || {};
  const head = headCut(address);
  if (!head) return failure('empty');
  const tokens = head.split(' ');
  if (!tokens[0]) return failure('empty');

  let sido = null;
  let rest = tokens;
  const t0 = tokens[0];
  if (Object.prototype.hasOwnProperty.call(aliases, t0) || Object.prototype.hasOwnProperty.call(tree, t0)) {
    sido = aliases[t0] || t0;
    rest = tokens.slice(1);
  } else if (t0 === '광주시') {
    sido = '경기도';
    rest = ['광주시', ...tokens.slice(1)];
  } else if (t0 === '광주') {
    if (tokens[1] && ['광산구', '동구', '서구', '남구', '북구'].includes(tokens[1])) {
      sido = '전남광주통합특별시';
      rest = tokens.slice(1);
    } else {
      sido = '경기도';
      rest = ['광주시', ...tokens.slice(1)];
    }
  } else {
    return failure('sido_unknown', { raw: head });
  }

  if (!Object.prototype.hasOwnProperty.call(tree, sido)) {
    return failure('sido_missing', { sido, raw: head });
  }
  const sidoNode = tree[sido] || {};

  const pack = (sggName, umd, ri, code) => ({
    ok: true,
    code,
    sigunguCd: code.slice(0, 5),
    bjdongCd: code.slice(5),
    sido,
    sigungu: sggName,
    umd,
    ri,
    warning: null,
    reason: 'ok',
  });

  // 세종특별자치시: 시군구 '세종시' 생략 허용
  if (sido === '세종특별자치시') {
    const after = rest[0] === '세종시' || rest[0] === '세종' ? rest.slice(1) : rest;
    const [hits, reasons] = searchNodes([['세종시', sidoNode['세종시'] || {}]], after);
    if (hits.length === 1) return pack(...hits[0]);
    return failure([...reasons][0] || 'sejong_fail', { sido, rest: after });
  }

  const exact = [];
  if (rest.length > 0 && Object.prototype.hasOwnProperty.call(sidoNode, compact(rest[0]))) {
    exact.push([compact(rest[0]), rest.slice(1)]);
  }
  if (rest.length >= 2 && Object.prototype.hasOwnProperty.call(sidoNode, compact(rest[0] + rest[1]))) {
    exact.push([compact(rest[0] + rest[1]), rest.slice(2)]);
  }
  exact.sort((a, b) => b[0].length - a[0].length);

  const tried = [];
  for (const [sgg, after] of exact) {
    const [hits, reasons] = searchNodes([[sgg, sidoNode[sgg] || {}]], after);
    if (hits.length === 1) return pack(...hits[0]);
    tried.push([sgg, after, reasons]);

    const children = Object.keys(sidoNode)
      .filter((name) => name !== sgg && name.startsWith(sgg))
      .map((name) => [name, sidoNode[name]]);
    if (children.length) {
      const [childHits, childReasons] = searchNodes(children, after);
      if (childHits.length === 1) return pack(...childHits[0]);
      if (childHits.length > 1) {
        return failure('ambiguous', { sido, city: sgg, candidates: childHits.map((hit) => hit[0]) });
      }
      tried.push([`${sgg}*`, after, childReasons]);
      if (childReasons.has('ri_required')) return failure('ri_required', { sido, sigungu: sgg, rest: after });
    }
  }

  if (tried.length) {
    for (let i = tried.length - 1; i >= 0; i -= 1) {
      const [sgg, after, reasons] = tried[i];
      const reason = [...reasons][0];
      if (reason && !(reasons.size === 1 && reason === 'umd_unknown')) {
        return failure(reason, { sido, sigungu: sgg, rest: after });
      }
    }
    const [sgg, after, reasons] = tried[0];
    return failure([...reasons][0] || 'sigungu_or_umd_unknown', { sido, sigungu: sgg, rest: after });
  }
  return failure('sigungu_unknown', { sido, rest });
}

/** 10자리 법정동코드 → API 파라미터 5+5. */
export function splitLegalDongCode(code) {
  const text = String(code || '');
  return { code: text, sigunguCd: text.slice(0, 5), bjdongCd: text.slice(5) };
}

/**
 * 주소의 지번 → 건축물대장 API 파라미터.
 * 산 12-1 → platGbCd=1, 12-3 → bun=0012, ji=0003, 부번 없으면 ji=0000.
 */
export function parcelToApi(address) {
  const text = String(address == null ? '' : address)
    .split('[도로명주소]')[0]
    .replace(/\s+/g, ' ')
    .trim();
  const match = /(?:^|\s)(산\s*)?(\d+)(?:\s*-\s*(\d+))?(?:\s*(?:번지|호))?(?:\s+.*)?$/.exec(text);
  if (!match) return { bun: null, ji: null, platGbCd: '0' };
  return {
    bun: match[2].padStart(4, '0'),
    ji: (match[3] || '0').padStart(4, '0'),
    platGbCd: match[1] ? '1' : '0',
  };
}

/**
 * 주소 → PNU(19자리). 법정동코드(10) + 필지구분(1: 일반, 2: 산) + 본번(4) + 부번(4).
 * 공시지가 API는 PNU를 요구한다. 여러 필지가 적힌 주소는 첫 필지를 쓴다.
 */
export function pnuFromAddress(address) {
  const bjd = lookupBjd(address);
  if (!bjd.ok) return { ok: false, pnu: null, code: null, reason: bjd.reason };
  const text = String(address == null ? '' : address)
    .split('[도로명주소]')[0]
    .replace(/\s+/g, ' ')
    .trim();
  // 법정동 이름 뒤의 첫 지번. '중앙동1가 2'처럼 동명 안의 숫자는 공백이 없어 건너뛴다.
  const match = /(?:^|\s)(산\s*)?(\d+)(?:\s*-\s*(\d+))?/.exec(text);
  if (!match) return { ok: false, pnu: null, code: bjd.code, reason: 'no_jibun' };
  const landType = match[1] ? '2' : '1';
  const bun = match[2].padStart(4, '0');
  const ji = (match[3] || '0').padStart(4, '0');
  const pnu = `${bjd.code}${landType}${bun}${ji}`;
  if (!/^\d{19}$/.test(pnu)) return { ok: false, pnu: null, code: bjd.code, reason: 'bad_pnu' };
  return { ok: true, pnu, code: bjd.code, reason: null };
}

/**
 * 소재지에서 지번을 순서대로 모두 뽑고, 지번과 분리한 동 표기(제2동호, 가동, A동)를 돌려준다.
 * '269, 270, 271 제2동호' → 지번 3개. '123-1, 123-2 외 1필지' → 나열된 2개.
 * @returns {{parcels:{bun:string,ji:string,platGbCd:string,label:string}[], dongNm:string}}
 */
export function parseJibunList(address) {
  const head = String(address == null ? '' : address)
    .split('[도로명주소]')[0]
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = head.split(' ').map(cleanToken).filter(Boolean);
  const parcels = [];
  const seen = new Set();
  let pendingSan = false;
  let skipNext = false;
  let dongSeen = false;
  let firstParcelIndex = -1;

  tokens.forEach((token, index) => {
    if (token === '외') {
      skipNext = true;
      return;
    }
    if (token === '산') {
      pendingSan = true;
      return;
    }
    // 동 표기 뒤의 '101호' 같은 전유부분 호수는 지번이 아니다.
    if (dongSeen && /^\d+호$/.test(token)) return;
    if (DONG_TOKEN.test(token)) {
      dongSeen = true;
      return;
    }
    const match = PARCEL_TOKEN.exec(token);
    if (match) {
      if (skipNext) {
        skipNext = false;
        pendingSan = false;
        return;
      }
      const bun = match[2].padStart(4, '0');
      const ji = (match[3] || '0').padStart(4, '0');
      const platGbCd = match[1] || pendingSan ? '1' : '0';
      const key = `${platGbCd}|${bun}|${ji}`;
      if (!seen.has(key)) {
        seen.add(key);
        const number = `${match[2]}${match[3] ? `-${match[3]}` : ''}`;
        parcels.push({ bun, ji, platGbCd, label: `${platGbCd === '1' ? '산 ' : ''}${number}` });
      }
      if (firstParcelIndex < 0) firstParcelIndex = index;
      pendingSan = false;
      return;
    }
    if (!DONG_TOKEN.test(token)) {
      skipNext = false;
      pendingSan = false;
    }
  });

  let dongNm = '';
  for (let index = firstParcelIndex + 1; index < tokens.length; index += 1) {
    if (DONG_TOKEN.test(tokens[index])) {
      dongNm = tokens[index].replace(/^제\s*/, '');
      break;
    }
  }
  return { parcels, dongNm };
}

/** 등기부 건물 주소에서 지번 뒤의 동명(가동, 101동, 제2동호 등)을 뽑는다. 법정동 이름은 쓰지 않는다. */
export function extractDongName(address) {
  return parseJibunList(address).dongNm;
}

export { BJD_TABLE };
