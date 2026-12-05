#!/usr/bin/env python3
"""expected/*.json(명세에서 만든 정답) ↔ parsed/*.json(참고 PoC 파서 결과) 비교. 불일치 항목을 출력."""
import json,glob,os,sys,datetime,calendar
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TODAY=datetime.date(2026,12,5)
def warn3m(vd):
    y,m,d=[int(x) for x in vd.strip('.').split('.')]; m2=m+3; y2=y+(m2-1)//12; m2=(m2-1)%12+1
    return TODAY>datetime.date(y2,m2,min(d,calendar.monthrange(y2,m2)[1]))
tot=0;bad=0
for ef in sorted(glob.glob(os.path.join(ROOT,'expected','*.json'))):
    n=os.path.basename(ef)[:-5]; E=json.load(open(ef)); P=json.load(open(os.path.join(ROOT,'parsed',n+'.json')))
    diffs=[]
    def chk(label,a,b):
        global tot; tot+=1
        if a!=b: diffs.append((label,a,b))
    chk('type',E['type'],P['type']); chk('view_dates',E['view_dates'],P['view_dates'])
    chk('title_line',E['title_line'],P['title_line'])
    if E.get('producer'): chk('producer','Print To PDF' in (P.get('producer') or ''),True)
    chk('owner_auto',[(a['name'],a['id'],a['role'],a.get('share'),a['current_name'],a['is_corp']) for a in E['owner_auto']],
                      [(a['name'],a['id'],a['role'],a.get('share'),a['current_name'],a['is_corp']) for a in P['owner_auto']])
    chk('owner_summary',[(a['name'],a['role'],a['id'],a['share'],a['addr'],a['rank']) for a in E['owner_summary']],
                         [(a['name'],a['role'],a['id'],a['share'],a['addr'],a['rank']) for a in P['owner_summary']])
    for ep,pp in zip(E['properties'],P['properties']):
        for k,v in ep.items():
            pv=pp.get(k)
            if k=='floors': pv=[list(x) for x in pv]
            chk('prop.'+k,v,pv)
    chk('props_n',len(E['properties']),len(P['properties']))
    f=lambda m:(m['no'],m['settle'],m['amount'],m['debtor_current'],m['creditor'],m['creditor_id'],m['list_no'],[h['creditor'] for h in (m.get('creditor_history') or [])])
    chk('mortgages_valid',[f(m) for m in E['mortgages_valid']],[f(m) for m in P['mortgages_valid']])
    chk('notes',[m['notes'] for m in E['mortgages_valid']],[m['notes'] for m in P['mortgages_valid']])
    chk('gap_limit_purposes',E['gap_limit_purposes'],P['gap_limit_purposes'])
    chk('excluded',E['excluded'],[m['no'] for m in P['mortgage_log_excluded']])
    chk('gap_limits',E['gap_limits'],[l['no'] for l in P['gap_limits']])
    sa=lambda a:[tuple(x) for x in a]
    chk('strike_audit',sa(E['strike_audit']),[(s['sec'],s['no'],s['struck'],s['linked'],s['partial']) for s in P['strike_audit']])
    chk('summary_sets',E['summary_sets'],{str(k):v for k,v in P['summary_sets'].items()})
    # 요약면 대조: 파생 유효 − 표시변경류 부기 = 요약 집합
    ex=E.get('derived_extra_not_in_summary',{})
    dv=P['derived_valid']
    chk('summary_vs_derived_갑구',sorted(set(dv['갑구'])-set(ex.get('갑구',[]))),sorted(P['summary_sets'].get(1,P['summary_sets'].get('1',[]))))
    chk('summary_vs_derived_을구',sorted(set(dv['을구'])-set(ex.get('을구',[]))),sorted(P['summary_sets'].get(2,P['summary_sets'].get('2',[]))))
    chk('lists',{k:(v['rows'],v['active'],[tuple(x) for x in v['match']],v['active_texts']) for k,v in E['lists'].items()},{k:(v['rows'],v['active'],[tuple(x) for x in v['match']],v['active_texts']) for k,v in P['lists'].items()})
    chk('name_changes',E['name_changes'],P['name_changes'])
    chk('view_warn_3m','W14' in E['warnings'],P.get('view_warn_3m'))
    chk('view_warn_calc',warn3m(E['view_dates'][0]),bool(P.get('view_warn_3m')))
    status='OK ' if not diffs else 'NG '
    bad+=len(diffs)
    print(status,n,'(검사 %d)'%tot)
    for d in diffs: print('   ✗',d[0],'\n      기대:',d[1],'\n      실제:',d[2])
print('총 불일치',bad)
sys.exit(1 if bad else 0)
