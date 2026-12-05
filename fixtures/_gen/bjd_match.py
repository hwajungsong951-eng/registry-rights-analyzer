#!/usr/bin/env python3
"""주소 문자열 → 10자리 법정동코드 매칭 (참조 구현, 제품 코드 아님).

규칙 요지:
- 시도 별칭은 앞부분(시도)에만 적용. '광주'·'광주시'는 별칭이 아니다.
  '광주광역시' → 전남광주통합특별시. '경기도 광주시'·선두 '광주시'+동/읍/면 → 경기도 광주시.
- 시군구 조회는 공백 제거('수원시 영통구' = '수원시영통구').
- 일반구가 있는데 시만 있으면, 하위 구를 모아 읍면동이 유일한 후보일 때만 채택.
- 세종특별자치시는 시군구 '세종시'를 생략해도 된다.
- 면·읍에 리가 있는데 주소에 리가 없으면 실패(W23). 동은 리 없이 성공.
- 후보 0개 또는 2개 이상이면 실패(W23).
"""
from __future__ import annotations
import json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_JSON = ROOT / "data" / "bjd_codes.json"

_BUNJI = re.compile(
    r"(?:\s+산\s*\d+(?:-\d+)?|\s+\d+(?:\s*-\s*\d+)?(?:\s*(?:번지|호))?)(?:\s+.*)?$"
)

def load(path=None):
    p = Path(path) if path else DEFAULT_JSON
    return json.loads(p.read_text(encoding="utf-8"))

def _head_cut(address: str) -> str:
    s = re.sub(r"\s+", " ", (address or "").strip())
    s = s.replace("·", " ")
    # 도로명주소 표기가 뒤에 오면 지번 앞부분만 (등기부: '지번 [도로명주소] …')
    s = re.split(r"\[도로명주소\]", s)[0].strip()
    s = _BUNJI.sub("", s).strip()
    return s

def _norm_sido(token, aliases):
    return aliases.get(token, token)

def lookup(address: str, table=None) -> dict:
    """성공: {ok, code, sigunguCd, bjdongCd, sido, sigungu, umd, ri, reason}
    실패: {ok:False, code:None, ..., reason, warning:'W23'}"""
    if table is None:
        table = load()
    aliases = table.get("sido_aliases") or {}
    tree = table["tree"]
    fail = lambda reason, **k: dict(ok=False, code=None, sigunguCd=None, bjdongCd=None,
                                    warning="W23", reason=reason, **k)
    head = _head_cut(address)
    if not head:
        return fail("empty")
    tokens = head.split()

    # 시도 결정
    sido = None
    rest = tokens
    # 두 토큰 별칭은 없음. 첫 토큰(+선택적 광역시/특별시 접미가 이미 한 토큰).
    t0 = tokens[0]
    # '광주광역시' 등 공식·별칭
    if t0 in aliases or t0 in tree:
        sido = aliases.get(t0, t0)
        rest = tokens[1:]
    elif t0 == "광주시":
        # 경기도 광주시 (시도 자리에 '광주시'만 온 경우)
        sido = "경기도"
        rest = ["광주시"] + tokens[1:]
    elif t0 == "광주":
        # 다음이 광산·동·서·남·북구이면 통합특별시, 아니면 경기도 광주시 시도
        if rest[1:] and rest[1] in ("광산구", "동구", "서구", "남구", "북구"):
            sido = "전남광주통합특별시"
            rest = tokens[1:]
        else:
            sido = "경기도"
            rest = ["광주시"] + tokens[1:]
    else:
        return fail("sido_unknown", raw=head)

    if sido not in tree:
        return fail("sido_missing", sido=sido, raw=head)

    sido_node = tree[sido]

    def compact(s):
        return re.sub(r"\s+", "", s)


    def compact(s):
        return re.sub(r"\s+", "", s)

    def pick_umd_ri(sgg_node, after_tokens):
        if not after_tokens:
            return None, None, "no_umd"
        umd = after_tokens[0]
        if umd not in sgg_node:
            return None, None, "umd_unknown"
        umd_node = sgg_node[umd]
        ri = after_tokens[1] if len(after_tokens) > 1 else ""
        if ri and ri in umd_node:
            return umd, ri, "ok"
        if ri and ri not in umd_node:
            return None, None, "ri_unknown"
        if "" in umd_node and len(umd_node) == 1:
            return umd, "", "ok"
        if "" in umd_node and len(umd_node) > 1:
            return None, None, "ri_required"
        if "" not in umd_node:
            return None, None, "ri_required"
        return umd, "", "ok"

    def pack(sgg_name, umd, ri, code):
        return dict(ok=True, code=code, sigunguCd=code[:5], bjdongCd=code[5:],
                    sido=sido, sigungu=sgg_name, umd=umd, ri=ri, warning=None, reason="ok")

    def search_nodes(nodes, after_tokens):
        hits, reasons = [], set()
        for gname, gnode in nodes:
            umd, ri, st = pick_umd_ri(gnode, after_tokens)
            if st == "ok":
                hits.append((gname, umd, ri, gnode[umd][ri]))
            else:
                reasons.add(st)
        return hits, reasons

    # 세종: 시군구 '세종시' 생략 허용
    if sido == "세종특별자치시":
        if rest and rest[0] in ("세종시", "세종"):
            after = rest[1:]
        else:
            after = rest
        hits, reasons = search_nodes([("세종시", sido_node.get("세종시") or {})], after)
        if len(hits) == 1:
            return pack(*hits[0])
        return fail(next(iter(reasons), "sejong_fail"), sido=sido, rest=after)

    # 시군구 후보: 긴 이름 우선(수원시+영통구). 시만 맞고 구 노드가 비어 있으면 하위 일반구로 확장.
    exact = []
    if rest and compact(rest[0]) in sido_node:
        exact.append((compact(rest[0]), rest[1:]))
    if len(rest) >= 2 and compact(rest[0] + rest[1]) in sido_node:
        exact.append((compact(rest[0] + rest[1]), rest[2:]))
    exact.sort(key=lambda x: len(x[0]), reverse=True)

    tried = []
    for sgg, after in exact:
        hits, reasons = search_nodes([(sgg, sido_node.get(sgg) or {})], after)
        if len(hits) == 1:
            return pack(*hits[0])
        tried.append((sgg, after, reasons))
        # 시 단위 키가 비어 있거나 실패하면 같은 접두 일반구를 탐색
        children = [(k, sido_node[k]) for k in sido_node if k != sgg and k.startswith(sgg)]
        if children:
            hits, reasons = search_nodes(children, after)
            if len(hits) == 1:
                return pack(*hits[0])
            if len(hits) > 1:
                return fail("ambiguous", sido=sido, city=sgg, candidates=[h[0] for h in hits])
            tried.append((sgg+"*", after, reasons))
            if "ri_required" in reasons:
                return fail("ri_required", sido=sido, sigungu=sgg, rest=after)

    if tried:
        # 더 구체적인 하위 탐색 사유 우선
        for sgg_, after_, reasons in reversed(tried):
            if reasons and reasons != {"umd_unknown"}:
                return fail(next(iter(reasons)), sido=sido, sigungu=sgg_, rest=after_)
        last = tried[0]
        return fail(next(iter(last[2]), "sigungu_or_umd_unknown"), sido=sido, sigungu=last[0], rest=last[1])
    return fail("sigungu_unknown", sido=sido, rest=rest)
