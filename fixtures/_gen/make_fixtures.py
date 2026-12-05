#!/usr/bin/env python3
"""합성 등기부 PDF 8종 + 정답(expected/*.json) 생성. 모든 이름·번호·지번은 가짜.
정답은 이 파일의 명세(spec)에서 직접 만든다 → 파서와 독립(파서 검증용 ground truth)."""
import json,os,sys
sys.path.insert(0,os.path.dirname(__file__))
from pdfkit import *
HERE=os.path.dirname(os.path.abspath(__file__)); ROOT=os.path.dirname(HERE)
PDF=os.path.join(ROOT,'pdf'); EXP=os.path.join(ROOT,'expected'); os.makedirs(PDF,exist_ok=True); os.makedirs(EXP,exist_ok=True)

# ---- 가짜 인물/법인 ----
A=('가상일','010203-*******'); B=('가상이','040506-*******'); C=('가상삼','070809-*******')
D=('가상사','091011-*******'); O=('가상오','080808-*******'); P1=('시험갑','500505-*******'); P2=('시험을','350101-*******')
BANK=('주식회사테스트은행','990000-0000001'); COOP=('테스트농업협동조합','990000-0000002'); FEED=('테스트사료주식회사','990000-0000003')
CAP=('주식회사테스트캐피탈','990000-0000004'); FOOD=('주식회사테스트푸드','990000-0000100'); FOOD2='주식회사테스트푸즈'
HDR_GAP=[(0,'순위번호',0),(1,'등 기 목 적',0),(2,'접 수',0),(3,'등 기 원 인',0),(4,'권리자 및 기타사항',0)]
HDR_LAND=[(0,'표시번호',0),(1,'접 수',0),(2,'소 재 지 번',0),(3,'지 목',0),(4,'면 적',0),(5,'등기원인 및 기타사항',0)]
HDR_BLD=[(0,'표시번호',0),(1,'접 수',0),(2,'소재지번 및 건물번호',0),(3,'건 물 내 역',0),(4,'등기원인 및 기타사항',0)]
HDR_LIST=[(0,'일련번호',0),(1,'부동산에 관한 권리의 표시',0),(2,'관할등기소명',0),(3,'순위번호',0),(4,'생성원인',1),(5,'변경/소멸',1)]
def wrapw(t,w=172):
    out=[];cur=''
    for ch in t:
        if tl(cur+ch)>w:
            out.append(cur.rstrip()); cur=ch.lstrip() if ch==' ' else ch
        else: cur+=ch
    if cur: out.append(cur)
    return out
def d8(y,m,d): return '%04d년%d월%d일'%(y,m,d)
def iso(y,m,d): return '%04d-%02d-%02d'%(y,m,d)
def G(no,purpose,recv,cause,party,strike=None,partial=None): return Row([[no],purpose,recv,cause,party],strike,partial)
def recv(y,m,d,n): return [d8(y,m,d),'제%d호'%n]
def cause(y,m,d,*t): return [d8(y,m,d)]+list(t)
def owner_lines(name,idn,addr,role='소유자',share=None):
    L=[]
    if share: L.append('%s 지분 %s'%(role,share))
    else: L.append('%s %s'%(role,name)) if False else None
    return L
def person(name,idn,addr,role='소유자',share=None):
    if share: return ['%s 지분 %s'%(role,share),'%s %s'%(name,idn),addr]
    return ['%s %s'%(role,name),idn,addr]
def mort(amount_txt,debtor,addr,cred,cid,caddr,listno=None,coll=None):
    L=['채권최고액 '+amount_txt,'채무자 '+debtor,addr,'근저당권자 '+cred,cid,caddr]
    if listno: L.append('공동담보목록 제%s호'%listno)
    if coll: L+=coll
    return L
def M(no,settle,amount,debtor,cred,cid,list_no=None,notes=None,hist=None,debtor_current=None):
    return dict(no=no,settle=settle,amount=amount,debtor=debtor,debtor_current=debtor_current or debtor,creditor=cred,creditor_id=cid,list_no=list_no,notes=notes or [],creditor_history=hist or [])
def wrap9(t,w=54):
    out=[];cur=''
    for ch in t:
        if tl(cur+ch,9)>w: out.append(cur); cur=ch
        else: cur+=ch
    if cur: out.append(cur)
    return out
def sum_row(no,purpose,rv,main,target): return [[no],purpose,rv,main,[x for t in target for x in wrap9(t)]]

FIX={}   # name -> expected dict

def finish(doc,name,exp):
    exp.setdefault('gap_limit_purposes',[])
    doc.finish(os.path.join(PDF,name+'.pdf')); exp['file']=name+'.pdf'
    json.dump(exp,open(os.path.join(EXP,name+'.json'),'w'),ensure_ascii=False,indent=1); FIX[name]=exp

def base_exp(typ,title_line,view,**kw):
    e=dict(type=typ,title_line=title_line,view_dates=[view],producer=None,pages=None); e.update(kw); return e

# ======================= F01: 토지, 벡터 말소선, 주소변경 부분선, 한글 금액, 최고액변경, 공동담보목록 =======================
def f01():
    T='[토지] 가상도 시험시 연습면 연습리 12'
    d=Doc('토지',T,'2026년 11월 20일 08시15분30초','9901-2026-000101')
    d.band('표 제 부','토지의 표시')
    d.table('land',HDR_LAND,[
        Row([['1'],[d8(2005,3,2)],['가상도 시험군 연습면','연습리 12'],['잡종지'],['840㎡'],[]],strike='full'),
        Row([['2'],[d8(2012,6,1)],['가상도 시험시 연습면','연습리 12'],['목장용지'],['826㎡'],['분할로 인하여','목장용지']]),])
    d.band('갑 구','소유권에 관한 사항')
    d.table('gap',HDR_GAP,[
        G('1',['소유권이전'],recv(2010,4,1,1001),cause(2010,3,30,'매매'),person(*P1,'가상도 시험시 예시로 3')),
        G('2',['소유권이전'],recv(2026,1,10,300),cause(2026,1,5,'매매'),person(*A,'가상도 시험시 예시로 1')+['매매목록 제2026-10호'],partial={4:[2]}),
        G('2-1',['2번등기명의인','표시변경'],recv(2026,5,2,1500),cause(2026,4,30,'주소변경'),['소유자 가상일의 주소','가상도 시험시 예시로 9']),
        G('3',['가압류'],recv(2026,8,10,5000),cause(2026,8,9,'서울법원의','가압류결정'),['청구금액 금30,000,000원','채권자 '+BANK[0],BANK[1]]),
    ])
    d.band('을 구','소유권 이외의 권리에 관한 사항')
    d.table('gap',[(0,'순위번호',0),(1,'등 기 목 적',0),(2,'접 수',0),(3,'등 기 원 인',0),(4,'권리자 및 기타사항',0)],[
        G('1',['근저당권설정'],recv(2026,1,12,311),cause(2026,1,12,'설정계약'),mort('금120,000,000원',A[0],'가상도 시험시 예시로 1',COOP[0],COOP[1],'가상도 시험군 농협로 2','2026-50'),strike='full'),
        G('2',['1번근저당권설정등기','말소'],recv(2026,3,3,900),cause(2026,3,3,'해지'),[]),
        G('3',['근저당권설정'],recv(2026,3,5,1011),cause(2026,3,5,'설정계약'),mort('금이억사천만원정',A[0],'가상도 시험시 예시로 1',BANK[0],BANK[1],'가상도 시험시 중앙로 1','2026-100')),
        G('3-1',['3번근저당권변경'],recv(2026,6,20,2000),cause(2026,6,19,'변경계약'),['채권최고액 금300,000,000']),
        G('4',['근저당권설정'],recv(2026,9,1,3000),cause(2026,9,1,'설정계약'),mort('금500,000,000원',A[0],'가상도 시험시 예시로 1',FEED[0],FEED[1],'가상도 시험시 사료로 7')),
    ])
    d.endmark()
    # 공동담보목록
    def lrow(no,txt,rank,gen,gone=None): return Row([[str(no)],wrapw(txt),['시험지방법원','시험등기소'],[str(rank)],gen,gone or []])
    d.band('공동담보목록')
    d.oneline('목록번호 2026-50',x=X0+6)
    d.table('list',HDR_LIST,[
        lrow(1,'[토지] 가상도 시험시 연습면 연습리 12',1,['2026년1월12일','제311호'],['2026년3월3일','제900호','말소']),
        lrow(2,'[토지] 가상도 시험시 연습면 연습리 13',1,['2026년1월12일','제311호'],['2026년3월3일','제900호','말소']),],hh=34.0)
    d.oneline('목록번호 2026-100',x=X0+6)
    d.table('list',HDR_LIST,[
        lrow(1,'[토지] 가상도 시험시 연습면 연습리 12',3,['2026년3월5일','제1011호']),
        lrow(2,'[토지] 가상도 시험시 연습면 연습리 12-1',3,['2026년3월5일','제1011호']),
        lrow(3,'[토지] 가상도 시험시 연습면 연습리 13',3,['2026년3월5일','제1011호'],['2026년8월1일','제4000호','일부포기']),
        lrow(4,'[건물] 가상도 시험시 연습면 연습리 12 가동',3,['2026년3월5일','제1011호']),],hh=34.0)
    d.endmark()
    d.summary_page('2026년 11월 30일 오전 8시40분18초',
        [(A[0],'소유자',A[1],'단독소유','가상도 시험시 예시로 9','2')],
        [sum_row('3',['가압류'],['2026년8월10일','제5000호'],['채권자 '+BANK[0],'청구금액 금30,000,000원'],[A[0]])],
        [sum_row('3',['근저당권설정'],['2026년3월5일','제1011호'],['채권최고액 금240,000,000원','근저당권자 '+BANK[0]],[A[0]]),
         sum_row('3-1',['3번근저당권변경'],['2026년6월20일','제2000호'],['채권최고액 금300,000,000'],[A[0]]),
         sum_row('4',['근저당권설정'],['2026년9월1일','제3000호'],['채권최고액 금500,000,000원','근저당권자 '+FEED[0]],[A[0]])])
    e=base_exp('토지',T,'2026.11.20.',
      owner_auto=[dict(name=A[0],id=A[1],role='소유자',share=None,current_name=A[0],is_corp=False)],
      owner_summary=[dict(name=A[0],role='소유자',id=A[1],share='단독소유',addr='가상도 시험시 예시로 9',rank='2')],
      properties=[dict(kind='land',address='가상도 시험시 연습면 연습리 12',category='목장용지',area=826.0,title_no='2',title_rows=2,title_struck=['1'])],
      mortgages_valid=[M('3','2026-03-05',300000000,A[0],BANK[0],BANK[1],'2026-100',['최고액변경 240000000→300000000 (부기 3-1)']),
                       M('4','2026-09-01',500000000,A[0],FEED[0],FEED[1])],
      excluded=['1'],
      gap_limits=['2-1','3'],gap_limit_purposes=['가압류'],
      strike_audit=[('갑구','1',False,False,False),('갑구','2',False,False,True),('갑구','2-1',False,False,False),('갑구','3',False,False,False),
                    ('을구','1',True,True,False),('을구','2',False,False,False),('을구','3',False,False,False),('을구','3-1',False,False,False),('을구','4',False,False,False)],
      summary_sets={'1':['3'],'2':['3','3-1','4']},
      derived_extra_not_in_summary={'갑구':['2-1']},
      lists={'2026-50':dict(rows=2,active=0,match=[['1','소멸']],active_texts=[]),'2026-100':dict(rows=4,active=3,match=[['1','유효']],active_texts=['[토지]가상도시험시연습면연습리12','[토지]가상도시험시연습면연습리12-1','[건물]가상도시험시연습면연습리12가동'])},
      name_changes={},
      warnings=['W07','W16','W21'],
      note='쪽 걸침(을구 1번·공동담보목록 행) / 벡터 말소선(빨강 0.55pt) / 갑구 소유권 주소줄 부분선+주소변경 부기 / 한글 금액 / 최고액변경 부기 / 당사형 근저당(테스트사료) 일반 취급 / 목록 2026-100: 제출 PDF(연습리 12)가 유효 행으로 존재, 12-1·13·가동은 미제출 → W07')
    finish(d,'F01_토지_벡터말소',e)

# ======================= F02: 건물, 같은 층 2행(면적 2줄), 쪽 걸침, 공동담보 문구 =======================
def f02():
    T='[건물] 가상도 시험군 시험읍 샘플리 77-1 가동'
    d=Doc('건물',T,'2026년 11월 28일 14시02분11초','9901-2026-000102')
    d.band('표 제 부','건물의 표시')
    d.table('bld',HDR_BLD,[Row([['1'],[d8(2026,2,2)],['가상도 시험군 시험읍','샘플리 77-1 가동','[도로명주소]','가상도 시험군 시험읍','시험로 5'],
        ['철골구조 판넬지붕','우사','1층 100㎡','1층 25.5㎡','2층 80㎡'],['건축물대장등본에','의하여 등기']])])
    d.band('갑 구','소유권에 관한 사항')
    d.table('gap',HDR_GAP,[G('1',['소유권보존'],recv(2026,2,2,500),[],person(*B,'가상도 시험군 시험읍 시험로 15'))])
    d.skip_to(628)
    d.band('을 구','소유권 이외의 권리에 관한 사항')
    d.table('gap',HDR_GAP,[G('1',['근저당권설정'],recv(2026,2,20,700),cause(2026,2,20,'설정계약'),
        mort('금130,000,000원',B[0],'가상도 시험군 시험읍 시험로 15',COOP[0],COOP[1],'가상도 시험군 농협로 2',None,
             ['공동담보','토지 가상도 시험군 시험읍','샘플리 77-1'])) ])
    d.endmark()
    d.summary_page('2026년 11월 30일 오전 9시01분02초',
        [(B[0],'소유자',B[1],'단독소유','가상도 시험군 시험읍 시험로 15','1')],[],
        [sum_row('1',['근저당권설정'],['2026년2월20일','제700호'],['채권최고액 금130,000,000원','근저당권자 '+COOP[0]],[B[0]])])
    e=base_exp('건물',T,'2026.11.28.',
      owner_auto=[dict(name=B[0],id=B[1],role='소유자',share=None,current_name=B[0],is_corp=False)],
      owner_summary=[dict(name=B[0],role='소유자',id=B[1],share='단독소유',addr='가상도 시험군 시험읍 시험로 15',rank='1')],
      properties=[dict(kind='building',address='가상도 시험군 시험읍 샘플리 77-1 가동',structure='철골구조 판넬지붕 우사',floors=[['1층',100.0],['1층',25.5],['2층',80.0]])],
      mortgages_valid=[M('1','2026-02-20',130000000,B[0],COOP[0],COOP[1])],excluded=[],gap_limits=[],
      strike_audit=[('갑구','1',False,False,False),('을구','1',False,False,False)],
      summary_sets={'1':[],'2':['1']},derived_extra_not_in_summary={},lists={},name_changes={},
      warnings=['W07'] if False else [],
      note='같은 층(1층) 면적 2줄 → 행 2개 / 을구 1번 항목이 쪽 경계에서 갈라짐(2쪽 이어짐) / 공동담보 문구형(목록 번호 없음)')
    finish(d,'F02_건물_같은층2행_쪽걸침',e)

# ======================= F03: 집합건물, 4분할 표제부, 가등기+말소 등기, 개인 채권자, 제한(경매) =======================
def f03():
    T='[집합건물] 가상도 시험시 견본구 모의동 500 테스트아파트 제101동 제5층 제502호'
    d=Doc('집합건물',T,'2026년 10월 15일 10시20분00초','9901-2026-000103')
    d.band('표 제 부','1동의 건물의 표시')
    d.table('bld',HDR_BLD,[Row([['1'],[d8(2024,4,2)],['가상도 시험시 견본구','모의동 500','테스트아파트 제101동','[도로명주소]','가상도 시험시 견본로 9'],
        ['철근콘크리트구조','(철근)콘크리트지붕 10층','공동주택(아파트)','1층 300.5㎡','2층 400㎡','3층 400㎡'],['도시및주거환경정비사업','시행으로 인하여 등기']])])
    d.subline('대지권의 목적인 토지의 표시')
    d.table('site',[(0,'표시번호',0),(1,'소 재 지 번',0),(2,'지 목',0),(3,'면 적',0),(4,'등기원인 및 기타사항',0)],
        [Row([['1'],['가상도 시험시 견본구 모의동 500'],['대'],['12345.6㎡'],['2024년3월8일 분할'] ])])
    d.band('표 제 부','전유부분의 건물의 표시')
    d.table('bld',[(0,'표시번호',0),(1,'접 수',0),(2,'건 물 번 호',0),(3,'건 물 내 역',0),(4,'등기원인 및 기타사항',0)],
        [Row([['1'],[d8(2024,4,2)],['제5층 제502호'],['철근콘크리트구조','59.97㎡'],[]])])
    d.subline('대지권의 표시')
    d.table('right',[(0,'표시번호',0),(1,'대지권종류',0),(2,'대지권비율',0),(3,'등기원인 및 기타사항',0)],
        [Row([['1'],['1 소유권대지권'],['12345.6분의','23.4567'],['2024년3월8일 대지권','2024년4월2일 등기']])])
    d.band('갑 구','소유권에 관한 사항')
    d.table('gap',HDR_GAP,[
        G('1',['소유권보존'],recv(2024,4,2,800),[],person(*C,'가상도 시험시 견본구 견본로 9')),
        G('2',['소유권이전청구권','가등기'],recv(2025,1,7,100),cause(2025,1,6,'매매예약'),['가등기권자 '+P2[0],P2[1],'가상도 시험시 예시로 7'],strike='full'),
        G('3',['2번가등기말소'],recv(2025,9,9,4000),cause(2025,9,8,'해제'),[]),
        G('4',['강제경매개시결정'],recv(2026,6,1,3300),cause(2026,6,1,'서울법원의','경매개시결정'),['청구금액 금80,000,000원','채권자 '+FEED[0],FEED[1]]),
    ])
    d.band('을 구','소유권 이외의 권리에 관한 사항')
    d.table('gap',HDR_GAP,[
        G('1',['근저당권설정'],recv(2024,5,3,900),cause(2024,5,3,'설정계약'),mort('금100,000,000원',C[0],'가상도 시험시 견본구 견본로 9',BANK[0],BANK[1],'가상도 시험시 중앙로 1')),
        G('2',['근저당권설정'],recv(2025,3,3,1200),cause(2025,3,3,'설정계약'),mort('금50,000,000원',C[0],'가상도 시험시 견본구 견본로 9',O[0],O[1],'가상도 시험시 예시로 8')),
        G('2-1',['2번근저당권가처분'],recv(2026,2,2,200),cause(2026,2,1,'가처분결정'),['피보전권리 금50,000,000원']),
    ])
    d.endmark()
    d.summary_page('2026년 11월 30일 오전 9시11분12초',
        [(C[0],'소유자',C[1],'단독소유','가상도 시험시 견본구 견본로 9','1')],
        [sum_row('4',['강제경매개시결정'],['2026년6월1일','제3300호'],['채권자 '+FEED[0],'청구금액 금80,000,000원'],[C[0]])],
        [sum_row('1',['근저당권설정'],['2024년5월3일','제900호'],['채권최고액 금100,000,000원','근저당권자 '+BANK[0]],[C[0]]),
         sum_row('2',['근저당권설정'],['2025년3월3일','제1200호'],['채권최고액 금50,000,000원','근저당권자 '+O[0]],[C[0]]),
         sum_row('2-1',['2번근저당권가처분'],['2026년2월2일','제200호'],['피보전권리 금50,000,000원'],[C[0]])])
    e=base_exp('집합건물',T,'2026.10.15.',
      owner_auto=[dict(name=C[0],id=C[1],role='소유자',share=None,current_name=C[0],is_corp=False)],
      owner_summary=[dict(name=C[0],role='소유자',id=C[1],share='단독소유',addr='가상도 시험시 견본구 견본로 9',rank='1')],
      properties=[dict(kind='unit',address='가상도 시험시 견본구 모의동 500 테스트아파트 제101동 제5층 제502호',structure='철근콘크리트구조',area=59.97,bldg_structure='철근콘크리트구조 (철근)콘크리트지붕 10층 공동주택(아파트)',site_right='12345.6분의 23.4567')],
      mortgages_valid=[M('1','2024-05-03',100000000,C[0],BANK[0],BANK[1]),M('2','2025-03-03',50000000,C[0],O[0],O[1])],excluded=[],
      gap_limits=['4'],gap_limit_purposes=['강제경매개시결정'],
      strike_audit=[('갑구','1',False,False,False),('갑구','2',True,True,False),('갑구','3',False,False,False),('갑구','4',False,False,False),
                    ('을구','1',False,False,False),('을구','2',False,False,False),('을구','2-1',False,False,False)],
      summary_sets={'1':['4'],'2':['1','2','2-1']},derived_extra_not_in_summary={},lists={},name_changes={},warnings=[],
      note='집합건물 4분할 표제부(1동/대지권 토지/전유부분/대지권) / 가등기(벡터 말소선)+말소 등기 / 개인 근저당권자 / 강제경매개시결정 / 가처분 부기')
    finish(d,'F03_집합건물_가등기말소',e)

# ======================= F04: 토지, 공유(2인, 1/2씩), 요약면 최종지분 =======================
def f04():
    T='[토지] 가상도 시험시 연습면 연습리 45-2'
    d=Doc('토지',T,'2026년 11월 22일 09시00분00초','9901-2026-000104')
    d.band('표 제 부','토지의 표시')
    d.table('land',HDR_LAND,[Row([['1'],[d8(2001,1,2)],['가상도 시험시 연습면','연습리 45-2'],['전'],['1,500㎡'],[]])])
    d.band('갑 구','소유권에 관한 사항')
    d.table('gap',HDR_GAP,[G('1',['소유권이전'],recv(2026,5,2,100),cause(2026,4,30,'매매'),
        person(*A,'가상도 시험시 예시로 1','공유자','2분의 1')+person(*D,'가상도 시험시 예시로 2','공유자','2분의 1'))])
    d.band('을 구','소유권 이외의 권리에 관한 사항')
    d.table('gap',HDR_GAP,[G('1',['근저당권설정'],recv(2026,6,2,610),cause(2026,6,2,'설정계약'),
        mort('금150,000,000원',A[0],'가상도 시험시 예시로 1',BANK[0],BANK[1],'가상도 시험시 중앙로 1'))])
    d.endmark()
    d.summary_page('2026년 11월 30일 오전 9시31분02초',
        [(A[0],'공유자',A[1],'2분의 1','가상도 시험시 예시로 1','1'),(D[0],'공유자',D[1],'2분의 1','가상도 시험시 예시로 2','1')],[],
        [sum_row('1',['근저당권설정'],['2026년6월2일','제610호'],['채권최고액 금150,000,000원','근저당권자 '+BANK[0]],[A[0]])])
    e=base_exp('토지',T,'2026.11.22.',
      owner_auto=[dict(name=A[0],id=A[1],role='공유자',share='1/2',current_name=A[0],is_corp=False),dict(name=D[0],id=D[1],role='공유자',share='1/2',current_name=D[0],is_corp=False)],
      owner_summary=[dict(name=A[0],role='공유자',id=A[1],share='2분의 1',addr='가상도 시험시 예시로 1',rank='1'),dict(name=D[0],role='공유자',id=D[1],share='2분의 1',addr='가상도 시험시 예시로 2',rank='1')],
      properties=[dict(kind='land',address='가상도 시험시 연습면 연습리 45-2',category='전',area=1500.0,title_no='1',title_rows=1,title_struck=[])],
      mortgages_valid=[M('1','2026-06-02',150000000,A[0],BANK[0],BANK[1])],excluded=[],gap_limits=[],
      strike_audit=[('갑구','1',False,False,False),('을구','1',False,False,False)],
      summary_sets={'1':[],'2':['1']},derived_extra_not_in_summary={},lists={},name_changes={},warnings=['W21'],
      note='공유 소유 2인(공유자 지분 2분의 1씩) → 시트 소유자 칸 `가상일(1/2), 가상사(1/2)`. 기본 coOwnerAssign=set: 같은 소유자 집합만 한 시트, 단독 소유 시트(가상일)와는 합치지 않고 W21')
    finish(d,'F04_토지_공유2인',e)

# ======================= F05: 토지, 근저당 전부이전(부기) + 공동담보목록 (건물 F06과 같은 근저당) =======================
def f05():
    T='[토지] 가상도 샘플군 예시면 가공리 8'
    d=Doc('토지',T,'2026년 11월 25일 11시11분11초','9901-2026-000105')
    d.band('표 제 부','토지의 표시')
    d.table('land',HDR_LAND,[Row([['1'],[d8(2010,1,2)],['가상도 샘플군 예시면','가공리 8'],['대'],['700㎡'],[]])])
    d.band('갑 구','소유권에 관한 사항')
    d.table('gap',HDR_GAP,[G('1',['소유권이전'],recv(2026,1,5,50),cause(2026,1,3,'매매'),person(*C,'가상도 샘플군 예시면 가공로 3'))])
    d.band('을 구','소유권 이외의 권리에 관한 사항')
    d.table('gap',HDR_GAP,[
        G('1',['근저당권설정'],recv(2026,2,2,210),cause(2026,2,2,'설정계약'),
          mort('금500,000,000원',C[0],'가상도 샘플군 예시면 가공로 3',BANK[0],BANK[1],'가상도 시험시 중앙로 1','2026-200'),partial={4:[3,4,5]}),
        G('1-1',['1번근저당권이전'],recv(2026,8,20,5000),cause(2026,8,18,'확정채권양도'),
          ['근저당권자 '+CAP[0],CAP[1],'가상도 시험시 캐피탈로 4']),
    ])
    d.endmark()
    d.band('공동담보목록')
    d.oneline('목록번호 2026-200',x=X0+6)
    def lrow(no,txt,rank,gen,gone=None): return Row([[str(no)],wrapw(txt),['시험지방법원','샘플등기소'],[str(rank)],gen,gone or []])
    d.table('list',HDR_LIST,[lrow(1,'[토지] 가상도 샘플군 예시면 가공리 8',1,['2026년2월2일','제210호']),
        lrow(2,'[건물] 가상도 샘플군 예시면 가공리 8 에이동',1,['2026년2월2일','제210호'])],hh=34.0)
    d.endmark()
    d.summary_page('2026년 11월 30일 오전 9시41분02초',
        [(C[0],'소유자',C[1],'단독소유','가상도 샘플군 예시면 가공로 3','1')],[],
        [sum_row('1',['근저당권설정'],['2026년2월2일','제210호'],['채권최고액 금500,000,000원','근저당권자 '+BANK[0]],[C[0]]),
         sum_row('1-1',['1번근저당권이전'],['2026년8월20일','제5000호'],['근저당권자 '+CAP[0]],[C[0]])])
    e=base_exp('토지',T,'2026.11.25.',
      owner_auto=[dict(name=C[0],id=C[1],role='소유자',share=None,current_name=C[0],is_corp=False)],
      owner_summary=[dict(name=C[0],role='소유자',id=C[1],share='단독소유',addr='가상도 샘플군 예시면 가공로 3',rank='1')],
      properties=[dict(kind='land',address='가상도 샘플군 예시면 가공리 8',category='대',area=700.0,title_no='1',title_rows=1,title_struck=[])],
      mortgages_valid=[M('1','2026-02-02',500000000,C[0],CAP[0],CAP[1],'2026-200',['근저당권 전부이전(부기 1-1): 현재 채권자 반영'],
                         [dict(creditor=BANK[0],creditor_id=BANK[1],transfer_no='1-1',transfer_date='2026-08-20')])],
      excluded=[],gap_limits=[],
      strike_audit=[('갑구','1',False,False,False),('을구','1',False,False,True),('을구','1-1',False,False,False)],
      summary_sets={'1':[],'2':['1','1-1']},derived_extra_not_in_summary={},
      lists={'2026-200':dict(rows=2,active=2,match=[['1','유효']],active_texts=['[토지]가상도샘플군예시면가공리8','[건물]가상도샘플군예시면가공리8에이동'])},name_changes={},warnings=['W22'],
      note='전부이전 부기(1-1): 현재 채권자=캐피탈, 헤더 일자=최초 설정일(2026.02.02) / 원 근저당 줄 일부(권리자 칸 3줄)에 부분선 → 말소 아님')
    finish(d,'F05_토지_근저당전부이전',e)

# ======================= F06: 건물, 같은 근저당(이전 부기 미반영) — F05와 통일 대상 =======================
def f06():
    T='[건물] 가상도 샘플군 예시면 가공리 8 에이동'
    d=Doc('건물',T,'2026년 9월 30일 16시00분00초','9901-2026-000106')
    d.band('표 제 부','건물의 표시')
    d.table('bld',HDR_BLD,[Row([['1'],[d8(2012,3,3)],['가상도 샘플군 예시면','가공리 8 에이동','[도로명주소]','가상도 샘플군 예시면','가공로 3'],
        ['일반철골구조 판넬지붕','창고','1층 250㎡'],[]])])
    d.band('갑 구','소유권에 관한 사항')
    d.table('gap',HDR_GAP,[G('1',['소유권보존'],recv(2012,3,3,70),[],person(*C,'가상도 샘플군 예시면 가공로 3'))])
    d.band('을 구','소유권 이외의 권리에 관한 사항')
    d.table('gap',HDR_GAP,[G('1',['근저당권설정'],recv(2026,2,2,210),cause(2026,2,2,'설정계약'),
        mort('금500,000,000원',C[0],'가상도 샘플군 예시면 가공로 3',BANK[0],BANK[1],'가상도 시험시 중앙로 1','2026-200')),
        G('2',['근저당권설정'],recv(2026,5,5,2500),cause(2026,5,5,'설정계약'),
        mort('금80,000,000원',C[0],'가상도 샘플군 예시면 가공로 3',COOP[0],COOP[1],'가상도 시험군 농협로 2'))])
    d.endmark()
    d.band('공동담보목록')
    d.oneline('목록번호 2026-200',x=X0+6)
    def lrow(no,txt,rank,gen,gone=None): return Row([[str(no)],wrapw(txt),['시험지방법원','샘플등기소'],[str(rank)],gen,gone or []])
    d.table('list',HDR_LIST,[lrow(1,'[토지] 가상도 샘플군 예시면 가공리 8',1,['2026년2월2일','제210호']),
        lrow(2,'[건물] 가상도 샘플군 예시면 가공리 8 에이동',1,['2026년2월2일','제210호'])],hh=34.0)
    d.endmark()
    d.summary_page('2026년 11월 30일 오전 9시51분02초',
        [(C[0],'소유자',C[1],'단독소유','가상도 샘플군 예시면 가공로 3','1')],[],
        [sum_row('1',['근저당권설정'],['2026년2월2일','제210호'],['채권최고액 금500,000,000원','근저당권자 '+BANK[0]],[C[0]]),
         sum_row('2',['근저당권설정'],['2026년5월5일','제2500호'],['채권최고액 금80,000,000원','근저당권자 '+COOP[0]],[C[0]])])
    e=base_exp('건물',T,'2026.09.30.',
      owner_auto=[dict(name=C[0],id=C[1],role='소유자',share=None,current_name=C[0],is_corp=False)],
      owner_summary=[dict(name=C[0],role='소유자',id=C[1],share='단독소유',addr='가상도 샘플군 예시면 가공로 3',rank='1')],
      properties=[dict(kind='building',address='가상도 샘플군 예시면 가공리 8 에이동',structure='일반철골구조 판넬지붕 창고',floors=[['1층',250.0]])],
      mortgages_valid=[M('1','2026-02-02',500000000,C[0],BANK[0],BANK[1],'2026-200'),M('2','2026-05-05',80000000,C[0],COOP[0],COOP[1])],excluded=[],gap_limits=[],
      strike_audit=[('갑구','1',False,False,False),('을구','1',False,False,False),('을구','2',False,False,False)],
      summary_sets={'1':[],'2':['1','2']},derived_extra_not_in_summary={},
      lists={'2026-200':dict(rows=2,active=2,match=[['2','유효']],active_texts=['[토지]가상도샘플군예시면가공리8','[건물]가상도샘플군예시면가공리8에이동'])},name_changes={},warnings=['W22'],
      note='F05와 같은 근저당(목록번호 2026-200). 이 PDF에는 이전 부기가 없음(구 채권자 표기) → 그룹에서 공동담보목록 번호를 보조 키로 F05의 현 채권자(캐피탈)로 통일, 열 1개(W22). 을구 2번은 별도 근저당(목록 없음) → 가상삼 시트가 근저당 4열이 되어 열 삽입 1개 시험')
    finish(d,'F06_건물_이전미반영',e)

# ======================= F07: 건물, 법인 소유자 상호변경(부분선), 쪽 걸침 =======================
def f07():
    T='[건물] 가상도 모의군 모의읍 허구리 31 외 2필지 비동'
    d=Doc('건물',T,'2026년 11월 30일 13시00분00초','9901-2026-000107')
    d.band('표 제 부','건물의 표시')
    addr=['가상도 모의군 모의읍','허구리 31, 31-2, 32','비동']
    d.table('bld',HDR_BLD,[
        Row([['1'],[d8(2018,1,5)],addr[:2]+['[도로명주소]','가상도 모의군 모의읍','허구로 2'],['경량철골구조','단층 창고','1층 500㎡'],['건축물대장등본에','의하여 등기']],strike='full'),
        Row([['2'],[d8(2019,2,5)],addr+['[도로명주소]','가상도 모의군 모의읍','허구로 2'],['일반철골구조 판넬지붕','단층 소매점','1층 700㎡'],['증축으로 인하여']],strike='full'),
        Row([['3'],[d8(2021,9,9)],addr+['[도로명주소]','가상도 모의군 모의읍','허구로 2'],['일반철골구조 판넬지붕','제1종 근린생활시설','단층 소매점 912.6㎡'],['증축으로 인하여']]),])
    d.band('갑 구','소유권에 관한 사항')
    d.table('gap',HDR_GAP,[
        G('1',['소유권보존'],recv(2018,1,5,60),[],person(*FOOD,'가상도 모의군 모의읍 허구로 1'),partial={4:[0,2]}),
        G('1-1',['1번등기명의인','표시변경'],recv(2026,5,1,900),cause(2026,4,28,'상호변경'),[FOOD[0]+'의 성명(명칭)',FOOD2]),
        G('1-2',['1번등기명의인','표시변경'],recv(2026,5,1,901),cause(2026,4,28,'본점이전'),[FOOD2+'의 주소','가상도 모의군 모의읍 허구로 2']),
    ])
    d.band('을 구','소유권 이외의 권리에 관한 사항')
    d.table('gap',HDR_GAP,[
        G('1',['근저당권설정'],recv(2025,11,20,3100),cause(2025,11,20,'설정계약'),
          mort('금300,000,000원',FOOD[0],'가상도 모의군 모의읍 허구로 1',BANK[0],BANK[1],'가상도 시험시 중앙로 1','2025-300'),partial={4:[1,2]}),
        G('1-1',['1번근저당권변경'],recv(2026,5,1,902),cause(2026,4,28,'상호변경'),[FOOD[0]+'의 성명(명칭)',FOOD2]),
    ])
    d.endmark()
    d.band('공동담보목록')
    d.oneline('목록번호 2025-300',x=X0+6)
    def lrow(no,txt,rank,gen,gone=None): return Row([[str(no)],wrapw(txt),['시험지방법원','모의등기소'],[str(rank)],gen,gone or []])
    d.table('list',HDR_LIST,[
        lrow(1,'[토지] 가상도 모의군 모의읍 허구리 31',1,['2025년11월20일','제3100호']),
        lrow(2,'[토지] 가상도 모의군 모의읍 허구리 31-2',1,['2025년11월20일','제3100호']),
        lrow(3,'[토지] 가상도 모의군 모의읍 허구리 32',1,['2025년11월20일','제3100호']),
        lrow(4,'[건물] 가상도 모의군 모의읍 허구리 31 외 2필지 비동',1,['2025년11월20일','제3100호'])],hh=34.0)
    d.endmark()
    d.summary_page('2026년 11월 30일 오전 10시01분02초',
        [(FOOD2,'소유자',FOOD[1],'단독소유','가상도 모의군 모의읍 허구로 2','1')],[],
        [sum_row('1',['근저당권설정'],['2025년11월20일','제3100호'],['채권최고액 금300,000,000원','근저당권자 '+BANK[0]],[FOOD2])])
    e=base_exp('건물',T,'2026.11.30.',
      owner_auto=[dict(name=FOOD[0],id=FOOD[1],role='소유자',share=None,current_name=FOOD2,is_corp=True)],
      owner_summary=[dict(name=FOOD2,role='소유자',id=FOOD[1],share='단독소유',addr='가상도 모의군 모의읍 허구로 2',rank='1')],
      properties=[dict(kind='building',address='가상도 모의군 모의읍 허구리 31, 31-2, 32 비동',structure='일반철골구조 판넬지붕 제1종 근린생활시설 단층 소매점',floors=[['단층',912.6]])],
      mortgages_valid=[M('1','2025-11-20',300000000,FOOD[0],BANK[0],BANK[1],'2025-300',[],None,FOOD2)],excluded=[],gap_limits=['1-1','1-2'],
      strike_audit=[('갑구','1',False,False,True),('갑구','1-1',False,False,False),('갑구','1-2',False,False,False),('을구','1',False,False,True),('을구','1-1',False,False,False)],
      summary_sets={'1':[],'2':['1']},derived_extra_not_in_summary={'갑구':['1-1','1-2'],'을구':['1-1']},
      lists={'2025-300':dict(rows=4,active=4,match=[['4','유효']],active_texts=['[토지]가상도모의군모의읍허구리31','[토지]가상도모의군모의읍허구리31-2','[토지]가상도모의군모의읍허구리32','[건물]가상도모의군모의읍허구리31외2필지비동'])},name_changes={FOOD[0]:FOOD2},warnings=['W07'],
      note='법인 상호변경(명칭변경 부기 갑구 1-1·을구 1-1) → 현재 상호 반영, 소유자 키=법인등록번호 / 소유자·채무자 이름 줄 부분선 → 말소 아님 / 표제부 구 행 2개 말소(전체선) / 건물 표시에 `외 2필지`')
    finish(d,'F07_건물_법인상호변경',e)

# ======================= F08: 토지, 래스터 말소선(Print To PDF 유사), 열람일 3개월 초과 =======================
def f08():
    T='[토지] 가상도 시험시 연습면 연습리 12-1'
    d=Doc('토지',T,'2025년 6월 10일 09시05분00초','9901-2025-000108',producer='Microsoft: Print To PDF',raster=True)
    d.band('표 제 부','토지의 표시')
    d.table('land',HDR_LAND,[
        Row([['1'],[d8(2008,3,2)],['가상도 시험군 연습면','연습리 12-1'],['잡종지'],['500㎡'],[]],strike='full'),
        Row([['2'],[d8(2013,6,1)],['가상도 시험시 연습면','연습리 12-1'],['대'],['495㎡'],['지적재조사로','면적정정']])])
    d.band('갑 구','소유권에 관한 사항')
    d.table('gap',HDR_GAP,[G('1',['소유권이전'],recv(2025,2,3,700),cause(2025,1,30,'증여'),person(*A,'가상도 시험시 예시로 1'))])
    d.band('을 구','소유권 이외의 권리에 관한 사항')
    d.table('gap',HDR_GAP,[
        G('1',['근저당권설정'],recv(2025,2,10,810),cause(2025,2,10,'설정계약'),mort('금100,000,000원',A[0],'가상도 시험시 예시로 1',O[0],O[1],'가상도 시험시 예시로 8'),strike='full'),
        G('2',['1번근저당권설정등기','말소'],recv(2025,4,2,1200),cause(2025,4,1,'해지'),[]),
        G('3',['근저당권설정'],recv(2025,5,2,1500),cause(2025,5,2,'설정계약'),mort('금200,000,000원',A[0],'가상도 시험시 예시로 1',COOP[0],COOP[1],'가상도 시험군 농협로 2')),
    ])
    d.endmark()
    d.summary_page('2025년 6월 10일 오전 9시06분00초',
        [(A[0],'소유자',A[1],'단독소유','가상도 시험시 예시로 1','1')],[],
        [sum_row('3',['근저당권설정'],['2025년5월2일','제1500호'],['채권최고액 금200,000,000원','근저당권자 '+COOP[0]],[A[0]])])
    e=base_exp('토지',T,'2025.06.10.',producer='Microsoft: Print To PDF',
      owner_auto=[dict(name=A[0],id=A[1],role='소유자',share=None,current_name=A[0],is_corp=False)],
      owner_summary=[dict(name=A[0],role='소유자',id=A[1],share='단독소유',addr='가상도 시험시 예시로 1',rank='1')],
      properties=[dict(kind='land',address='가상도 시험시 연습면 연습리 12-1',category='대',area=495.0,title_no='2',title_rows=2,title_struck=['1'])],
      mortgages_valid=[M('3','2025-05-02',200000000,A[0],COOP[0],COOP[1])],excluded=['1'],gap_limits=[],
      strike_audit=[('갑구','1',False,False,False),('을구','1',True,True,False),('을구','2',False,False,False),('을구','3',False,False,False)],
      summary_sets={'1':[],'2':['3']},derived_extra_not_in_summary={},lists={},name_changes={},warnings=['W13','W14','W21'],
      note='말소선이 이미지(래스터)로 그려진 PDF(producer=Microsoft: Print To PDF 유사): 벡터 선 없음 → 빨간 픽셀 판정 필요(R-max(G,B)>70, 2배 렌더) / 열람일 2025.06.10 → 실행일 2026-12-05 기준 3개월 초과 W14 / 같은 소유자(가상일)의 F01과 한 시트로 묶임')
    finish(d,'F08_토지_래스터말소_3개월초과',e)

if __name__=='__main__':
    for f in (f01,f02,f03,f04,f05,f06,f07,f08): f()
    print('생성:',sorted(FIX))
