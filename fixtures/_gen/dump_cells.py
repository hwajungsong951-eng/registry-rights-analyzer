#!/usr/bin/env python3
"""정답 xlsx → 셀 단위 골든 JSON (fixtures/xlsx_cells/*.json): 수식 문자열(raw) + 재계산 값(LibreOffice)."""
import openpyxl,json,os,glob
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); out=os.path.join(ROOT,'xlsx_cells'); os.makedirs(out,exist_ok=True)
for p in sorted(glob.glob(os.path.join(ROOT,'xlsx','*.xlsx'))):
    n=os.path.basename(p)[:-5]
    wf=openpyxl.load_workbook(p)['양식']; wv=openpyxl.load_workbook(os.path.join(ROOT,'xlsx_lo',n+'.xlsx'),data_only=True)['양식']
    cells={}
    for row in wf.iter_rows():
        for c in row:
            if c.value is None: continue
            v=wv[c.coordinate].value
            if isinstance(c.value,str) and c.value.startswith('='): cells[c.coordinate]=dict(f=c.value,v=v)
            else: cells[c.coordinate]=dict(v=c.value)
    json.dump(dict(file=n+'.xlsx',merges=sorted(str(m) for m in wf.merged_cells.ranges),scale=wf.page_setup.scale,cells=cells),open(os.path.join(out,n+'.json'),'w'),ensure_ascii=False,indent=1)
    print(n,len(cells),'cells')
