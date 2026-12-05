#!/usr/bin/env python3
"""expected[*].warnings ↔ groups/{expected,parsed}_report.json 파일별 코드 비교"""
import json,glob,os,sys
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); bad=0
for src in ('expected','parsed'):
    R=json.load(open(os.path.join(ROOT,'groups',src+'_report.json')))
    for ef in sorted(glob.glob(os.path.join(ROOT,'expected','*.json'))):
        n=os.path.basename(ef)[:-5]; E=json.load(open(ef))
        if sorted(E['warnings'])!=R['files'][n]['codes']: bad+=1; print('✗',src,n,E['warnings'],R['files'][n]['codes'])
print('경고 코드 불일치',bad); sys.exit(1 if bad else 0)
