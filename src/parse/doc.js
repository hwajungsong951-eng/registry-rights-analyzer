// 문서 단위 파싱 진입점. 예외는 밖으로 던지지 않고 FAILED 로 돌려준다(P7 격리 전제).
import { buildWordLines } from './lines.js';
import { buildSections } from './entries.js';
import { extractMeta } from './meta.js';
import { parseOwnerSummary, buildSummarySets } from './summary.js';
import { buildLists } from './lists.js';

/**
 * @param {import('../pdf/adapter.js').PageModel|import('../pdf/adapter.js').PageModelPage[]} pageModels
 * @param {object[]} zones buildZones 결과
 */
export function parseDoc(pageModels, zones) {
  try {
    const pages = Array.isArray(pageModels) ? pageModels : pageModels && pageModels.pages;
    if (!Array.isArray(pages) || pages.length === 0) throw new Error('PageModel.pages 가 비었습니다.');

    const meta = {
      ...extractMeta(pages),
      producer: !Array.isArray(pageModels) && pageModels ? pageModels.producer || null : null,
      file: !Array.isArray(pageModels) && pageModels ? pageModels.file || null : null,
    };
    const firstText = buildWordLines(pages[0].words || [], ' ')
      .map((line) => line.text)
      .join('\n');
    const wordCount = pages.reduce((total, page) => total + ((page.words && page.words.length) || 0), 0);

    if (wordCount < 50 || !firstText.includes('고유번호')) return { status: 'FAILED', code: 'E01' };
    if (!firstText.includes('등기사항전부증명서')) return { status: 'FAILED', code: 'E02' };
    if (!meta.type) return { status: 'FAILED', code: 'E03' };
    if (!Array.isArray(zones) || !zones.some((zone) => zone.band === '표제부')) {
      return { status: 'FAILED', code: 'E04' };
    }

    const sections = buildSections(zones, pages);
    return {
      status: 'OK',
      meta,
      sections,
      ownerSummary: parseOwnerSummary(pages),
      summarySets: buildSummarySets(sections),
      lists: buildLists(sections, meta.title_line),
    };
  } catch (error) {
    return {
      status: 'FAILED',
      code: 'E99',
      message: error && error.message ? error.message : String(error),
    };
  }
}
