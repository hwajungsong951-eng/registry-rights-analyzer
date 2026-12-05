#!/usr/bin/env python3
"""참고 PoC 파서(reference_poc/)를 합성 PDF에 돌려 fixtures/parsed/*.json 생성."""
import sys,os,glob,json
HERE=os.path.dirname(os.path.abspath(__file__)); ROOT=os.path.dirname(HERE); sys.path.insert(0,os.path.join(os.path.dirname(ROOT),'reference_poc'))
from poc6_golden import build
OUT=os.path.join(ROOT,'parsed'); os.makedirs(OUT,exist_ok=True)
for f in sorted(glob.glob(os.path.join(ROOT,'pdf','*.pdf'))):
    d=build(f); d['gap_limit_purposes']=[l['purpose'] for l in d['gap_limits'] if '명의인표시변경' not in l['purpose']]; n=os.path.basename(f)[:-4]
    json.dump(d,open(os.path.join(OUT,n+'.json'),'w'),ensure_ascii=False,indent=1,default=lambda x: bool(x) if hasattr(x,'item') else str(x)); print('ok',n)
