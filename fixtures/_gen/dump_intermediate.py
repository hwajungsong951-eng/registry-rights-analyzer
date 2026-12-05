#!/usr/bin/env python3
"""중간 골든 생성(PII 없음): pagemodel(P1 입력/출력 검증), zones(P1 열 경계), entries(P2·P3). 참고 PoC 파서 결과를 JSON 으로 저장."""
import sys,os,glob,json
HERE=os.path.dirname(os.path.abspath(__file__)); ROOT=os.path.dirname(HERE); sys.path.insert(0,os.path.join(os.path.dirname(ROOT),'reference_poc'))
from poc4_parse import *
import pdfplumber
for d in ('pagemodel','zones','entries'): os.makedirs(os.path.join(ROOT,d),exist_ok=True)
r2=lambda x: round(float(x),2)
for f in sorted(glob.glob(os.path.join(ROOT,'pdf','*.pdf'))):
    n=os.path.basename(f)[:-4]
    pdf=pdfplumber.open(f); pages=[]
    for i,p in enumerate(pdf.pages):
        words=[[w['text'],r2(w['x0']),r2(w['top']),r2(w['x1']),r2(w['bottom']),r2(w['size'])] for w in p.extract_words(x_tolerance=1.5,extra_attrs=['size'])]
        sv,sh=page_objects(p)
        pages.append(dict(n=i+1,w=r2(p.width),h=r2(p.height),words=words,vsegs=[[r2(x),r2(t),r2(b)] for x,t,b in sv],
            hsegs=[[r2(x0),r2(x1),r2(y),list(c),r2(w)] for x0,x1,y,c,w in sh],images=[[r2(im['x0']),r2(im['top']),r2(im['x1']),r2(im['bottom'])] for im in p.images]))
    info,res,zones=sections(f)
    json.dump(dict(file=n+'.pdf',producer=info['producer'],pages=pages,note='words=[text,x0,top,x1,bottom,size] (pdfplumber extract_words x_tolerance=1.5, 좌상단 원점 pt). 워터마크(size>=30) 포함 — 소비자가 걸러야 함'),open(os.path.join(ROOT,'pagemodel',n+'.json'),'w'),ensure_ascii=False)
    zs=[dict(page=z['page'],band=z['band'],sub=z['sub'],top=r2(z['t']),y1=r2(z['y1']),bounds=[r2(b) for b in z['bounds']],header=z['hdr'],fallback=z.get('fallback')) for z in zones]
    json.dump(dict(file=n+'.pdf',zones=zs),open(os.path.join(ROOT,'zones',n+'.json'),'w'),ensure_ascii=False,indent=1)
    sec={}
    for k,L in res.items():
        key='%s|%s'%(k[0],k[1] if k[1] is not None else '')
        sec[key]=[dict(no=e['no'],page=e['page'],spans=e.get('spans'),list=e.get('list'),cols={str(c):e['cols'][c] for c in e['cols'] if e['cols'][c]},
              strike={str(c):dict(vec=float(v['vec']),ras=float(v['ras']),n=int(v['n'])) for c,v in e['strike'].items() if v}) for e in L]
    json.dump(dict(file=n+'.pdf',sections=sec),open(os.path.join(ROOT,'entries',n+'.json'),'w'),ensure_ascii=False,indent=1)
    print('ok',n,sum(len(p['words']) for p in pages),'words')
