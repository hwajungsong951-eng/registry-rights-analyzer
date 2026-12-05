# PoC-6 (정리본): PDF 1개 → 추출 JSON. 분석용 참고 구현(제품 코드 아님).
import sys,os,re,json; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from poc5_semantic import *
def norm_(s): return re.sub(r'\s+','',s or '')
def doc_type(path):
    t=pdfplumber.open(path).pages[0].extract_text() or ''
    m=re.search(r'-\s*(토지|건물|집합건물)\s*-',t); return m.group(1) if m else None
def view_date(path):
    pdf=pdfplumber.open(path); ds=set()
    for p in pdf.pages:
        for m in re.finditer(r'열람일시\s*:\s*(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일',p.extract_text() or ''): ds.add('%s.%02d.%02d.'%(m.group(1),int(m.group(2)),int(m.group(3))))
    return sorted(ds)
def owner_summary(path):
    pdf=pdfplumber.open(path); out=[]
    for p in pdf.pages:
        t=p.extract_text() or ''
        if '소유지분현황' not in t: continue
        sec=t.split('소유지분현황')[1].split('2. 소유지분을 제외')[0]
        sec=re.sub(r'\n\s*\((소유자|공유자)\)',r' (\1)',sec)
        for ln in sec.splitlines():
            role=re.search(r'\((소유자|공유자)\)',ln)
            ln2=re.sub(r'\s*\((소유자|공유자)\)','',ln).strip()
            m=re.match(r'^(.+?)\s+(\d{6}-[\d\*]{7})\s+(\d+분의\s*\d+|\S+)\s+(.+?)\s+(\d+(?:-\d+)?)$',ln2)
            if m and role: out.append(dict(name=m.group(1),role=role.group(1),id=m.group(2),share=m.group(3),addr=m.group(4),rank=m.group(5)))
    return out
def floors(txt):
    t=re.sub(r'\s+',' ',txt)
    fl=[(m.group(1),float(m.group(2).replace(',',''))) for m in re.finditer(r'((?:지하|옥탑)?\d*층)\s*([\d,]+(?:\.\d+)?)\s*㎡',t)]
    first=re.search(r'((?:지하|옥탑)?\d*층)\s*[\d,\.]+\s*㎡',t)
    struct=t[:first.start()].strip() if first else t
    if not fl:   # 층 표기 없는 면적(예: '단층 소매점 912.6㎡') → 1행
        m=re.search(r'([\d,]+(?:\.\d+)?)\s*㎡\s*$',t)
        if m:
            fl=[('단층',float(m.group(1).replace(',','')))]; struct=t[:m.start()].strip()
    return struct,fl
def build(path):
    o,res=analyze(path)
    typ=doc_type(path); vd=view_date(path)
    d=dict(file=os.path.basename(path),type=typ,pages=o['pages'],producer=o['producer'],view_dates=vd)
    mt=mortgages(o); dv=derived_valid(o); ss=summary_sets(res)
    d['owner_summary']=owner_summary(path); d['owner_gap']=o['owner_current']
    cur=o['owner_current']['parties'] if o['owner_current'] else []
    d['owner_auto']=[dict(name=p['name'],id=p['id'],role=p['role'],share=p.get('share')) for p in cur]
    # 표제부 유효 행
    props=[]
    if typ=='토지':
        rows=[r for t in o['title'] for r in t['rows']]
        valid=[r for r in rows if not r['struck']]
        r=valid[-1]; c=r['cols']
        area=float(re.search(r'([\d,\.]+)㎡',c[4]).group(1).replace(',',''))
        props.append(dict(kind='land',address=c[2],category=c[3],area=area,title_no=r['no'],title_rows=len(rows),title_struck=[x['no'] for x in rows if x['struck']]))
    elif typ=='건물':
        rows_=[r for r in o['title'][0]['rows'] if not r['struck']]
        r=rows_[-1]; c=r['cols']
        addr=re.split(r'\s*\[도로명주소\]',c[2])[0].strip()
        st,fl=floors(c[3])
        props.append(dict(kind='building',address=addr,structure=st,floors=fl))
    elif typ=='집합건물':
        t1=[t for t in o['title'] if t['sub']=='1동의건물의표시'][0]['rows'][0]['cols']
        tj=[t for t in o['title'] if t['sub'] in (None,'전유부분의건물의표시')][0]['rows'][0]['cols']
        td=[t for t in o['title'] if t['sub']=='대지권의표시'][0]['rows'][0]['cols']
        addr=re.split(r'\s*\[도로명주소\]',t1[2])[0].strip()
        st,_=floors(t1[3]); st1=st
        sf=floors(tj[3])
        area=float(re.search(r'([\d,\.]+)㎡',tj[3]).group(1))
        props.append(dict(kind='unit',address=addr+' '+tj[2],structure=tj[3].split(str(area))[0].strip(),area=area,bldg_structure=st1,site_right=td[2]))
    d['properties']=props
    d['mortgages_all']=[dict(m,struck=bool(m['struck'])) for m in mt]
    d['mortgages_valid']=[m for m in d['mortgages_all'] if not m['struck'] and not m['linked']]
    d['mortgage_log_excluded']=[m for m in d['mortgages_all'] if m['struck'] or m['linked']]
    # 갑구 제한(유효 비소유 항목)
    lim=[dict(no=r['no'],purpose=r['purpose'],recv=r['recv']) for r in o['sections']['갑구']['rows'] if r['no'] in dv['갑구']]
    d['gap_limits']=lim
    d['derived_valid']={k:sorted(v) for k,v in dv.items()}; d['summary_sets']=ss
    d['strike_audit']=[dict(sec=n,no=r['no'],purpose=r['purpose'],struck=bool(r['struck']),linked=bool(r['linked']),partial=bool(r['partial']),match=not r['mismatch']) for n in ('갑구','을구') for r in o['sections'][n]['rows']]
    # 명칭(상호) 변경 부기 적용: '○○의 성명(명칭) △△'
    ren={}
    for sec in ('갑구','을구'):
        for r in o['sections'][sec]['rows']:
            if r['struck'] or r['linked'] or '-' not in r['no']: continue
            m=re.match(r'^(.+?)의\s*성명\(명칭\)\s*(.+)$',re.sub(r'\s+',' ',r['party']).strip())
            if m: ren[norm_(m.group(1))]=m.group(2).strip()
    d['name_changes']=ren
    for a in d['owner_auto']:
        a['current_name']=ren.get(norm_(a['name']),a['name']); a['is_corp']=not a['id'].endswith('*******')
    for m in d['mortgages_valid']+d['mortgages_all']:
        if m.get('debtor'): m['debtor_current']=ren.get(norm_(m['debtor']),m['debtor'])
    d['owner_in_mortgage_debtors']=sorted({m['debtor_current'] for m in d['mortgages_valid'] if m.get('debtor')})
    # 열람일 경고(3개월 초과, 기준일=실행일)
    import datetime
    today=datetime.date(2026,12,5)
    vd0=d['view_dates'][-1] if d['view_dates'] else None
    if vd0:
        y,mo,dd=[int(x) for x in vd0.strip('.').split('.')]
        mo2=mo+3; y2=y+(mo2-1)//12; mo2=(mo2-1)%12+1
        import calendar
        lim=datetime.date(y2,mo2,min(dd,calendar.monthrange(y2,mo2)[1]))
        d['view_age_days']=(today-datetime.date(y,mo,dd)).days; d['view_warn_3m']=today>lim
    # 공동담보목록 현황(유효 행·제출 PDF 일치 행)
    hdr=None
    for p in pdfplumber.open(path).pages[:1]:
        for ln in (p.extract_text() or '').splitlines():
            if ln.startswith('[토지]') or ln.startswith('[건물]') or ln.startswith('[집합건물]'): hdr=ln.strip(); break
    d['title_line']=hdr
    li={}
    for e in res.get(('공동담보목록',None),[]):
        x=li.setdefault(e['list'],dict(rows=0,active=0,match=[],active_texts=[]))
        gone=bool(e['cols'].get(5,'').strip()); x['rows']+=1; x['active']+=(not gone)
        txt=re.sub(r'\s+','',e['cols'].get(1,''))
        if not gone: x.setdefault('active_texts',[]).append(txt)
        if hdr and txt==re.sub(r'\s+','',hdr.replace('[집합건물]','[집합건물]')): x['match'].append((e['no'],'소멸' if gone else '유효'))
    d['lists']=li
    return d
if __name__=='__main__':
    import sys
    d=build(sys.argv[1]); print(json.dumps(d,ensure_ascii=False,indent=1,default=lambda x: bool(x) if hasattr(x,'item') else str(x)))
