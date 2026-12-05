#!/usr/bin/env python3
"""국토교통부 전국 법정동 CSV → 내장용 간결 JSON.

사용:
  python build_bjd_codes.py [CSV경로] [--out JSON경로]

기본 입력: opencode/data/source/국토교통부_전국_법정동_20260630.csv
기본 출력: opencode/data/bjd_codes.json

이 파일은 공개 행정구역 명칭만 다룬다(개인정보 없음). 폐지 코드는 원천 CSV에 없다.
"""
from __future__ import annotations
import argparse, csv, json, sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]  # opencode/
DEFAULT_CSV = ROOT / "data" / "source" / "국토교통부_전국_법정동_20260630.csv"
DEFAULT_OUT = ROOT / "data" / "bjd_codes.json"

# 시도 별칭: 등기부·일상 표기 → 코드표 공식 시도명. 첫 토큰(시도)에만 적용.
# '광주'·'광주시'는 경기도 광주시와 혼동되므로 별칭에 넣지 않는다('광주광역시'만).
SIDO_ALIASES = {
    "서울": "서울특별시", "서울시": "서울특별시", "서울특별시": "서울특별시",
    "부산": "부산광역시", "부산시": "부산광역시", "부산광역시": "부산광역시",
    "대구": "대구광역시", "대구시": "대구광역시", "대구광역시": "대구광역시",
    "인천": "인천광역시", "인천시": "인천광역시", "인천광역시": "인천광역시",
    "대전": "대전광역시", "대전시": "대전광역시", "대전광역시": "대전광역시",
    "울산": "울산광역시", "울산시": "울산광역시", "울산광역시": "울산광역시",
    "세종": "세종특별자치시", "세종시": "세종특별자치시", "세종특별자치시": "세종특별자치시",
    "경기": "경기도", "경기도": "경기도",
    "강원": "강원특별자치도", "강원도": "강원특별자치도", "강원특별자치도": "강원특별자치도",
    "충북": "충청북도", "충청북도": "충청북도",
    "충남": "충청남도", "충청남도": "충청남도",
    "전북": "전북특별자치도", "전북도": "전북특별자치도", "전라북도": "전북특별자치도", "전북특별자치도": "전북특별자치도",
    "경북": "경상북도", "경상북도": "경상북도",
    "경남": "경상남도", "경상남도": "경상남도",
    "제주": "제주특별자치도", "제주도": "제주특별자치도", "제주특별자치도": "제주특별자치도",
    "광주광역시": "전남광주통합특별시",
    "전남": "전남광주통합특별시", "전남도": "전남광주통합특별시", "전라남도": "전남광주통합특별시",
    "전남광주": "전남광주통합특별시", "전남광주특별시": "전남광주통합특별시",
    "전남광주통합특별시": "전남광주통합특별시",
}

def level(code: str) -> str:
    c = (code or "").strip()
    if len(c) != 10 or not c.isdigit():
        return "invalid"
    if c[2:] == "00000000":
        return "sido"
    if c[5:] == "00000":
        return "sigungu"
    if c[8:] == "00":
        return "umd"
    return "ri"

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("csv", nargs="?", default=str(DEFAULT_CSV))
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--as-of", default="2026-06-30", help="원천 자료 기준일(YYYY-MM-DD)")
    args = ap.parse_args()
    src = Path(args.csv)
    if not src.exists():
        sys.exit(f"CSV 없음: {src}")
    raw = src.read_bytes()
    text = raw.decode("utf-8-sig") if raw.startswith(b"\xef\xbb\xbf") else raw.decode("utf-8")
    rows = list(csv.DictReader(text.splitlines()))
    required = ["법정동코드", "시도명", "시군구명", "읍면동명", "리명"]
    if not rows or any(c not in rows[0] for c in required):
        sys.exit(f"예상 컬럼이 없음: {list(rows[0].keys()) if rows else 'empty'}")

    tree = {}
    sido_codes = {}
    leaves = 0
    by_lv = {"sido": 0, "sigungu": 0, "umd": 0, "ri": 0, "invalid": 0}
    for r in rows:
        code = (r["법정동코드"] or "").strip()
        lv = level(code)
        by_lv[lv] = by_lv.get(lv, 0) + 1
        sido = (r["시도명"] or "").strip()
        sgg = (r["시군구명"] or "").strip()
        umd = (r["읍면동명"] or "").strip()
        ri = (r["리명"] or "").strip()
        if lv == "sido":
            sido_codes[sido] = code
            tree.setdefault(sido, {})
            continue
        if lv == "sigungu":
            tree.setdefault(sido, {}).setdefault(sgg, {})
            continue
        if lv in ("umd", "ri"):
            node = tree.setdefault(sido, {}).setdefault(sgg, {}).setdefault(umd, {})
            node[ri] = code  # 동이거나 면의 읍면동 자체는 ri='' 키
            leaves += 1

    out = {
        "_meta": {
            "source": "국토교통부_전국 법정동 (공공데이터포털 15063424)",
            "source_url": "https://www.data.go.kr/data/15063424/fileData.do",
            "dataset_name": "국토교통부_전국 법정동_20260630",
            "portal_file": "국토교통부_전국_법정동_20260729.csv",
            "as_of": args.as_of,
            "portal_updated": "2026-07-29",
            "downloaded": str(date.today()),
            "license": "이용허락범위 제한 없음 (공공데이터포털, useScopeCode COEX07)",
            "origin": "행정표준코드관리시스템(code.go.kr) 자료를 국토교통부가 가공·공개",
            "rows_raw": len(rows),
            "counts": by_lv,
            "leaves": leaves,
            "includes_abolished": False,
            "abolished_note": "이 원천은 현존 코드만 제공한다(삭제일자 없음). 폐지·통합된 읍면동·리는 매칭 실패(W23)로 처리한다. 시도 개편(강원도·전라북도·광주광역시·전라남도)은 sido_aliases로 보완한다.",
        },
        "sido_aliases": SIDO_ALIASES,
        "sido_codes": sido_codes,
        "tree": tree,
    }
    dest = Path(args.out)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    n = dest.stat().st_size
    print(f"wrote {dest}  {n} bytes  leaves={leaves}  raw={len(rows)}  sidos={list(sido_codes)}")

if __name__ == "__main__":
    main()
