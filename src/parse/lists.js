// 공동담보목록 현황 (poc6_golden.build 의 lists 부분)

const stripSpaces = (text) => (text || '').replace(/\s+/g, '');

/**
 * @param {Object<string, object[]>} sections
 * @param {string|null} titleLine 첫 쪽 소재지 줄
 */
export function buildLists(sections, titleLine) {
  const entries = sections['공동담보목록|'] || [];
  const header = titleLine ? stripSpaces(titleLine) : null;
  const lists = {};

  for (const entry of entries) {
    const key = entry.list;
    if (!lists[key]) lists[key] = { rows: 0, active: 0, match: [], active_texts: [] };
    const info = lists[key];
    const gone = Boolean((entry.cols[5] || '').trim());
    info.rows += 1;
    if (!gone) info.active += 1;
    const text = stripSpaces(entry.cols[1]);
    if (!gone) info.active_texts.push(text);
    if (header && text === header) info.match.push([entry.no, gone ? '소멸' : '유효']);
  }

  return lists;
}
