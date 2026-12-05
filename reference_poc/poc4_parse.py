# PoC-4: 등기부 PDF 구조 파서(분석용). 구역/표/항목/말소선/연결 판정. 제품 코드 아님.
import pdfplumber, pymupdf, re, json, sys, collections
import numpy as np

def kor_amount(s):
    s=s.replace(' ','')
    m=re.search(r'금([\d,]+)원?',s)
    if m: return int(m.group(1).replace(',','')), 'digit'
    m=re.search(r'금([일이삼사오육칠팔구십백천만억조영]+)원',s)
    if not m: return None,None
    t=m.group(1); dig={'일':1,'이':2,'삼':3,'사':4,'오':5,'육':6,'칠':7,'팔':8,'구':9,'영':0}
    total=0; sec=0; num=0
    for ch in t:
        if ch in dig: num=dig[ch]
        elif ch=='십': sec+=(num or 1)*10; num=0
        elif ch=='백': sec+=(num or 1)*100; num=0
        elif ch=='천': sec+=(num or 1)*1000; num=0
        elif ch=='만': total+=(sec+num or 1)*10000; sec=0; num=0
        elif ch=='억': total+=(sec+num or 1)*100000000; sec=0; num=0
    total+=sec+num
    return total,'hangul'

def cluster(xs,tol=1.5):
    xs=sorted(xs); out=[]
    for x in xs:
        if out and x-out[-1][-1]<=tol: out[-1].append(x)
        else: out.append([x])
    return [sum(c)/len(c) for c in out]

def page_objects(p):
    segs_v=[];segs_h=[]
    for l in p.lines:
        dx=abs(l['x1']-l['x0']); dy=abs(l['bottom']-l['top'])
        col=tuple(round(c,2) for c in (l.get('stroking_color') or ()))
        if dx<0.8 and dy>3: segs_v.append((l['x0'],l['top'],l['bottom']))
        elif dy<0.8 and dx>3: segs_h.append((l['x0'],l['x1'],l['top'],col,l.get('linewidth') or 0))
    for r in p.rects:
        w=r['x1']-r['x0']; h=r['bottom']-r['top']
        if w<1.2 and h>3: segs_v.append(((r['x0']+r['x1'])/2,r['top'],r['bottom']))
        elif h<1.2 and w>3:
            col=tuple(round(c,2) for c in ((r.get('non_stroking_color') if r.get('fill') else r.get('stroking_color')) or ()))
            segs_h.append((r['x0'],r['x1'],(r['top']+r['bottom'])/2,col,h))
    return segs_v,segs_h

def red_mask(doc,pno,scale=2.0):
    pg=doc[pno]; pix=pg.get_pixmap(matrix=pymupdf.Matrix(scale,scale),alpha=False)
    a=np.frombuffer(pix.samples,dtype=np.uint8).reshape(pix.height,pix.width,3).astype(int)
    m=((a[:,:,0]-np.maximum(a[:,:,1],a[:,:,2]))>70)
    return m,scale

RASTER_BORDER_PAGES=set()
def raster_vlines(doc,pno,t,y1,scale=2.0):
    pg=doc[pno]; pix=pg.get_pixmap(matrix=pymupdf.Matrix(scale,scale),alpha=False)
    a=np.frombuffer(pix.samples,dtype=np.uint8).reshape(pix.height,pix.width,3).astype(int)
    g=a.mean(axis=2)
    ys=int(t*scale); ye=int(min(y1,pg.rect.height)*scale)
    # 표 하단: 마지막 본문 글자 y 이전까지만 (빈 여백 제외)
    sub=g[ys:ye,:]<110
    # 세로로 이어진 어두운 점 길이(최대 연속 run)
    cols=[]
    H=sub.shape[0]
    for x in range(sub.shape[1]):
        col=sub[:,x]
        if col.sum()<40: continue
        # 최장 연속 run
        best=cur=0
        for v in col:
            cur=cur+1 if v else 0
            if cur>best: best=cur
        if best>=0.12*H and best>=60: cols.append(x/scale)
    return cluster(cols,2.5)

def parse(path):
    pdf=pdfplumber.open(path); doc=pymupdf.open(path)
    info=dict(file=path,pages=len(pdf.pages),producer=doc.metadata.get('producer'))
    band=None; sub=None
    zones=[]   # dict(page, section, sub, header_top, y0,y1, bounds, entries)
    pageinfo=[]
    for pi,p in enumerate(pdf.pages):
        words=[w for w in p.extract_words(x_tolerance=1.5,extra_attrs=['size']) if w['size']<30]
        rows={}
        for w in words: rows.setdefault(round(w['top']/2.5),[]).append(w)
        lines=[]  # (top,bottom,text_nospace,words)
        for k in sorted(rows):
            ws=sorted(rows[k],key=lambda w:w['x0']); lines.append((min(w['top'] for w in ws),max(w['bottom'] for w in ws),''.join(w['text'] for w in ws).replace(' ',''),ws))
        segs_v,segs_h=page_objects(p)
        mask,sc=red_mask(doc,pi)
        # 바닥글 y
        foot=[t for t,b,s,_ in lines if s.startswith('열람일시') or s.startswith('출력일시')]
        ytail=min(foot) if foot else 9999
        # 구역 마커 수집
        markers=[]
        for t,b,s,ws in lines:
            if t>=ytail-1: continue
            m=re.match(r'^【(.+?)】(.*)$',s)
            if m:
                markers.append((t,'band',m.group(1)))
                rest=m.group(2)   # 띠와 같은 행에 소제목이 붙는 경우(행 묶음 반올림 차이) 도 같은 의미로 처리
                if rest.startswith('(') and '표시' in rest and len(rest)<30: markers.append((t+0.01,'sub',rest.strip('()')))
            elif s.startswith('(') and ('표시' in s) and ('【' not in s) and len(s)<30: markers.append((t,'sub',s.strip('()')))
            elif re.match(r'^(표시번호|순위번호|목록번호|일련번호)',s) or (s.startswith('순위번호')): markers.append((t,'header',s))
            elif s.startswith('주요등기사항요약'): markers.append((t,'summary',s))
            elif '이하여백' in s: markers.append((t,'end',s))
        markers.sort()
        pageinfo.append(dict(page=pi+1,ytail=ytail,markers=[(round(t),k,v[:20]) for t,k,v in markers]))
        # 구역 구성: header 마커마다 zone
        for i,(t,k,v) in enumerate(markers):
            if k=='band': band=v; sub=None
            elif k=='sub': sub=v
            elif k=='summary': band='요약'; sub=None
            if k!='header': continue
            nxt=[mt for mt,mk,_ in markers[i+1:] if mk in ('band','sub','header','summary','end')]
            y1=min(nxt) if nxt else ytail
            y1=min(y1,ytail)
            # 헤더 행 아래쪽 경계: 헤더 줄 바닥 + 칸 높이 (수직선 시작)
            hdr=[ln for ln in lines if abs(ln[0]-t)<2.6][0]
            # 수직선으로 열 경계
            xs=[x for x,vt,vb in segs_v if vb>t-6 and vt<y1]
            # 구역 표 영역에 걸치는 수직선만 사용 (y 겹침 >=10)
            xs=[x for x,vt,vb in segs_v if min(vb,y1)-max(vt,t-8)>=10]
            bounds=cluster(xs,2.0)
            zones.append(dict(page=pi+1,band=band,sub=sub,t=t,y1=y1,bounds=bounds,hdr=hdr[2],pidx=pi))
    # 헤더 행 기반 열 시작 좌표(수직선 없는 구역용 폴백)
    out=[]
    lib=None
    for z in zones:
        if z['band'] in ('갑구','을구') and len(z['bounds'])==6: lib=z['bounds']; break
    for zi,z in enumerate(zones):
        p=pdf.pages[z['pidx']]
        words=[w for w in p.extract_words(x_tolerance=1.5,extra_attrs=['size']) if w['size']<30 and z['t']-1<=w['top']<z['y1']-0.5]
        # 헤더행 단어
        hdr_words=[w for w in words if abs(w['top']-z['t'])<4]
        bounds=z['bounds']
        if len(bounds)<4 or z['pidx'] in RASTER_BORDER_PAGES:
            rb=raster_vlines(doc,z['pidx'],z['t'],z['y1'])
            if len(rb)>=4: bounds=rb; z['fallback']='raster'
            else:
                bounds=[24]+sorted({round(w['x0']-3) for w in hdr_words if len(w['text'])>1 and w['x0']>60})+[575]
                z['fallback']='header'
        if z['band'] in ('갑구','을구') and len(bounds)!=6 and lib:
            bounds=lib; z['fallback']='doc-lib'
        z['bounds']=bounds
        body=[w for w in words if w['top']>z['t']+hdr_words[0]['bottom']-hdr_words[0]['top']+ (0 if not hdr_words else 4) ]
        # 헤더 칸 높이 만큼 제외: 헤더 행 단어 top 보다 12pt 아래부터 본문
        body=[w for w in words if w['top']>z['t']+10]
        if z['hdr'].startswith('일련번호'):   # 공동담보목록 머리글은 2줄(생성원인/변경·소멸): 2번째 줄 제외
            body=[w for w in body if not (w['top']<z['t']+26 and w['text'] in ('생성원인','변경/소멸','변경','소멸','/'))]
        ncol=len(bounds)-1
        cells=collections.defaultdict(list)  # (col)-> list of (top,bottom,x0,x1,text)
        for w in body:
            cx=(w['x0']+w['x1'])/2
            c=None
            for i in range(ncol):
                if bounds[i]-1<=cx<bounds[i+1]+1: c=i;break
            if c is None: continue
            cells[c].append(w)
        z['cells']=cells; z['ncol']=ncol
        out.append(z)
    return info,pageinfo,out,pdf,doc

def build_entries(z,pdf,doc,segs_cache={}):
    p=pdf.pages[z['pidx']]
    key=(id(pdf),z['pidx'])
    if key not in segs_cache:
        segs_cache[key]=(page_objects(p),red_mask(doc,z['pidx']))
    (sv,sh),(mask,sc)=segs_cache[key]
    cells=z['cells']; ncol=z['ncol']
    starts=[]
    for w in sorted(cells.get(0,[]),key=lambda w:w['top']):
        if re.match(r'^\d+(-\d+)?$',w['text']): starts.append((w['top'],w['text']))
    seq=[]
    first=starts[0][0]-3 if starts else z['y1']
    if first-(z['t']+8)>2: seq.append((z['t']+8,first,None))
    for i,(t,no) in enumerate(starts):
        seq.append((t-3,(starts[i+1][0]-3) if i+1<len(starts) else z['y1'],no))
    def vec_struck(l,red_only=False):
        h=l['bottom']-l['top']
        for x0,x1,y,col,w in sh:
            if red_only and col!=(1.0,0.0,0.0): continue
            if not (l['top']+0.25*h<y<l['bottom']-0.1*h): continue
            ov=min(l['x1'],x1)-max(l['x0'],x0)
            if ov>=0.6*(l['x1']-l['x0']): return True
        return False
    def ras_struck(l):
        h=l['bottom']-l['top']
        ys=int((l['top']+0.3*h)*sc); ye=int((l['bottom']-0.1*h)*sc)+1
        xs=int(l['x0']*sc); xe=int(l['x1']*sc)+1
        sub=mask[ys:ye,xs:xe]
        if sub.size==0: return False
        return sub.mean(axis=1).max()>=0.5
    ents=[]
    for (y0,y1,no) in seq:
        e=dict(no=no,y0=y0,y1=y1,page=z['page'],cols={},lines={},strike={})
        for c in range(ncol):
            ws=[w for w in cells.get(c,[]) if y0<=w['top']<y1]
            d={}
            for w in ws: d.setdefault(round(w['top']/2.5),[]).append(w)
            lines=[]
            for k in sorted(d):
                lw=sorted(d[k],key=lambda w:w['x0'])
                lines.append(dict(text=' '.join(w['text'] for w in lw),top=min(w['top'] for w in lw),bottom=max(w['bottom'] for w in lw),x0=lw[0]['x0'],x1=lw[-1]['x1']))
            e['cols'][c]=' '.join(l['text'] for l in lines); e['lines'][c]=lines
            if lines:
                e['strike'][c]=dict(vec=round(sum(vec_struck(l) for l in lines)/len(lines),2),
                                    vec_red=round(sum(vec_struck(l,True) for l in lines)/len(lines),2),
                                    ras=round(sum(ras_struck(l) for l in lines)/len(lines),2),n=len(lines))
            else: e['strike'][c]=None
        ents.append(e)
    return ents

SEC={'표제부':'T','갑구':'G','을구':'E'}
def sections(path):
    info,pageinfo,zones,pdf,doc=parse(path)
    res=collections.OrderedDict(); curlist=None; zn=0
    for z in zones:
        if z['hdr'].startswith('목록번호'):
            curlist=z['hdr'][4:]; continue
        if z['band'] in ('표제부','갑구','을구'):
            key=(z['band'],z['sub'] if z['band']=='표제부' else None)
        elif z['band']=='공동담보목록': key=('공동담보목록',None)
        else: key=(z['band'],None)
        if z['band']=='요약': zn+=1; key=('요약',zn)
        ents=build_entries(z,pdf,doc)
        for e in ents: e['list']=curlist if z['band']=='공동담보목록' else None
        L=res.setdefault(key,[])
        for e in ents:
            if e['no'] is None and L:   # 쪽 이어짐: 직전 항목에 병합
                prev=L[-1]
                for c in e['cols']:
                    if e['cols'][c]: prev['cols'][c]=(prev['cols'].get(c,'')+' '+e['cols'][c]).strip()
                    prev['lines'][c]=prev['lines'].get(c,[])+e['lines'][c]
                    a=prev['strike'].get(c); b=e['strike'].get(c)
                    if b:
                        if a is None: prev['strike'][c]=b
                        else:
                            n=a['n']+b['n']
                            prev['strike'][c]={k:round((a[k]*a['n']+b[k]*b['n'])/n,2) for k in ('vec','vec_red','ras')}; prev['strike'][c]['n']=n
                prev['spans']=prev.get('spans',[prev['page']])+[e['page']]
            elif e['no'] is not None:
                e['sec']=key; L.append(e)
    return info,res,zones
