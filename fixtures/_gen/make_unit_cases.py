#!/usr/bin/env python3
"""PDF 없이 확인하는 단위 시험 벡터(fixtures/unit_cases.json). 기대값은 손으로 정했고, 참고 PoC 함수로 교차 확인한다."""
import json,os,sys,re,datetime,calendar
HERE=os.path.dirname(os.path.abspath(__file__)); ROOT=os.path.dirname(HERE)
sys.path.insert(0,os.path.join(os.path.dirname(ROOT),'reference_poc'))
from poc4_parse import kor_amount
from poc5_semantic import mortgages, parse_party
from poc6_golden import floors
U={}
U['korean_amount']=[['금이억사천만원정',240000000],['금120,000,000원',120000000],['금300,000,000',300000000],['금일천이백삼십사만오천육백원정',12345600],
  ['금삼억원정',300000000],['금구천만원정',90000000],['금1,000,000,000',1000000000],['금 이천사백만원정',24000000],['금백오십만원정',1500000]]
for t,v in U['korean_amount']: assert kor_amount(t)[0]==v,(t,kor_amount(t),v)
U['share_normalize']=[['2분의 1','1/2'],['3분의 1','1/3'],['4분의 3','3/4'],['2분의1','1/2']]
U['share_sum']=[[['1/2','1/2'],True],[['1/3','1/3','1/3'],True],[['1/3','1/3'],False],[['1/2','1/4'],False],[['3/4','1/4'],True]]
for t,v in [['2분의 1 가상일 010203-*******','1/2']]:
    pass
U['owner_party_parse']=[
 dict(text='소유자 가상일 010203-******* 가상도 시험시 예시로 1',roles=['소유자','공유자'],expect=[dict(role='소유자',name='가상일',id='010203-*******',share=None)]),
 dict(text='공유자 지분 2분의 1 가상일 010203-******* 가상도 시험시 예시로 1 공유자 지분 2분의 1 가상사 091011-******* 가상도 시험시 예시로 2',roles=['소유자','공유자'],
      expect=[dict(role='공유자',name='가상일',id='010203-*******',share='1/2'),dict(role='공유자',name='가상사',id='091011-*******',share='1/2')]),
 dict(text='소유자 주식회사테스트푸드 990000-0000100 가상도 모의군 모의읍 허구로 1',roles=['소유자','공유자'],expect=[dict(role='소유자',name='주식회사테스트푸드',id='990000-0000100',share=None)])]
for c in U['owner_party_parse']:
    got=[dict(role=p['role'],name=p['name'],id=p['id'],share=p.get('share')) for p in parse_party(c['text'],c['roles'])]; assert got==c['expect'],(got,c['expect'])
# 열람일 3개월(달력 기준: 열람일+3개월 < 실행일 이면 경고)
def warn(view,run):
    v=datetime.date.fromisoformat(view); r=datetime.date.fromisoformat(run); m=v.month+3; y=v.year+(m-1)//12; m=(m-1)%12+1
    return r>datetime.date(y,m,min(v.day,calendar.monthrange(y,m)[1]))
U['view_date_3m']=[[v,r,warn(v,r)] for v,r in [('2026-09-05','2026-12-05'),('2026-09-04','2026-12-05'),('2026-08-31','2026-12-05'),('2026-11-30','2026-12-05'),('2025-06-10','2026-12-05'),
   ('2026-05-31','2026-08-31'),('2026-05-31','2026-09-01'),('2025-11-30','2026-02-28'),('2025-11-30','2026-03-01')]]
assert [x[2] for x in U['view_date_3m']]==[False,True,True,False,True,False,True,False,True],U['view_date_3m']   # [뷰, 실행일, 경고여부]
U['floors_regex']=[
 dict(text='철골구조 판넬지붕 우사 1층 100㎡ 1층 25.5㎡ 2층 80㎡',structure='철골구조 판넬지붕 우사',floors=[['1층',100.0],['1층',25.5],['2층',80.0]]),
 dict(text='일반철골구조 판넬지붕 제1종 근린생활시설 단층 소매점 912.6㎡',structure='일반철골구조 판넬지붕 제1종 근린생활시설 단층 소매점',floors=[['단층',912.6]]),
 dict(text='철근콘크리트구조 지하1층 120.5㎡ 1층 300㎡',structure='철근콘크리트구조',floors=[['지하1층',120.5],['1층',300.0]])]
for c in U['floors_regex']:
    st,fl=floors(c['text']); assert st==c['structure'] and [list(x) for x in fl]==c['floors'],(st,fl,c)
U['cancel_targets']=[['1번근저당권설정등기말소',['1']],['1번근저당권설정,2번근저당권설정,3번근저당권설정등기말소',['1','2','3']],['2번가등기말소',['2']],['3-1번근저당권변경등기말소',['3-1']]]
for t,v in U['cancel_targets']:
    got=re.findall(r'(\d+(?:-\d+)?)번',t); assert got==v,(t,got)
U['cancel_note']='대상 번호의 부기(N-M)도 함께 말소 처리. 말소 등기 항목 자체는 말소선이 없고 출력 대상 아님'
# 전부이전 시나리오
def party(amt,cred,cid): return '채권최고액 금%s원 채무자 가상일 가상도 시험시 예시로 1 근저당권자 %s %s 가상도 시험시 중앙로 1'%(amt,cred,cid)
def row(no,purpose,party_,recv='2026년2월2일 제100호',struck=False,linked=False): return dict(no=no,purpose=purpose,recv=recv,cause='',party=party_,struck=struck,linked=linked)
chain=[row('1','근저당권설정',party('500,000,000','가상은행A','990000-0000011')),row('1-1','1번근저당권이전','근저당권자 가상은행B 990000-0000012 가상도 시험시 이전로 2','2026년5월1일 제200호'),row('1-2','1번근저당권이전','근저당권자 가상은행C 990000-0000013 가상도 시험시 이전로 3','2026년9월1일 제300호')]
U['mortgage_transfer']=[
 dict(name='전부이전 1회',rows=chain[:2],expect=dict(creditor='가상은행B',amount=500000000,settle='2026-02-02',history=['가상은행A'])),
 dict(name='전부이전 2회(A→B→C=C)',rows=chain,expect=dict(creditor='가상은행C',amount=500000000,settle='2026-02-02',history=['가상은행A','가상은행B'])),
 dict(name='이전 부기에 말소선',rows=[chain[0],dict(chain[1],struck=True)],expect=dict(creditor='가상은행A',amount=500000000,settle='2026-02-02',history=[])),
 dict(name='이전 부기가 말소 등기로 연결',rows=[chain[0],dict(chain[1],linked=True)],expect=dict(creditor='가상은행A',amount=500000000,settle='2026-02-02',history=[])),
 dict(name='이전 + 최고액 변경',rows=chain[:2]+[row('1-3','1번근저당권변경','채권최고액 금600,000,000','2026년10월1일 제400호')],expect=dict(creditor='가상은행B',amount=600000000,settle='2026-02-02',history=['가상은행A'])),
 dict(name='일부이전(열 분리 없음, 검토)',rows=[chain[0],row('1-1','1번근저당권일부이전','변제액 금100,000,000원 근저당권자 가상은행B 990000-0000012 가상도 시험시 이전로 2','2026년5월1일 제200호')],expect=dict(creditor='가상은행A',amount=500000000,settle='2026-02-02',history=[],partial_transfer='가상은행B')),
 dict(name='신 권리자 판독 실패 → 검토',rows=[chain[0],row('1-1','1번근저당권이전','근저당권자','2026년5월1일 제200호')],expect=dict(creditor='가상은행A',amount=500000000,settle='2026-02-02',history=[],review=True))]
for c in U['mortgage_transfer']:
    o=dict(sections={'을구':dict(rows=[dict(no=r['no'],purpose=r['purpose'],recv=r['recv'],cause=r['cause'],party=r['party'],struck=r['struck'],linked=r['linked'],partial=False) for r in c['rows']])})
    m=mortgages(o)[0]; e=c['expect']
    assert m['creditor']==e['creditor'] and m['amount']==e['amount'] and m['settle']==e['settle'],(c['name'],m)
    assert [h['creditor'] for h in m.get('creditor_history',[])]==e['history'],(c['name'],m)
    if e.get('partial_transfer'): assert m.get('partial_transfer')==e['partial_transfer']
    if e.get('review'): assert m.get('review')
U['owner_key']=[
 dict(a=dict(name='가상일',id='010203-*******',is_corp=False),b=dict(name='가 상 일',id='010203-*******',is_corp=False),same=True,why='공백 제거 후 동일 성명 + 생년월일'),
 dict(a=dict(name='가상일',id='010203-*******',is_corp=False),b=dict(name='가상일',id='990101-*******',is_corp=False),same=False,why='동명이인: 성명 같고 생년월일 다름'),
 dict(a=dict(name='주식회사테스트푸드',id='990000-0000100',is_corp=True),b=dict(name='주식회사테스트푸즈',id='990000-0000100',is_corp=True),same=True,why='법인: 법인등록번호 키, 상호변경 무관'),
 dict(a=dict(name='가상일',id='010203-*******',is_corp=False),b=dict(name='가상이',id='010203-*******',is_corp=False),same=False,why='성명 다르고 앞 6자리 같음: 자동 병합 금지(검토 필요, W15)')]
U['parcel_to_api']=[
 dict(address='가상도 시험시 연습면 연습리 12-3',bun='0012',ji='0003',platGbCd='0'),
 dict(address='가상도 시험시 연습면 연습리 산 12-1',bun='0012',ji='0001',platGbCd='1'),
 dict(address='가상도 시험시 연습면 연습리 45',bun='0045',ji='0000',platGbCd='0'),
 dict(address='가상도 시험시 연습면 연습리 7-12',bun='0007',ji='0012',platGbCd='0')]
U['legal_dong_code']=dict(
    note='10자리 법정동코드 → sigunguCd=앞5, bjdongCd=뒤5. 코드표는 data/bjd_codes.json 에 내장(국토교통부 전국 법정동, 15063424, 기준일 2026-06-30, 현존만). 매칭 규칙은 fixtures/_gen/bjd_match.py.',
    split=dict(code='1111010100',sigunguCd='11110',bjdongCd='10100'),
)
# 공개 행정구역명(개인정보 아님). 정답 코드는 내장 표·verify_bjd.py 와 같아야 한다.
U['address_to_bjd']=[
    dict(address='서울특별시 종로구 청운동', code='1111010100'),
    dict(address='서울시 종로구 청운동 1', code='1111010100'),
    dict(address='부산광역시 중구 대창동1가', code='2611010200'),
    dict(address='강원도 춘천시 봉의동', code='5111010100'),
    dict(address='전라북도 전주시 완산구 중앙동1가', code='5211110100'),
    dict(address='광주광역시 광산구 수완동', code='1233011400'),
    dict(address='전라남도 목포시 용당동', code='1211010100'),
    dict(address='세종특별자치시 반곡동', code='3611010100'),
    dict(address='세종시 반곡동', code='3611010100'),
    dict(address='제주도 제주시 이도일동', code='5011010300'),
    dict(address='경기도 수원시 영통구 영통동', code='4111710500'),
    dict(address='경기도 수원시 영통동', code='4111710500'),
    dict(address='경기도 화성시 향남읍 발안리 12-3', code='4159125322'),
    dict(address='경기도 광주시 경안동', code='4161010100'),
    dict(address='광주시 경안동', code='4161010100'),
    dict(address='광주 광산구 수완동', code='1233011400'),
    dict(address='가상도 시험시 연습면 연습리 12', code=None, warning='W23'),
    dict(address='경기도 화성시 향남읍', code=None, warning='W23', reason='ri_required'),
]
U['use_apr_day']=[['20180105','2018'],['19991231','1999'],['','']]
U['mortgage_header']=dict(creditor='주식회사테스트은행',amountK=300000,debtor='가상일',first='2026-03-05',expect='주식회사테스트은행\n금300,000천원\n채무자:가상일\n(2026.03.05)')
json.dump(U,open(os.path.join(ROOT,'unit_cases.json'),'w'),ensure_ascii=False,indent=1); print('unit cases ok',list(U))
