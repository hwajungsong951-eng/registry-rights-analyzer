// 구역(zone) → 항목(entry) 묶음. (reference_poc/poc4_parse.build_entries·sections 이식)
import { buildWordLines } from './lines.js';

const NUMBER_TOKEN = /^\d+(-\d+)?$/;
// 공동담보목록 머리글은 2줄이다(생성원인 / 변경·소멸). 머리글 2번째 줄은 본문이 아니다.
const SHARED_LIST_HEADER_WORDS = new Set(['생성원인', '변경/소멸', '변경', '소멸', '/']);

/**
 * @typedef {{no:string|null,page:number,y0:number,y1:number,spans:number[]|null,list:string|null,cols:Object<string,string>,lines:Object<string,object[]>}} Entry
 */

function columnOf(zone, word) {
  const center = (word.x0 + word.x1) / 2;
  for (let c = 0; c + 1 < zone.bounds.length; c += 1) {
    if (zone.bounds[c] - 1 <= center && center < zone.bounds[c + 1] + 1) return c;
  }
  return -1;
}

/**
 * 한 구역의 본문 단어를 열별 항목으로 나눈다.
 * @param {object} zone buildZones 결과
 * @param {import('../pdf/adapter.js').PageModelPage} page
 * @returns {Entry[]}
 */
export function buildEntries(zone, page) {
  const ncol = zone.bounds.length - 1;
  if (ncol <= 0 || !page) return [];

  let body = page.words.filter((w) => w.top >= zone.top - 1 && w.top < zone.y1 - 0.5);
  body = body.filter((w) => w.top > zone.top + 10);
  if (zone.header && zone.header.startsWith('일련번호')) {
    body = body.filter((w) => !(w.top < zone.top + 26 && SHARED_LIST_HEADER_WORDS.has(w.text)));
  }

  const cells = Array.from({ length: ncol }, () => []);
  for (const word of body) {
    const c = columnOf(zone, word);
    if (c >= 0) cells[c].push(word);
  }

  const starts = cells[0]
    .slice()
    .sort((a, b) => a.top - b.top)
    .filter((w) => NUMBER_TOKEN.test(w.text))
    .map((w) => ({ top: w.top, no: w.text }));

  const seq = [];
  const first = starts.length ? starts[0].top - 3 : zone.y1;
  if (first - (zone.top + 8) > 2) seq.push({ y0: zone.top + 8, y1: first, no: null });
  for (let i = 0; i < starts.length; i += 1) {
    seq.push({
      y0: starts[i].top - 3,
      y1: i + 1 < starts.length ? starts[i + 1].top - 3 : zone.y1,
      no: starts[i].no,
    });
  }

  return seq.map(({ y0, y1, no }) => {
    const entry = { no, page: zone.page, y0, y1, spans: null, list: null, cols: {}, lines: {} };
    for (let c = 0; c < ncol; c += 1) {
      const cellWords = cells[c].filter((w) => w.top >= y0 && w.top < y1);
      const lines = buildWordLines(cellWords, ' ');
      // P3 말소 판정이 줄마다 그 줄이 속한 쪽의 선분·래스터를 찾을 수 있게 쪽 번호를 남긴다.
      for (const line of lines) line.page = zone.page;
      entry.lines[c] = lines;
      if (lines.length) entry.cols[c] = lines.map((line) => line.text).join(' ');
    }
    return entry;
  });
}

/** 쪽 걸침 연속 항목을 직전 항목에 병합한다. (poc4 sections 병합부) */
function mergeContinuation(prev, cont) {
  for (const key of Object.keys(cont.lines)) {
    const text = (cont.cols[key] || '').trim();
    if (text) prev.cols[key] = prev.cols[key] ? `${prev.cols[key]} ${text}` : text;
    if (!prev.lines[key]) prev.lines[key] = [];
    prev.lines[key].push(...cont.lines[key]);
  }
  prev.spans = [...(prev.spans || [prev.page]), cont.page];
}

/**
 * zone 목록 → 섹션별 항목. 쪽 걸침이면 같은 키의 직전 항목에 병합한다.
 * @param {object[]} zones
 * @param {import('../pdf/adapter.js').PageModelPage[]} pages
 * @returns {Object<string, Entry[]>}
 */
export function buildSections(zones, pages) {
  const sections = {};
  let curlist = null;
  let summaryIndex = 0;

  for (const zone of zones) {
    if (zone.header && zone.header.startsWith('목록번호')) {
      curlist = zone.header.slice(4);
      continue;
    }

    let key;
    if (zone.band === '표제부' || zone.band === '갑구' || zone.band === '을구') {
      key = `${zone.band}|${zone.band === '표제부' ? zone.sub || '' : ''}`;
    } else if (zone.band === '공동담보목록') {
      key = '공동담보목록|';
    } else {
      key = `${zone.band}|`;
    }
    if (zone.band === '요약') {
      summaryIndex += 1;
      key = `요약|${summaryIndex}`;
    }

    const entries = buildEntries(zone, pages[zone.page - 1]);
    for (const entry of entries) entry.list = zone.band === '공동담보목록' ? curlist : null;

    if (!sections[key]) sections[key] = [];
    const list = sections[key];
    for (const entry of entries) {
      if (entry.no === null) {
        if (list.length) mergeContinuation(list[list.length - 1], entry);
      } else {
        list.push(entry);
      }
    }
  }

  return sections;
}
