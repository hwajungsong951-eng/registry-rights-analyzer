// pdf.js 어댑터: 브라우저에서 PDF → { pages, firstPageLines } 로 변환한다.
// P0에서는 첫 쪽 텍스트만 확인한다. 좌표·구역 해석은 P1에서 확장한다.
import * as pdfjsLib from 'pdfjs-dist/build/pdf.mjs';
import workerSource from 'pdfjs-dist/build/pdf.worker.min.mjs';

const { GlobalWorkerOptions, getDocument } = pdfjsLib;

let workerObjectUrl = null;

/**
 * pdf.js worker를 별도 파일 없이 Blob URL로 붙인다 (P0 작업 2).
 * file:// 환경에서도 동작해야 하므로 상대 경로 workerSrc를 쓰지 않는다.
 */
export function ensurePdfWorker() {
  if (GlobalWorkerOptions.workerSrc) return GlobalWorkerOptions.workerSrc;
  const blob = new Blob([workerSource], { type: 'text/javascript' });
  workerObjectUrl = URL.createObjectURL(blob);
  GlobalWorkerOptions.workerSrc = workerObjectUrl;
  return workerObjectUrl;
}

export function revokePdfWorker() {
  if (workerObjectUrl) {
    URL.revokeObjectURL(workerObjectUrl);
    workerObjectUrl = null;
    GlobalWorkerOptions.workerSrc = '';
  }
}

/** 텍스트 아이템을 y좌표(반올림) 기준으로 줄로 묶는다. */
export function groupTextItemsIntoLines(items, rowHeight = 2.5) {
  const rows = new Map();
  for (const item of items) {
    if (!item || typeof item.str !== 'string') continue;
    if (!item.str.trim()) continue;
    const transform = item.transform || [1, 0, 0, 1, 0, 0];
    const y = Math.round(transform[5] / rowHeight);
    const x = transform[4];
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push({ x, str: item.str });
  }
  return [...rows.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, parts]) =>
      parts
        .sort((a, b) => a.x - b.x)
        .map((p) => p.str)
        .join('')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}

export async function openPdf(data) {
  ensurePdfWorker();
  const loadingTask = getDocument({
    data,
    isEvalSupported: false,
  });
  const doc = await loadingTask.promise;
  return { loadingTask, doc };
}

/** PDF 바이트 → 쪽 수 + 첫 쪽 텍스트 줄 */
export async function readPdfFirstPage(data) {
  const { loadingTask, doc } = await openPdf(data);
  try {
    const page = await doc.getPage(1);
    const textContent = await page.getTextContent();
    return {
      pages: doc.numPages,
      firstPageLines: groupTextItemsIntoLines(textContent.items),
    };
  } finally {
    await loadingTask.destroy();
  }
}
