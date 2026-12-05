import os,sys,re,json; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from poc4_parse import *
def nosp(s): return re.sub(r'\s+','',s or '')
def judge(e):
    """말소 판정: 등기목적(열1)/순위번호(열0) 칸에 줄이 걸린 정도. 권리자 칸(열4)만 걸리면 부분(주소 등 표시변경)"""
    st=e['strike']
    def f(c,k):
        v=st.get(c); return v[k] if v else None
    cols=[c for c in (0,1,2,3) if st.get(c)]
    vec=max([f(c,'vec') for c in (1,2) if st.get(c)] or [0])
    ras=max([f(c,'ras') for c in (1,2) if st.get(c)] or [0])
    c4=[f(c,'vec') for c in sorted(st) if c>=4 and st.get(c)]
    c4r=[f(c,'ras') for c in sorted(st) if c>=4 and st.get(c)]
    full_vec=vec>=0.5; full_ras=ras>=0.5
    part_vec=(not full_vec) and any(v>0 for v in c4)
    part_ras=(not full_ras) and any(v>0 for v in c4r)
    return dict(full_vec=full_vec,full_ras=full_ras,part_vec=part_vec,part_ras=part_ras)
if __name__=='__main__':
    f=sys.argv[1]
    info,res,zones=sections(f)
    print('#',f,info)
    for key in res:
        if key[0] not in ('갑구','을구'): continue
        L=res[key]; targets={}
        for e in L:
            pur=nosp(e['cols'].get(1,''))
            if '말소' in pur:
                for n in re.findall(r'(\d+(?:-\d+)?)번',pur): targets[n]=e['no']
        exp=set()
        for t in targets:
            exp.add(t)
            for e in L:
                if e['no'].startswith(t+'-'): exp.add(e['no'])
        print('==',key[0],'entries',len(L),'말소등기→대상',targets)
        tp=fp=fn=0; rows=[]
        for e in L:
            j=judge(e)
            act_vec=j['full_vec']; act_ras=j['full_ras']
            act=act_vec or act_ras
            ex=e['no'] in exp
            flag='' if act==ex else ' <<불일치'
            part='부분(vec)' if j['part_vec'] else ('부분(ras)' if j['part_ras'] else '')
            print(f"  {e['no']:>4} p{e['page']} {nosp(e['cols'].get(1,''))[:22]:<24} vec={int(act_vec)} ras={int(act_ras)} 기대(말소연결)={int(ex)} {part}{flag}")
