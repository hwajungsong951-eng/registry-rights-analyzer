// 분석용 라이브러리(제품 코드 아님): ExcelJS 행·열 삽입 + 수식/병합/서식 후처리. PoC-2/PoC-7
import ExcelJS from 'exceljs';
export const colNum=(s)=>s.split('').reduce((a,c)=>a*26+c.charCodeAt(0)-64,0);
export const colName=(n)=>{let s='';while(n>0){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=Math.floor((n-1)/26);}return s;};
export function shiftRef(f,axis,at,n){
  return f.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)/g,(m,d1,c,d2,r)=>{
    if(axis==='row'){r=+r; return d1+c+d2+(r>=at? r+n : r);}
    const cn=colNum(c); return d1+(cn>=at? colName(cn+n):c)+d2+r;
  });
}
export function unshare(ws){ ws.eachRow(r=>r.eachCell(c=>{ const v=c.value; if(v&&typeof v==='object'&&v.sharedFormula){ c.value={formula:c.formula}; } })); }
export function stripCache(ws){ ws.eachRow(r=>r.eachCell(c=>{ if(c.isMerged&&c.master.address!==c.address)return; const v=c.value; if(v&&typeof v==='object'&&v.formula) c.value={formula:v.formula}; })); }
function remapFormulas(ws,axis,at,n){
  ws.eachRow({includeEmpty:false},r=>r.eachCell({includeEmpty:false},c=>{
    if(c.isMerged&&c.master.address!==c.address)return;       // 병합 슬레이브 건너뜀(이중 이동 방지)
    const v=c.value; if(v&&typeof v==='object'&&v.formula) c.value={formula:shiftRef(v.formula,axis,at,n)};
  }));
}
const clone=(o)=>JSON.parse(JSON.stringify(o));
// 열 삽입: 'at'(1-기반) 위치에 n열. 모델 열(modelCol)의 서식·너비·병합 패턴(행 5:6)을 복제.
export function insertCols(ws,at,n,modelCol,maxRow){
  unshare(ws);
  const merges=[...ws.model.merges]; merges.forEach(m=>ws.unMergeCells(m));
  const widths={},hidden={}; const lastCol=ws.columnCount;
  for(let c=1;c<=lastCol+n;c++){ const col=ws.getColumn(c); }
  const orig=[]; for(let c=1;c<=lastCol;c++){ const col=ws.getColumn(c); orig[c]={w:col.width,h:col.hidden}; }
  // 셀 이동(오른쪽부터)
  for(let r=1;r<=maxRow;r++){
    const row=ws.getRow(r);
    for(let c=lastCol;c>=at;c--){
      const s=row.getCell(c), d=row.getCell(c+n);
      d.value=s.value; d.style=clone(s.style);
    }
    for(let k=0;k<n;k++){ const d=row.getCell(at+k), m=row.getCell(modelCol); d.value=null; d.style=clone(m.style); }
  }
  // 열 너비·숨김
  for(let c=lastCol;c>=at;c--){ const col=ws.getColumn(c+n); col.width=orig[c].w; col.hidden=!!orig[c].h; }
  for(let k=0;k<n;k++){ const col=ws.getColumn(at+k); col.width=orig[modelCol].w; col.hidden=false; }
  // 병합 복원(이동) + 새 열의 머리글 병합(모델 열의 병합 패턴 복제)
  merges.forEach(m=>ws.mergeCells(shiftRef(m,'col',at,n)));
  const mm=merges.filter(m=>{const [a,b]=m.split(':');return a.replace(/\d+/,'')===colName(modelCol)&&b.replace(/\d+/,'')===colName(modelCol);});
  for(let k=0;k<n;k++) for(const m of mm){ const [a,b]=m.split(':'); const cl=colName(at+k); ws.mergeCells(cl+a.replace(/^[A-Z]+/,'')+':'+cl+b.replace(/^[A-Z]+/,'')); }
  remapFormulas(ws,'col',at,n);
}
// 행 삽입: 'at' 위치에 n행(합계 범위 '안'에서 삽입해야 SUM 범위 확장). 모델 행 서식·높이·수식 복제.
export function insertRows(ws,at,n,modelRow,formulaCols,lastCol=19){
  unshare(ws);
  const merges=[...ws.model.merges]; merges.forEach(m=>ws.unMergeCells(m));
  ws.spliceRows(at,0,...Array.from({length:n},()=>[]));
  merges.forEach(m=>ws.mergeCells(shiftRef(m,'row',at,n)));
  remapFormulas(ws,'row',at,n);
  const mr=modelRow>=at?modelRow+n:modelRow, model=ws.getRow(mr);
  for(let r=at;r<at+n;r++){
    const row=ws.getRow(r); row.height=model.height;
    for(let c=1;c<=lastCol;c++){ row.getCell(c).style=clone(model.getCell(c).style); }
    for(const col of formulaCols){ const f=model.getCell(col).value; if(f&&f.formula) row.getCell(col).value={formula:f.formula.replace(/(\$?[A-Z]{1,3})(\$?)(\d+)/g,(m,cc,d,rr)=>cc+d+r)}; }
  }
}
