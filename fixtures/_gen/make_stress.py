#!/usr/bin/env python3
"""합성 스트레스 그룹(PDF 없음): 근저당 6열(열 +3), 토지 12행(행 +2), 건물 24행(행 +4). 행·열 삽입 시험용."""
import json,os
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
banks=['주식회사테스트은행','테스트농업협동조합','테스트사료주식회사','주식회사테스트캐피탈','가상오','테스트신용협동조합']
ms=[]
for i,b in enumerate(banks):
    amt=(100+i*50)*1000000; first='2025-%02d-%02d'%(i+1,5+i)
    ms.append(dict(creditor=b,creditor_id='990000-00000%02d'%i,amount=amt,debtor='가상육',first=first,files=[],notes=[],idx=i,amountK=amt//1000,
                   header='%s\n금%s천원\n채무자:가상육\n(%s)'%(b,format(amt//1000,','),first.replace('-','.'))))
land=[dict(src='stress',address='가상도 시험시 스트레스리 %d'%(i+1),category='답' if i%2 else '전',area=100.0+i,marks=[i%6,(i+1)%6] if i%3 else [0],remark='',owner='가상육') for i in range(12)]
bld=[]
for i in range(24):
    bld.append(dict(src='stress',first=True,address='가상도 시험시 스트레스리 %d 동%d'%(i+1,i+1),struct='철골구조 판넬지붕 1층',area=50.0+i,marks=[(i)%6],remark='제한 시험' if i==0 else '',owner='가상육'))
json.dump([dict(title='가상육',key=['P','가상육','111111'],files=['stress'],asof='2026.11.30.',mortgages=ms,land=land,building=bld,warnings=[],related=[])],open(os.path.join(ROOT,'groups','stress_groups.json'),'w'),ensure_ascii=False,indent=1)
print('stress ok')
