// 문서 메타: 구분·열람일·소재지 줄·고유번호 (poc6_golden.doc_type/view_date/첫 줄)
import { buildWordLines } from './lines.js';

function pageText(page) {
  return buildWordLines((page && page.words) || [], ' ')
    .map((line) => line.text)
    .join('\n');
}

/**
 * @param {import('../pdf/adapter.js').PageModelPage[]} pages
 * @returns {{type:string|null,view_dates:string[],title_line:string|null,serial:string|null}}
 */
export function extractMeta(pages) {
  const firstText = pages[0] ? pageText(pages[0]) : '';
  const typeMatch = firstText.match(/-\s*(토지|건물|집합건물)\s*-/);
  const titleLine =
    buildWordLines((pages[0] && pages[0].words) || [], ' ')
      .map((line) => line.text.trim())
      .find((text) => /^\[(토지|건물|집합건물)\]/.test(text)) || null;
  const serialMatch = firstText.match(/\d{4}-\d{4}-\d{6}/);

  const dates = new Set();
  for (const page of pages) {
    const text = pageText(page);
    for (const match of text.matchAll(/열람일시\s*:\s*(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/g)) {
      const month = String(Number(match[2])).padStart(2, '0');
      const day = String(Number(match[3])).padStart(2, '0');
      dates.add(`${match[1]}.${month}.${day}.`);
    }
  }

  return {
    type: typeMatch ? typeMatch[1] : null,
    view_dates: [...dates].sort(),
    title_line: titleLine,
    serial: serialMatch ? serialMatch[0] : null,
  };
}
