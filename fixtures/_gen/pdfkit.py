#!/usr/bin/env python3
"""합성 등기부 PDF 레이아웃 엔진 (PyMuPDF). 가짜 데이터 전용 — 실제 등기부 내용 없음.
실제 인터넷등기소 '열람용' PDF의 기하(좌표·선·글자 크기)를 흉내낸다. (설계안 v4 부록 F/§3)"""
import pymupdf
FONTFILE='/usr/share/fonts/truetype/sand-box/google/Gothic A1/GothicA1-Regular.ttf'
BOLDFILE='/usr/share/fonts/truetype/sand-box/google/Gothic A1/GothicA1-Bold.ttf'
F=pymupdf.Font(fontfile=FONTFILE)
def tl(s,size=10): return F.text_length(s,fontsize=size)
LH=12.4; PADT=8.0; PADB=10.0; HH=24.7; BOTTOM=762.0
X0,X1=24.3,573.7
BOUNDS={
 'land':[24.3,75.3,156.9,294.5,346.0,432.0,573.7],
 'bld':[24.3,75.3,156.9,300.0,437.0,573.7],
 'gap':[24.3,75.3,177.0,259.0,340.0,573.7],
 'list':[24.3,75.3,259.0,361.0,412.0,493.0,573.7],
 'sum':[24.3,75.3,187.4,263.9,513.8,573.7],
 'site':[24.3,75.3,294.5,360.0,437.0,573.7],
 'right':[24.3,75.3,294.5,437.0,573.7],
}
def _png(w=600,h=4,rgb=(255,0,0)):
    pix=pymupdf.Pixmap(pymupdf.csRGB,pymupdf.IRect(0,0,w,h),False); pix.set_rect(pix.irect,rgb); return pix.tobytes('png')
RED_PNG=_png()
RED=(1,0,0)

class Row:
    def __init__(s,cols,strike=None,partial=None,split=True,size=10):
        s.size=size; s.cols=[list(c) for c in cols]; s.strike=strike; s.partial=partial or {}; s.split=split
    def n(s): return max([len(c) for c in s.cols]+[1])

class Doc:
    def __init__(s,kind,title_line,view_dt,uid,producer=None,raster=False,watermark=True):
        s.doc=pymupdf.open(); s.kind=kind; s.title_line=title_line; s.view=view_dt; s.uid=uid
        s.raster=raster; s.producer=producer; s.watermark=watermark
        s.page=None; s.y=0; s.body_pages=0; s.seg=None
        s.newpage(first=True)
    # ---- 기본 ----
    def text(s,x,top,txt,size=10,color=(0,0,0),bold=False):
        s.page.insert_text((x,top+size*0.82),txt,fontsize=size,fontname='ngb' if bold else 'ng',color=color)
    def newpage(s,first=False):
        s.page=s.doc.new_page(width=595.3,height=841.9)
        s.page.insert_font(fontname='ng',fontfile=FONTFILE); s.page.insert_font(fontname='ngb',fontfile=BOLDFILE)
        if s.watermark: s.page.insert_text((195.7,430),'열 람 용',fontsize=60,fontname='ng',color=(0.88,0.88,0.88))
        if first:
            t=s.kind_title
            s.text(190,69,'등기사항전부증명서(현재 유효사항)',size=17,bold=True)
            s.text(255 if s.kind!='집합건물' else 248,92,'- %s -'%s.kind,size=12)
            s.text(24.3,150,'고유번호 %s'%s.uid,size=10)
            s.text(24.3,162,s.title_line,size=10)
            s.y=182.0
        else:
            s.text(24.3,40,s.title_line,size=10); s.y=58.0
        s.body_pages+=1
    kind_title=''
    def skip_to(s,y): s.y=max(s.y,y)
    def line(s,x0,y0,x1,y1,color=(0,0,0),w=0.4): s.page.draw_line((x0,y0),(x1,y1),color=color,width=w)
    def ensure(s,need):
        if s.y+need>BOTTOM:
            s.end_seg(); s.newpage()
    # ---- 띠/소제목 ----
    def band(s,title,sub=None):
        s.end_seg(); s.ensure(HH*2+PADT+LH*2+PADB+8)
        y=s.y; r=pymupdf.Rect(X0,y,X1,y+HH)
        s.page.draw_rect(r,color=(0,0,0),fill=(0.9,0.9,0.9),width=0.4)
        s.text(49.8,y+6.3,'【 '+title+' 】',size=14,bold=True)
        if sub: s.text(192.6,y+8.4,'( '+sub+' )',size=11)
        s.y=y+HH
    def subline(s,sub):
        s.end_seg(); s.ensure(HH*2+PADT+LH*2+PADB+8)
        y=s.y; s.page.draw_rect(pymupdf.Rect(X0,y,X1,y+HH),color=(0,0,0),fill=(0.95,0.95,0.95),width=0.4)
        s.text(192.6,y+8.4,'( '+sub+' )',size=11); s.y=y+HH
    def oneline(s,txt,size=10,x=None,gap=4):
        s.end_seg(); s.ensure(LH+gap)
        s.text(x if x else X0+6,s.y+gap/2,txt,size=size); s.y+=LH+gap
    def endmark(s):
        s.end_seg(); s.ensure(30); s.y+=8; s.text(213,s.y,'--   이    하    여    백   --',size=11); s.y+=24
    # ---- 표 ----
    def begin_seg(s,bkey,headers,hh=HH):
        b=BOUNDS[bkey]; y=s.y; s.seg=dict(b=b,key=bkey,headers=headers,hh=hh)
        s.page.draw_rect(pymupdf.Rect(X0,y,X1,y+hh),color=(0,0,0),width=0.4)
        for x in b[1:-1]: s.line(x,y,x,y+hh)
        for (c,txt,li) in headers:
            s.text((b[c]+b[c+1])/2-tl(txt)/2,y+PADT+li*LH,txt)
        s.seg['top']=y+hh; s.y=y+hh
    def end_seg(s):
        g=s.seg
        if not g: return
        b=g['b']; y=s.y
        for x in b: s.line(x,g['top'],x,y)
        s.line(X0,y,X1,y); s.seg=None
    def strike_line(s,x0,x1,ytop,size=10):
        y=ytop+size*0.82-size*0.30
        if s.raster:
            s.page.insert_image(pymupdf.Rect(x0,y-0.55,x1,y+0.55),stream=RED_PNG)
        else:
            s.line(x0,y,x1,y,color=RED,w=0.55)
    def draw_row(s,row,cols_lines,first_part):
        g=s.seg; b=g['b']; y=s.y
        n=max([len(c) for c in cols_lines]+[1])
        for c,lines in enumerate(cols_lines):
            for i,t in enumerate(lines):
                if not t: continue
                x=b[c]+(18 if c==0 else 2.5)
                if c==0: x=b[0]+(b[1]-b[0])/2-tl(t,row.size)/2
                w=tl(t,row.size)
                assert x+w<=b[c+1]+1,('텍스트가 칸 폭 초과',t,w,b[c+1]-b[c])
                ty=y+PADT+i*LH
                s.text(x,ty,t,size=row.size)
                full=(row.strike=='full'); part=(c in row.partial and i in row.partial[c])
                if full or part: s.strike_line(x,x+w,ty)
        s.y=y+PADT+n*LH+PADB
    def row(s,row):
        g=s.seg
        n=row.n()
        while True:
            avail=BOTTOM-s.y-PADT-PADB
            k=int(avail//LH)
            if n<=k:
                s.draw_row(row,row.cols,True); return
            if row.split and k>=2:
                part=Row([c[:k] for c in row.cols],row.strike,{c:[i for i in v if i<k] for c,v in row.partial.items()},size=row.size)
                rest=Row([([] if ci==0 else c[k:]) for ci,c in enumerate(row.cols)],row.strike,{c:[i-k for i in v if i>=k] for c,v in row.partial.items()},size=row.size)
                s.draw_row(part,part.cols,True)
                hd=(g['key'],g['headers'],g['hh']); s.end_seg(); s.newpage(); s.begin_seg(*hd)
                row=rest; n=row.n(); continue
            hd=(g['key'],g['headers'],g['hh']); s.end_seg(); s.newpage(); s.begin_seg(*hd)
    def table(s,bkey,headers,rows,hh=HH):
        s.end_seg(); s.ensure(hh+PADT+LH*2+PADB+8); s.begin_seg(bkey,headers,hh)
        for r in rows: s.row(r)
        s.end_seg(); s.y+=14
    # ---- 요약면 ----
    def summary_page(s,out_dt,owners,gap_rows,eul_rows):
        s.end_seg(); s.newpage_summary()
        s.text(180,52,'주요 등기사항 요약 (참고용)',size=14,bold=True)
        s.text(24.3,80,s.title_line,size=10); y=100.0
        s.text(24.3,y,'-  고유번호 %s'%s.uid,size=9); y+=18
        s.text(24.3,y,'1. 소유지분현황 ( 갑구 )',size=11,bold=True); y+=18
        hdrs=[('등기명의인','(주민)등록번호','최종지분','주        소','순위번호')]
        xs=[24.3,150,262,330,500]
        for i,t in enumerate(hdrs[0]): s.text(xs[i],y,t,size=9)
        y+=16
        for (nm,role,idn,share,addr,rank) in owners:
            s.text(xs[0],y,nm,size=9); s.text(xs[0],y+11,'(%s)'%role,size=9)
            s.text(xs[1],y,idn,size=9); s.text(xs[2],y,share,size=9); s.text(xs[3],y,addr,size=9); s.text(xs[4]+10,y,rank,size=9)
            y+=26
        y+=10
        s.text(24.3,y,'2. 소유지분을 제외한 소유권에 관한 사항 ( 갑구 )',size=11,bold=True); y+=16
        s.y=y; s.sumtable(gap_rows)
        s.text(24.3,s.y,'3. ( 근 ) 저당권 및 전세권 등 ( 을구 )',size=11,bold=True); s.y+=16
        s.sumtable(eul_rows)
        s.text(24.3,792,'출력일시 : %s'%out_dt,size=10); s.text(294.7,805,'1/1',size=10)
    def newpage_summary(s):
        s.page=s.doc.new_page(width=595.3,height=841.9)
        s.page.insert_font(fontname='ng',fontfile=FONTFILE); s.page.insert_font(fontname='ngb',fontfile=BOLDFILE)
    def sumtable(s,rows):
        hd=[(0,'순위번호',0),(1,'등기목적',0),(2,'접수정보',0),(3,'주요등기사항',0),(4,'대상소유자',0)]
        s.begin_seg('sum',hd)
        for r in rows: s.row(Row(r,split=False,size=9))
        s.end_seg(); s.y+=14
    # ---- 마무리 ----
    def finish(s,path,footer_total=None):
        N=s.body_pages
        for i in range(N):
            pg=s.doc[i]
            pg.insert_font(fontname='ng',fontfile=FONTFILE)
            pg.insert_text((24.3,779.9+8.2),'열람일시 : %s'%s.view,fontsize=10,fontname='ng')
            pg.insert_text((294.7,792.8+8.2),'%d/%d'%(i+1,N),fontsize=10,fontname='ng')
        md=dict(s.doc.metadata); md['producer']=s.producer or 'iros-fixture'; md['creator']='fixture-gen'; md['author']='';md['title']='synthetic'
        s.doc.set_metadata(md)
        try: s.doc.subset_fonts()
        except Exception as ex: print('subset_fonts 실패',ex)
        s.doc.save(path,garbage=4,deflate=True); s.doc.close()
