// 요약면(소유지분현황)·요약 표 순위번호 (poc6_golden.owner_summary, poc5_semantic.summary_sets)
import { buildWordLines } from './lines.js';

const OWNER_LINE = /^(.+?)\s+(\d{6}-[\d*]{7})\s+(\d+분의\s*\d+|\S+)\s+(.+?)\s+(\d+(?:-\d+)?)$/;

/**
 * 요약면 소유지분현황 행. 이름이 길면 (소유자)/(공유자) 표기가 다음 줄에 오므로 먼저 합친다.
 * @param {import('../pdf/adapter.js').PageModelPage[]} pages
 */
export function parseOwnerSummary(pages) {
  for (const page of pages) {
    const text = buildWordLines((page && page.words) || [], ' ')
      .map((line) => line.text)
      .join('\n');
    const anchor = text.indexOf('소유지분현황');
    if (anchor < 0) continue;

    let section = text.slice(anchor + '소유지분현황'.length);
    const end = section.indexOf('2. 소유지분을 제외');
    if (end >= 0) section = section.slice(0, end);
    section = section.replace(/\n\s*\((소유자|공유자)\)/g, ' ($1)');

    const owners = [];
    for (const line of section.split('\n')) {
      const role = line.match(/\((소유자|공유자)\)/);
      const stripped = line.replace(/\s*\((소유자|공유자)\)/g, '').trim();
      const match = stripped.match(OWNER_LINE);
      if (match && role) {
        owners.push({
          name: match[1],
          role: role[1],
          id: match[2],
          share: match[3],
          addr: match[4],
          rank: match[5],
        });
      }
    }
    return owners;
  }
  return [];
}

/** 요약면 표의 순위번호 목록. sections 의 요약|1, 요약|2 키를 쓴다. */
export function buildSummarySets(sections) {
  const out = {};
  for (const [key, entries] of Object.entries(sections)) {
    if (key.startsWith('요약|')) out[key.slice('요약|'.length)] = entries.map((entry) => entry.no);
  }
  return out;
}
