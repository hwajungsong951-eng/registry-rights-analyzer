#!/usr/bin/env python3
"""내장 법정동 코드표 + 매칭 참조 구현 검증."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from bjd_match import lookup, load

CASES = [
    ("서울특별시 종로구 청운동", "1111010100", None),
    ("서울시 종로구 청운동 1", "1111010100", None),
    ("부산광역시 중구 대창동1가", "2611010200", None),
    ("강원도 춘천시 봉의동", "5111010100", None),
    ("강원특별자치도 춘천시 봉의동", "5111010100", None),
    ("전라북도 전주시 완산구 중앙동1가", "5211110100", None),
    ("전북 전주시완산구 중앙동1가", "5211110100", None),
    ("광주광역시 광산구 수완동", "1233011400", None),
    ("광주 광산구 수완동", "1233011400", None),
    ("전라남도 목포시 용당동", "1211010100", None),
    ("세종특별자치시 반곡동", "3611010100", None),
    ("세종시 반곡동", "3611010100", None),
    ("제주도 제주시 이도일동", "5011010300", None),
    ("경기도 수원시 영통구 영통동", "4111710500", None),
    ("경기도 수원시 영통동", "4111710500", None),
    ("경기도 화성시 향남읍 발안리 12-3", "4159125322", None),
    ("경기도 화성시만세구 향남읍 발안리", "4159125322", None),
    ("경기도 광주시 경안동", "4161010100", None),
    ("광주시 경안동", "4161010100", None),
    ("가상도 시험시 연습면 연습리 12", None, "sido_unknown"),
    ("경기도 화성시 향남읍", None, "ri_required"),
    ("경기도 화성시 없는동", None, "umd_unknown"),
]

def main():
    table = load()
    meta = table["_meta"]
    assert meta["includes_abolished"] is False
    assert meta["leaves"] == 20276
    assert "전남광주통합특별시" in table["tree"]
    assert table["sido_aliases"]["강원도"] == "강원특별자치도"
    assert table["sido_aliases"]["전라북도"] == "전북특별자치도"
    assert table["sido_aliases"]["광주광역시"] == "전남광주통합특별시"
    assert "광주" not in table["sido_aliases"] and "광주시" not in table["sido_aliases"]
    fail = 0
    for addr, code, reason in CASES:
        r = lookup(addr, table)
        if r.get("code") != code or (reason and r.get("reason") != reason):
            print("FAIL", addr, r)
            fail += 1
        else:
            if code:
                assert r["sigunguCd"] == code[:5] and r["bjdongCd"] == code[5:]
            else:
                assert r.get("warning") == "W23"
    if fail:
        print("failed", fail)
        sys.exit(1)
    print("verify_bjd ok", len(CASES), "cases, leaves", meta["leaves"], "as_of", meta["as_of"])

if __name__ == "__main__":
    main()
