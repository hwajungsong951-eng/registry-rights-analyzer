// 참고 구현(분석용, 제품 코드 아님): 그룹 JSON → 양식 채우기(행·열 삽입 포함). 설계안 v4 §5.6·§8·부록 D
// 사용: node fill_groups.mjs <groups.json> <template_blank.xlsx> <출력 접두경로>
import ExcelJS from 'exceljs'; import fs from 'fs';
import {insertCols,insertRows,colName,stripCache,unshare} from './lib_insert.mjs';
const [,, inFile, tplFile, outPrefix]=process.argv;
const sheets=JSON.parse(fs.readFileSync(inFile,'utf8'));
const LAND0=7,LAND_MAX=10,BLD0=18,BLD_MAX=20;
const created=[];
for(const [si,S] of sheets.entries()){
  const wb=new ExcelJS.Workbook(); await wb.xlsx.readFile(tplFile);
  const ws=wb.getWorksheet('양식');
  unshare(ws); stripCache(ws);
  const isF=c=>c.value&&typeof c.value==='object'&&c.value.formula;
  const clr=(a)=>{const c=ws.getCell(a); if(!isF(c)&&!(c.isMerged&&c.master.address!==a)) c.value=null;};
  for(const a of ['A4','M4','N4','O4','M5','N5','O5']) clr(a);
  for(let r=7;r<=16;r++) for(const c of 'ABCDEGJMNOPQR') clr(c+r);
  for(let r=18;r<=37;r++) for(const c of 'ABCDEGIJMNOPQR') clr(c+r);
  const nL=S.land.length, nB=S.building.length;
  const addB=Math.max(0,nB-BLD_MAX), addL=Math.max(0,nL-LAND_MAX);
  if(addB) insertRows(ws,37,addB,36,['F','K','L']);       // 아래 블록(건물)부터
  if(addL) insertRows(ws,16,addL,15,['F','H','I','K','L']);
  const bldFirst=BLD0+addL, bldLast=37+addL+addB;
  // 건물 예비 행(22~37)에는 F·K·L 수식이 없다 → 모델 행(bldFirst+3 = 원 21행)에서 복제(ensureFormulas)
  const mdl=ws.getRow(bldFirst+3);
  for(let r=bldFirst+4;r<=bldLast;r++) for(const col of ['F','K','L']){ const c=ws.getCell(col+r); if(!isF(c)){ const f=mdl.getCell(col).value.formula; c.value={formula:f.replace(/(\$?[A-Z]{1,3})(\$?)(\d+)/g,(m,cc,d,rr)=>cc+d+r)}; } }
  const nM=S.mortgages.length, addM=Math.max(0,nM-3);
  if(addM) insertCols(ws,15,addM,14,48+addL+addB);          // 마지막 근저당 열(O) 앞에 삽입 → SUM 끝점 이동
  const mcols=Array.from({length:Math.max(3,nM)},(_,i)=>colName(13+i));
  const pcol=colName(16+addM), qcol=colName(17+addM), rcol=colName(18+addM);
  ws.getCell('A2').value=`${S.title} 부동산 권리분석`;
  ws.getCell('A4').value=`(기준 :  ${S.asof})`;
  S.mortgages.forEach((m,i)=>{ ws.getCell(mcols[i]+'4').value=m.amountK; ws.getCell(mcols[i]+'5').value=m.header; });
  const amt=(marks)=>marks.reduce((a,i)=>a+S.mortgages[i].amount,0);
  S.land.forEach((p,i)=>{ const r=LAND0+i; ws.getCell('A'+r).value=i+1; ws.getCell('B'+r).value=p.address; ws.getCell('C'+r).value=p.category; ws.getCell('E'+r).value=p.area;
    p.marks.forEach(k=>ws.getCell(mcols[k]+r).value='O'); if(p.marks.length) ws.getCell(pcol+r).value=amt(p.marks); ws.getCell(qcol+r).value=p.owner; if(p.remark) ws.getCell(rcol+r).value=p.remark; });
  let seq=0;
  S.building.forEach((p,i)=>{ const r=bldFirst+i; if(p.first){seq++; ws.getCell('A'+r).value=seq; ws.getCell('B'+r).value=p.address;} ws.getCell('C'+r).value=p.struct; ws.getCell('E'+r).value=p.area;
    p.marks.forEach(k=>ws.getCell(mcols[k]+r).value='O'); if(p.marks.length) ws.getCell(pcol+r).value=amt(p.marks); ws.getCell(qcol+r).value=p.owner; if(p.remark) ws.getCell(rcol+r).value=p.remark; });
  if(addM){ ws.pageSetup.scale=Math.floor(70*262/(262+13.3*addM)); }   // 열 추가분만큼 인쇄 배율 하향
  wb.creator='fixture'; wb.lastModifiedBy='fixture'; wb.calcProperties.fullCalcOnLoad=true;
  const fn=`${outPrefix}_${String(si+1).padStart(2,'0')}.xlsx`;
  await wb.xlsx.writeFile(fn); created.push(fn);
  console.log(fn,'| 시트',S.title,'| 삽입 land+'+addL,'bld+'+addB,'col+'+addM);
}
