// 말소 판정 1층: 텍스트 줄마다 벡터 선분·래스터 적색마스크로 struck 여부를 계산한다.
// 색은 보지 않는다(벡터 기하는 선 색과 무관) — 흑백 PDF에서도 같은 판정이 나와야 한다.
// 참조: reference_poc/poc4_parse.build_entries(vec_struck/ras_struck), poc4_eval.judge
import { maxRowCoverage } from '../pdf/raster.js';

const round2 = (value) => Math.round(value * 100) / 100;

/**
 * @typedef {{x0:number,x1:number,top:number,bottom:number,page?:number}} StrikeLine
 * @typedef {{[page:number]:{hsegs:object[],mask:Uint8Array|null,width:number,scale:number}}} StrikeContext
 */

/**
 * 쪽 모델 + 래스터 마스크 → 판정 문맥.
 * masks 는 { [쪽번호]: {mask,width,scale} } (P1 raster.js 로 만든 값). 없으면 벡터만 판정한다.
 * @param {import('../pdf/adapter.js').PageModel|import('../pdf/adapter.js').PageModelPage[]} pageModels
 * @param {Object<number,{mask:Uint8Array,width:number,scale?:number}>} [masks]
 * @returns {StrikeContext}
 */
export function buildStrikeContext(pageModels, masks = {}) {
  const pages = Array.isArray(pageModels) ? pageModels : (pageModels && pageModels.pages) || [];
  const context = { pages: {} };
  for (const page of pages) {
    context.pages[page.n] = { hsegs: page.hsegs || [], mask: null, width: 0, scale: 2 };
  }
  for (const [key, value] of Object.entries(masks || {})) {
    const n = Number(key);
    if (!context.pages[n]) context.pages[n] = { hsegs: [], mask: null, width: 0, scale: 2 };
    if (value && value.mask) {
      context.pages[n].mask = value.mask;
      context.pages[n].width = value.width;
      context.pages[n].scale = value.scale || 2;
    }
  }
  return context;
}

/**
 * 한 줄을 지나는 수평 선분이 줄 폭의 0.6 이상을 덮으면 struck.
 * 줄 본문 y 구간(top+0.25h ~ bottom−0.1h) 밖의 표 테두리는 자연히 제외된다.
 */
export function vectorLineStruck(line, hsegs) {
  const h = line.bottom - line.top;
  const width = line.x1 - line.x0;
  if (!(h > 0) || width <= 0) return false;
  const upper = line.top + 0.25 * h;
  const lower = line.bottom - 0.1 * h;
  for (const seg of hsegs || []) {
    if (!(upper < seg.y && seg.y < lower)) continue;
    const overlap = Math.min(line.x1, seg.x1) - Math.max(line.x0, seg.x0);
    if (overlap >= 0.6 * width) return true;
  }
  return false;
}

/** 래스터 적색 마스크에서 한 행이 줄 폭의 0.5 이상이면 struck. */
export function rasterLineStruck(line, pageContext) {
  if (!pageContext || !pageContext.mask || !pageContext.width) return false;
  const h = line.bottom - line.top;
  const scale = pageContext.scale || 2;
  const ys = Math.floor((line.top + 0.3 * h) * scale);
  const ye = Math.floor((line.bottom - 0.1 * h) * scale) + 1;
  const xs = Math.floor(line.x0 * scale);
  const xe = Math.floor(line.x1 * scale) + 1;
  return maxRowCoverage(pageContext.mask, pageContext.width, xs, xe, ys, ye) >= 0.5;
}

/**
 * 항목 하나의 1층 판정. 쪽 걸침으로 병합된 줄은 줄 수 가중평균이 된다.
 * @returns {{cols:Object<number,{vec:number,ras:number,n:number}>,fullVec:boolean,fullRas:boolean,
 *   partialVec:boolean,partialRas:boolean,partial:boolean,struck:boolean,
 *   struckLineCount:number,lineCount:number}}
 */
export function judgeEntry(entry, context) {
  const cols = {};
  let struckLineCount = 0;
  let lineCount = 0;

  for (const [key, value] of Object.entries((entry && entry.lines) || {})) {
    const column = Number(key);
    const lines = (value || []).filter(Boolean);
    if (!lines.length) continue;

    let vecStruck = 0;
    let rasStruck = 0;
    for (const line of lines) {
      const pageContext = context && context.pages ? context.pages[line.page ?? entry.page] : null;
      if (!pageContext) continue;
      const vec = vectorLineStruck(line, pageContext.hsegs);
      const ras = rasterLineStruck(line, pageContext);
      if (vec) vecStruck += 1;
      if (ras) rasStruck += 1;
      lineCount += 1;
      if (vec || ras) struckLineCount += 1;
    }
    cols[column] = { vec: round2(vecStruck / lines.length), ras: round2(rasStruck / lines.length), n: lines.length };
  }

  const fullVec = [1, 2].some((column) => cols[column] && cols[column].vec >= 0.5);
  const fullRas = [1, 2].some((column) => cols[column] && cols[column].ras >= 0.5);
  const struck = fullVec || fullRas;
  const partialVec =
    !fullVec && Object.entries(cols).some(([column, value]) => Number(column) >= 4 && value.vec > 0);
  const partialRas =
    !fullRas && Object.entries(cols).some(([column, value]) => Number(column) >= 4 && value.ras > 0);

  return {
    cols,
    fullVec,
    fullRas,
    partialVec,
    partialRas,
    partial: !struck && (partialVec || partialRas),
    struck,
    struckLineCount,
    lineCount,
  };
}
