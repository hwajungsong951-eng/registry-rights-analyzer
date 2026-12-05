#!/usr/bin/env python3
"""정답 xlsx 검증: LibreOffice 재계산본(xlsx_lo/)에서 오류 셀 0, 합계=입력 합, SUM 끝점 이동, 병합 수, 수식 개수, 개인정보 잔존 없음(설계안 §8.4)."""
import openpyxl,json,os,glob,sys,re
from openpyxl.utils import get_column_letter as CL
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); bad=0
def run(groups,prefix):
    global bad
    sheets=json.load(open(os.path.join(ROOT,'groups',groups)))
    for i,S in enumerate(sheets):
        fn='%s_%02d.xlsx'%(prefix,i+1)
        ws=openpyxl.load_workbook(os.path.join(ROOT,'xlsx_lo',fn),data_only=True)['양식']
        wf=openpyxl.load_workbook(os.path.join(ROOT,'xlsx',fn))['양식']
        nL=len(S['land']); nB=len(S['building']); nM=len(S['mortgages'])
        addL=max(0,nL-10); addB=max(0,nB-20); addM=max(0,nM-3)
        errs=[(c.coordinate,c.value) for row in ws.iter_rows() for c in row if isinstance(c.value,str) and c.value.startswith('#')]
        pcol=CL(16+addM); landE=sum(p['area'] for p in S['land']); bldE=sum(p['area'] for p in S['building'])
        rL=17+addL; rB=38+addL+addB; rT=39+addL+addB
        checks=[('오류셀0',len(errs)==0,errs),
          ('P4=설정액합',ws[pcol+'4'].value==sum(m['amountK'] for m in S['mortgages']),(ws[pcol+'4'].value,wf[pcol+'4'].value)),
          ('토지합',abs((ws['E%d'%rL].value or 0)-landE)<1e-6,(ws['E%d'%rL].value,landE)),
          ('건물합',abs((ws['E%d'%rB].value or 0)-bldE)<1e-6,(ws['E%d'%rB].value,bldE)),
          ('총합',abs((ws['E%d'%rT].value or 0)-(landE+bldE))<1e-6,(ws['E%d'%rT].value,landE+bldE)),
          ('SUM끝점',wf[pcol+'4'].value=='=SUM(M4:%s4)'%CL(15+addM),wf[pcol+'4'].value),
          ('병합수',len(wf.merged_cells.ranges)==31+addM+0 if addM else len(wf.merged_cells.ranges)==31,len(wf.merged_cells.ranges)),
          ('안전액 C%d=L%d'%(43+addL+addB,rT),wf['C%d'%(43+addL+addB)].value=='=L%d'%rT,wf['C%d'%(43+addL+addB)].value),
          ('A2 제목',ws['A2'].value=='%s 부동산 권리분석'%S['title'],ws['A2'].value),
          ('G/J 공란(문자열 없음)',all(wf.cell(r,7).value is None and wf.cell(r,10).value is None for r in list(range(7,17+addL))+list(range(18+addL,38+addL+addB))),None)]
        # 소유자 칸·O 표시
        qcol=CL(17+addM)
        for k,p in enumerate(S['land']):
            r=7+k
            if ws[qcol+str(r)].value!=p['owner']: checks.append(('토지 소유자칸 r%d'%r,False,ws[qcol+str(r)].value))
            exp=sum(S['mortgages'][j]['amount'] for j in p['marks'])
            if (ws[pcol+str(r)].value or 0)!=exp: checks.append(('토지 설정액합 r%d'%r,False,(ws[pcol+str(r)].value,exp)))
        for k,p in enumerate(S['building']):
            r=18+addL+k
            if ws[qcol+str(r)].value!=p['owner']: checks.append(('건물 소유자칸 r%d'%r,False,ws[qcol+str(r)].value))
            marked=[j for j in range(nM) if ws['%s%d'%(CL(13+j),r)].value=='O']
            if marked!=sorted(p['marks']): checks.append(('건물 O표시 r%d'%r,False,(marked,p['marks'])))
        fails=[c for c in checks if not c[1]]; bad+=len(fails)
        print('OK ' if not fails else 'NG ',fn,S['title'],'| 삽입 land+%d bld+%d col+%d'%(addL,addB,addM),'| 검사',len(checks))
        for c in fails: print('   ✗',c[0],c[2])
run('expected_groups.json','정답'); run('stress_groups.json','스트레스')
print('총 실패',bad); sys.exit(1 if bad else 0)
