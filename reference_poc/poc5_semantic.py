# PoC-5 (정리본): 의미 해석(소유자/근저당/말소/요약면 교차검증). 분석용 참고 구현(제품 코드 아님).
import sys,re,json,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from poc4_parse import *
from poc4_eval import judge,nosp
RNO=r'(\d{6}-[\d\*]{7})'
def struck(e):
    j=judge(e); return j['full_vec'] or j['full_ras']
def partial(e):
    j=judge(e); return (j['part_vec'] or j['part_ras']) and not struck(e)
def parse_party(txt,roles):
    """'소유자 홍길동 123456-******* 주소' → (role,name,id,addr)"""
    t=re.sub(r'\s+',' ',txt)
    out=[]
    for m in re.finditer(r'(%s)\s+(?:지분\s+(\d+)분의\s*(\d+)\s+)?(.+?)\s+(\d{6}-[\d\*]{7})\s*(.*?)(?=(?:%s)\s|$)'%('|'.join(roles),'|'.join(roles)),t):
        share=('%s/%s'%(m.group(3),m.group(2))) if m.group(2) else None   # 'N분의 M' → 'M/N'
        out.append(dict(role=m.group(1),name=m.group(4).strip(),id=m.group(5),addr=m.group(6).strip(),share=share))
    return out
def analyze(path):
    info,res,zones=sections(path)
    out=dict(file=os.path.basename(path),producer=info['producer'],pages=info['pages'])
    # 표제부
    T=[(k,v) for k,v in res.items() if k[0]=='표제부']
    out['title']=[dict(sub=k[1],rows=[dict(no=e['no'],cols={c:e['cols'][c] for c in e['cols']},struck=struck(e)) for e in L]) for k,L in T]
    G=res.get(('갑구',None),[]); E=res.get(('을구',None),[])
    out['kind']=None
    # 말소 연결
    def targets(L):
        tg={}
        for e in L:
            p=nosp(e['cols'].get(1,''))
            if '말소' in p and '말소회복' not in p:
                for n in re.findall(r'(\d+(?:-\d+)?)번',p): tg[n]=e['no']
        return tg
    res_sections={}
    for name,L in (('갑구',G),('을구',E)):
        tg=targets(L); exp=set()
        for t in tg:
            exp.add(t); exp|={e['no'] for e in L if e['no'].startswith(t+'-')}
        rows=[]
        for e in L:
            s=struck(e); rows.append(dict(no=e['no'],purpose=nosp(e['cols'].get(1,'')),recv=e['cols'].get(2,''),cause=e['cols'].get(3,''),party=e['cols'].get(4,''),
                struck=s,partial=partial(e),linked=e['no'] in exp,mismatch=(s!=(e['no'] in exp)),page=e['page']))
        res_sections[name]=dict(targets=tg,rows=rows)
    out['sections']=res_sections
    # 소유자: 소유권보존/이전 중 말소·가등기 아닌 것의 최종 유효
    owners=[]; hist=[]
    for r in res_sections['갑구']['rows']:
        p=r['purpose']
        if re.match(r'^소유권(보존|이전|일부이전)',p) and '청구권' not in p and '가등기' not in p and not r['struck'] and not r['linked'] and '-' not in r['no']:
            pt=parse_party(r['party'],['소유자','공유자'])
            hist.append(dict(no=r['no'],purpose=p,parties=pt,raw=r['party'][:80]))
    out['owner_hist']=hist
    out['owner_current']=hist[-1] if hist else None
    return out,res
if __name__=='__main__':
    o,res=analyze(sys.argv[1])
    print(json.dumps(o['owner_current'],ensure_ascii=False))

def kor_amt(party):
    a,kind=kor_amount(party); return a,kind
def first_date(s):
    m=re.search(r'(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일',s)
    return '%s-%02d-%02d'%(m.group(1),int(m.group(2)),int(m.group(3))) if m else None
def mortgages(o):
    rows=o['sections']['을구']['rows']
    mains=[r for r in rows if '-' not in r['no']]
    out=[]
    for r in mains:
        if not r['purpose'].startswith('근저당권설정'): continue
        t=re.sub(r'\s+',' ',r['party'])
        amt,kind=kor_amt(t)
        m=re.search(r'채무자\s+(.+?)\s+.*?근저당권자\s+(.+?)\s+(\d{6}-[\d\*]{7})',t)
        debtor=m.group(1) if m else None
        # 채무자 이름: 첫 토큰(법인명 접두 처리)
        if debtor:
            tk=debtor.split(' ')
            debtor=' '.join(tk[:2]) if tk[0] in ('주식회사','농업회사법인','유한회사') else tk[0]
        cred=m.group(2) if m else None
        if cred:
            cred=cred.split(' ')[-1] if False else cred
        # 근저당권자: '근저당권자' 뒤 ~ 번호 앞 (주소 포함될 수 있어 번호 직전 토큰들)
        m2=re.search(r'근저당권자\s+(.+?)\s+(\d{6}-[\d\*]{7})',t)
        cred=m2.group(1).strip() if m2 else None
        credid=m2.group(2) if m2 else None
        lst=re.search(r'공동담보목록\s*제(\S+?)호',t)
        rec=dict(no=r['no'],settle=first_date(r['recv']),amount=amt,amount_kind=kind,debtor=debtor,creditor=cred,creditor_id=credid,
                 list_no=lst.group(1) if lst else None,struck=r['struck'],linked=r['linked'],notes=[])
        out.append(rec)
    # 변경/이전 부기 적용(말소선 없는 유효 부기만)
    for r in rows:
        if '-' not in r['no'] or r['struck'] or r['linked']: continue
        main=r['no'].split('-')[0]
        rec=next((x for x in out if x['no']==main),None)
        if not rec: continue
        p=r['purpose']; t=re.sub(r'\s+',' ',r['party'])
        if '근저당권변경' in p and '채권최고액' in t:
            a,_=kor_amt(t); rec['notes'].append('최고액변경 %s→%s (부기 %s)'%(rec['amount'],a,r['no'])); rec['amount']=a
        elif '근저당권변경' in p and '채무자' in t:
            rec['notes'].append('채무자 변경(부기 %s) 검토'%r['no'])
        elif '일부이전' in p:
            m3=re.search(r'변제액\s*(금[\d,]+원).*?근저당권자\s+(.+?)\s+(\d{6}-[\d\*]{7})',t)
            rec['notes'].append('일부이전(부기 %s): %s'%(r['no'],m3.group(2) if m3 else '?')); rec['partial_transfer']=m3.group(2) if m3 else '?'
        elif '근저당권이전' in p:
            m3=re.search(r'근저당권자\s+(.+?)\s+(\d{6}-[\d\*]{7})',t)
            if m3:
                rec.setdefault('creditor_history',[]).append(dict(creditor=rec['creditor'],creditor_id=rec['creditor_id'],transfer_no=r['no'],transfer_date=first_date(r['recv'])))
                rec['creditor']=m3.group(1).strip(); rec['creditor_id']=m3.group(2)   # 전부이전: 현재 채권자만 사용
                rec['notes'].append('근저당권 전부이전(부기 %s): 현재 채권자 반영'%r['no'])
            else:
                rec['notes'].append('근저당권이전 부기 %s: 신 권리자 판독 실패 → 검토'%r['no']); rec['review']=True
    return out

def derived_valid(o):
    d={}
    for name in ('갑구','을구'):
        s=set()
        for r in o['sections'][name]['rows']:
            p=r['purpose']
            if r['struck'] or r['linked'] or '말소' in p: continue
            if name=='갑구' and re.match(r'^소유권(보존|이전|일부이전)$',p) : continue
            s.add(r['no'])
        d[name]=s
    return d
def summary_sets(res):
    out={}
    for k,L in res.items():
        if k[0]=='요약': out[k[1]]=[e['no'] for e in L]
    return out
def lists_info(res,prop_tail,typ='[토지]'):
    L=res.get(('공동담보목록',None),[])
    info={}
    for e in L:
        li=e.get('list'); 
        d=info.setdefault(li,dict(rows=0,active=0,match=[],other_active=0))
        txt=e['cols'].get(1,''); gone=bool(e['cols'].get(5,'').strip()) if 5 in e['cols'] else False
        d['rows']+=1
        if not gone: d['active']+=1
        tail=re.sub(r'\s+','',txt)
        if not tail.startswith(typ): continue
        if tail.endswith(prop_tail) and '외' not in tail.split(prop_tail)[-1:][0] and not re.search(r'외\d+필지',tail):
            d['match'].append((e['no'],'소멸' if gone else '유효'))
    return info
