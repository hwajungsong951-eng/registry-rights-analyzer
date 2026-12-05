#!/usr/bin/env python3
"""참고 구현: 추출 JSON(파일 단위) → 소유자 시트 그룹(groups) + 경고 리포트. 설계안 v4 §5.4·5.5·5.7·6.1·6.4 규칙.
사용: make_groups.py <expected|parsed> [--run-date YYYY-MM-DD]   (입력: fixtures/<src>/*.json, 출력: fixtures/groups/<src>_groups.json, <src>_report.json)"""
import json,glob,os,re,sys,collections,datetime,calendar
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src=sys.argv[1]; run=datetime.date.fromisoformat(sys.argv[sys.argv.index('--run-date')+1]) if '--run-date' in sys.argv else datetime.date(2026,12,5)
os.makedirs(os.path.join(ROOT,'groups'),exist_ok=True)
def norm(s): return re.sub(r'\s+','',s or '')
def warn3m(view,today):
    y,m,d=[int(x) for x in view.strip('.').split('.')]; m2=m+3; y2=y+(m2-1)//12; m2=(m2-1)%12+1
    return today>datetime.date(y2,m2,min(d,calendar.monthrange(y2,m2)[1]))
F={}
for p in sorted(glob.glob(os.path.join(ROOT,src,'*.json'))): F[os.path.basename(p)[:-5]]=json.load(open(p))
def okey1(a): return ('C',a['id']) if a.get('is_corp') else ('P',norm(a['name']),a['id'][:6])
def fkey(d):
    au=d['owner_auto']
    if len(au)==1: return okey1(au[0])
    return ('SET',)+tuple(sorted(okey1(a) for a in au))
def disp(d):
    au=d['owner_auto']
    if len(au)==1 and not au[0].get('share'): return au[0]['current_name']
    return ', '.join('%s(%s)'%(a['current_name'],a.get('share') or '?') for a in au)
def title(d):
    names=[a['current_name'] for a in d['owner_auto']]
    return names[0] if len(names)==1 else ('·'.join(names) if len(names)<4 else '%s 외 %d명'%(names[0],len(names)-1))
def fmt_date(s): return s.replace('-','.')
keyd=collections.OrderedDict()
for f,d in F.items(): keyd.setdefault(fkey(d),[]).append(f)
submitted={norm(d['title_line']) for d in F.values() if d.get('title_line')}
fw={f:[] for f in F}       # 파일별 경고 [(code,msg)]
sheets=[]
for k,fs in keyd.items():
    docs=[F[f] for f in fs]
    # ---- 근저당 그룹(키: 근저당권자+최고액+채무자, 보조: 공동담보목록 번호) ----
    ents=[(f,m) for f in fs for m in F[f]['mortgages_valid']]
    parent=list(range(len(ents)))
    def find(i):
        while parent[i]!=i: parent[i]=parent[parent[i]]; i=parent[i]
        return i
    def pk(m): return (norm(m['creditor']),m['amount'],norm(m.get('debtor_current') or m['debtor']))
    def lk(m): return (m['list_no'],m['amount'],norm(m.get('debtor_current') or m['debtor'])) if m.get('list_no') else None
    for i in range(len(ents)):
        for j in range(i):
            if pk(ents[i][1])==pk(ents[j][1]) or (lk(ents[i][1]) and lk(ents[i][1])==lk(ents[j][1])): parent[find(i)]=find(j)
    grp=collections.OrderedDict()
    for i,(f,m) in enumerate(ents): grp.setdefault(find(i),[]).append((f,m))
    mlist=[]
    for mem in grp.values():
        moved=[(f,m) for f,m in mem if m.get('creditor_history')]
        cur=(moved[-1][1] if moved else mem[0][1])
        names={norm(m['creditor']) for f,m in mem}
        g=dict(creditor=cur['creditor'],creditor_id=cur['creditor_id'],amount=cur['amount'],debtor=cur.get('debtor_current') or cur['debtor'],
               first=min(m['settle'] for f,m in mem),files=[(f,m['no']) for f,m in mem],notes=sorted({n for f,m in mem for n in m['notes']}),list_no=cur.get('list_no'))
        if any(m.get('partial_transfer') for f,m in mem): g['partial']=next(m['partial_transfer'] for f,m in mem if m.get('partial_transfer'))
        if moved or len(names)>1:
            for f in {f for f,m in mem}: fw[f].append(('W22','근저당 전부 이전 반영/표기 통일: 현재 채권자 %s'%cur['creditor']))
        for f,m in mem:
            if any(n.startswith('최고액변경') for n in m['notes']): fw[f].append(('W16','최고액 변경 반영(부기 %s)'%m['no']))
            if m.get('partial_transfer'): fw[f].append(('W17','일부이전 부기'))
        mlist.append(g)
    mlist.sort(key=lambda g:(g['first'],g['creditor']))
    for i,g in enumerate(mlist):
        g['idx']=i; g['amountK']=g['amount']//1000
        g['header']='%s\n금%s천원\n채무자:%s\n(%s)'%(g['creditor'],format(g['amountK'],','),g['debtor'],fmt_date(g['first']))
    # ---- 물건 행 ----
    land=[];bld=[]
    for f in fs:
        d=F[f]; marks=sorted({g['idx'] for g in mlist for (ff,no) in g['files'] if ff==f})
        lim=[l for l in d['gap_limits']]   # 번호 목록 → 목적은 parsed 에만 있음
        remark=[]
        cnt=collections.Counter(d.get('gap_limit_purposes',[]))
        if cnt: remark.append('갑구 제한: '+', '.join('%s %d'%(p,n) for p,n in cnt.items()))
        for g in mlist:
            if g.get('partial') and any(ff==f for ff,_ in g['files']): remark.append('%s: 일부이전(%s) 검토'%(g['creditor'],g['partial']))
        od=disp(d)
        for p in d['properties']:
            if p['kind']=='land': land.append(dict(src=f,address=p['address'],category=p['category'],area=p['area'],marks=marks,remark='; '.join(remark),owner=od))
            elif p['kind']=='building':
                for i,(fl,ar) in enumerate(p['floors']):
                    bld.append(dict(src=f,first=(i==0),address=p['address'],struct=p['structure']+('' if fl in p['structure'] else ' '+fl),area=ar,marks=marks,remark='; '.join(remark) if i==0 else '',owner=od))
            elif p['kind']=='unit':
                bld.append(dict(src=f,first=True,address=p['address'],struct=p['structure'],area=p['area'],marks=marks,remark='; '.join(remark+['대지권 '+p['site_right']]),owner=od))
        # ---- 파일 단위 경고 ----
        if d.get('producer') and 'Print To PDF' in d['producer']: fw[f].append(('W13','생성기 Print-To-PDF'))
        if warn3m(d['view_dates'][-1],run): fw[f].append(('W14','열람일 %s 3개월 초과(실행일 %s)'%(d['view_dates'][-1],run)))
        for ln,li in d['lists'].items():
            if not any(ln==m.get('list_no') for m in d['mortgages_valid']): continue
            miss=[t for t in li['active_texts'] if t not in submitted]
            if miss: fw[f].append(('W07','공동담보목록 %s: 유효 %d행 중 미제출 %d행'%(ln,li['active'],len(miss))))
    sheets.append(dict(title=title(docs[0]),key=list(k),files=fs,asof=max(v for d in docs for v in d['view_dates']),mortgages=mlist,land=land,building=bld))
# ---- 공유 W21 ----
mem=lambda k: set(k[1:]) if k[0]=='SET' else {k}
for si,(k,fs) in enumerate(keyd.items()):
    S=sheets[si]; rel=[]
    for sj,(k2,fs2) in enumerate(keyd.items()):
        if si!=sj and (mem(k)&mem(k2)) and (k[0]=='SET' or k2[0]=='SET'): rel.append(sheets[sj]['title'])
    S['related']=rel
    if k[0]=='SET' or rel:
        for f in fs: fw[f].append(('W21','공유 지분 물건(면적·설정액 전체 기준)'+(' / 관련 시트: '+', '.join(rel) if rel else '')))
def grade(codes):
    c={x for x,_ in codes}
    return 'OK' if not c else 'OK_WITH_WARNINGS'
for S in sheets:
    S['warnings']=sorted({c for f in S['files'] for c,_ in fw[f]})
rep=dict(run_date=str(run),files={f:dict(grade=grade(fw[f]),codes=sorted({c for c,_ in fw[f]}),messages=[m for _,m in fw[f]]) for f in F},
         sheets=[dict(title=S['title'],files=S['files'],related=S['related'],warnings=S['warnings']) for S in sheets])
json.dump(sheets,open(os.path.join(ROOT,'groups','%s_groups.json'%src),'w'),ensure_ascii=False,indent=1)
json.dump(rep,open(os.path.join(ROOT,'groups','%s_report.json'%src),'w'),ensure_ascii=False,indent=1)
for S in sheets: print('시트',S['title'],S['files'],S['asof'],'근저당',len(S['mortgages']),'토지',len(S['land']),'건물',len(S['building']),S['warnings'],'관련',S['related'])
