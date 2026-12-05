#!/usr/bin/env python3
"""cell_mapping.json 생성: 실제 양식(template_blank.xlsx)의 셀 주소·수식에서 만든다. 설계안 v4 부록 D 를 기계가 읽는 형태로."""
import openpyxl,json,os
ROOT=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ws=openpyxl.load_workbook(os.path.join(ROOT,'template_blank.xlsx'))['양식']
formulas={c.coordinate:c.value for row in ws.iter_rows() for c in row if isinstance(c.value,str) and c.value.startswith('=')}
M=dict(
 _doc='실제 양식(삽입 전) 기준 셀 주소. template_blank.xlsx 는 예시 입력이 제거된 양식. 근거: 설계안 v4 부록 D·§5.6·§8. 행·열을 삽입하면 아래 주소는 규칙(insert 항목)에 따라 이동한다.',
 template=dict(file='template_blank.xlsx',sheet='양식',dimension='A2:S48',orientation='landscape',paper='A4(9)',printScale=70,mergedRanges=sorted(str(m) for m in ws.merged_cells.ranges),mergedCount=len(ws.merged_cells.ranges),
   hiddenColumns=['S'],columnWidths={k:round(v.width,1) for k,v in ws.column_dimensions.items()},
   rowHeights={str(r):ws.row_dimensions[r].height for r in (1,2,3,4,5,6,7,17,18,38,39,40,41,42,43,48)}),
 single=dict(
   title=dict(cell='A2',merged='A2:R2',value='{title} 부동산 권리분석',note='title: 단독=현재 성명(법인=현재 상호), 공유=`성명1·성명2`, 4명 이상=`성명1 외 N명`'),
   asOf=dict(cell='A4',value='(기준 :  {YYYY.MM.DD.})',note='두 칸 공백(`기준 :` 뒤). 그룹 내 가장 최근 열람일(D-6). 끝 점 포함'),
   unitLabel=dict(cell='R4',value='(단위 : 천원)',write=False),
   mortgageAmountRow=dict(row=4,firstCol='M',unit='천원',note='근저당 그룹별 설정액(천원) 숫자'),
   mortgageHeaderRow=dict(row=5,firstCol='M',pattern='{creditor}\\n금{amountK:#,##0}천원\\n채무자:{debtor}\\n({first:YYYY.MM.DD})',note='M5:M6 처럼 행 5:6 병합. 줄바꿈은 셀 내부 개행(\\n)'),
   mortgageSumCell=dict(cell='P4',formula='=SUM(M4:O4)',write=False,note='열 삽입 시 SUM 끝점이 확장되고 셀 위치는 오른쪽으로 이동')),
 blocks=dict(
   land=dict(firstRow=7,lastRow=16,capacity=10,subtotalRow=17,columns=dict(no='A',address='B',category='C',builtYear=None,area='E'),
      blankOnly=['D','G','J'],formulaCols=['F','H','I','K','L'],overflow=dict(mode='insertRows',insertAt=16,modelRow=15,fillFormulaFromModel=['F','H','I','K','L'])),
   building=dict(firstRow=18,lastRow=37,capacity=20,subtotalRow=38,totalRow=39,columns=dict(no='A',address='B',structure='C',builtYear='D',area='E'),
      blankOnly=['D','G','J'],formulaCols=['F','K','L'],sameFloorTwoLines='splitRows',
      ensureFormulas=dict(note='원본은 18~21행만 F·K·L 수식이 있다. 22~37행은 비어 있으므로 모델 행(21행)의 수식을 행 번호만 바꿔 복제',cells=dict(F='+E{r}*0.3025',K='J{r}*3.3058',L='+J{r}*E{r}'),fromRow=22,toRow=37),
      overflow=dict(mode='insertRows',insertAt=37,modelRow=36,fillFormulaFromModel=['F','K','L']))),
 rowCommon=dict(mortgageMark=dict(firstCol='M',defaultCount=3,mark='O'),sumWon=dict(col='P',note='행별 `O` 표시 열의 설정액 합(원 단위, 4행·머리글은 천원)'),owner=dict(col='Q',note='단독=성명, 공유=`성명(1/2), 성명(1/2)`. 행마다 그 PDF의 소유자 표기'),remark=dict(col='R',note='갑구 제한 건수 요약(`갑구 제한: 가압류 1`), 일부이전 검토, 집합건물 `대지권 …`. 건물 비고는 그 PDF 첫 행에만')),
 mortgageColumns=dict(firstCol='M',defaultCount=3,sort='firstSetDateAsc→접수번호→근저당권자명',
   overflow=dict(mode='insertColumns',insertBeforeCol='O',modelCol='N',mergeRows=[5,6],insertCount='nMortgage-3',moveMaxRowFormula='48+insertedRows',scale='floor(70*262/(262+13.3*insertedCols))',warnAbove=8,warnCode='W20',
       steps=['공유수식 개별화(unshare)','병합 전부 해제','행 1..maxRow, 마지막 열→삽입 위치까지 셀 값·서식을 n칸 오른쪽으로 복사(오른쪽부터)','신규 열 서식=모델 열(N) 복제, 값 null','열 너비·숨김 열(S→S+n) 이동, 신규 열 너비=모델 열','병합 재설정: 모든 병합 끝점을 열 이동 규칙으로 이동 + 모델 열(N)의 행 병합(N5:N6)을 신규 열마다 복제','모든 수식의 열 참조: 열번호 ≥ 삽입 위치이면 +n (병합 슬레이브 셀 건너뜀)'])),
 clearBeforeFill=dict(note='template_blank.xlsx 는 이미 비어 있다. 그래도 기록 전 입력 칸을 비워 둔다(수식 셀·병합 슬레이브는 건드리지 않음).',
   cells=['A4','M4','N4','O4','M5','N5','O5'],ranges=['A7:E16','G7:G16','J7:J16','M7:R16','A18:E37','I18:J37','M18:R37'],keepFormulaCells=True),
 formulas=dict(count=len(formulas),list=formulas,note='P4 의 SUM 끝점과 합계 행 SUM 범위는 삽입으로 확장돼야 하고, C43/J43=L39 는 행 삽입 시 L{39+N} 로 이동'),
 writeRules=dict(neverWriteFormulaCells=True,externalBlankColumns=['D(건축년도: API 미사용 시)','G','J'],stringInGJ='금지(#VALUE! 전파)',stripCachedResults=True,fullCalcOnLoad=True,E07='입력 칸 목록에 수식 셀이 포함되면 시작 시 중단',saveAsNew=True,keepHeaderTypos='E6 `㎥`, B46 `43)선순위 설정 금액` 수정 금지(D-16)',safetyBlock='41~47행 자동 입력 없음(D-14)'),
 audit=dict(compareFormulas=True,compareMerges=True,compareRowHeights=True,compareColWidths=True,expectInsertShift=True,expectNoErrorCells=True,expectedMergeCount='31 + 삽입 열 수',checks=['오류 셀 0','합계·소계·총합=입력 합','SUM 끝점 이동','안전액 수식 C/J43=L{39+삽입행} 이동','범위 밖 참조 0','병합 개수']),
 restoreFormulas=dict(note='실제 양식 원본은 토지 9·14행(도로 필지 예시)의 K·L 이 상수(0/`도로`)다. 입력 칸을 비운 뒤 아래 수식이 아닌 셀은 수식으로 복원한다(template_blank.xlsx 는 이미 복원됨).',
   land=dict(rows='7:16',cells=dict(F='+E{r}*0.3025',H='G{r}*3.3058',I='+E{r}*G{r}',K='J{r}*3.3058',L='+J{r}*E{r}')),
   constantsSeenInOriginal=['K9','L9','K14','L14']),
 insertOrder=['건물 행(아래 블록) 먼저','토지 행','근저당 열'],
 expectedOutputExamples=dict(note='정답 셀 단위 값은 fixtures/xlsx_cells/*.json (정답_01..05, 스트레스_01)'))
json.dump(M,open(os.path.join(ROOT,'cell_mapping.json'),'w'),ensure_ascii=False,indent=1); print('cell_mapping.json',len(formulas),'formulas')
