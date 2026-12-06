// 래스터 보조 판정: 2배율 렌더 → 적색 마스크, 어두운 세로 run(열 경계 폴백).
// 렌더 어댑터(renderPageRaster)와 순수 계산(buildRedMask 등)을 분리한다.

/**
 * @typedef {{data:Uint8ClampedArray|Uint8Array,width:number,height:number}} RgbaImage
 * @typedef {{imageData:RgbaImage,scale:number}} RasterPage
 */

const DEFAULT_SCALE = 2;

function makeBrowserCanvas(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * pdf.js 쪽을 canvas에 렌더한다.
 * @param {any} page
 * @param {{scale?:number, createCanvas?:(w:number,h:number)=>any}} [options]
 * @returns {Promise<RasterPage>}
 */
export async function renderPageRaster(page, options = {}) {
  const scale = options.scale || DEFAULT_SCALE;
  const createCanvas = options.createCanvas || makeBrowserCanvas;
  const viewport = page.getViewport({ scale });
  const width = Math.ceil(viewport.width);
  const height = Math.ceil(viewport.height);
  const canvas = createCanvas(width, height);
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    await page.render({ canvasContext: context, viewport }).promise;
    const imageData = context.getImageData(0, 0, width, height);
    return { imageData, scale };
  } finally {
    // 큰 캔버스를 붙잡지 않도록 픽셀 버퍼를 즉시 비운다(픽셀은 imageData 로 복사됨).
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * 적색 우세 마스크: R - max(G,B) > threshold.
 * @param {RgbaImage} image
 * @param {number} [threshold]
 * @returns {Uint8Array} width*height (1 = red)
 */
export function buildRedMask(image, threshold = 70) {
  const { data, width, height } = image;
  const mask = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < height; i += 1) {
    for (let j = 0; j < width; j += 1, p += 1) {
      const k = p * 4;
      const r = data[k];
      const g = data[k + 1];
      const b = data[k + 2];
      if (r - Math.max(g, b) > threshold) mask[p] = 1;
    }
  }
  return mask;
}

/**
 * 한 픽셀 행에서 [left,right) 구간의 적색 비율 최대값을 구한다.
 * @param {Uint8Array} mask
 * @param {number} width
 * @param {number} leftPx
 * @param {number} rightPx
 * @param {number} topPx
 * @param {number} bottomPx
 */
export function maxRowCoverage(mask, width, leftPx, rightPx, topPx, bottomPx) {
  const left = Math.max(0, Math.floor(leftPx));
  const right = Math.min(width, Math.ceil(rightPx));
  const span = right - left;
  if (span <= 0) return 0;
  let best = 0;
  for (let y = Math.max(0, Math.floor(topPx)); y < Math.min(mask.length / width, Math.ceil(bottomPx)); y += 1) {
    const rowOffset = y * width;
    let count = 0;
    for (let x = left; x < right; x += 1) count += mask[rowOffset + x];
    const ratio = count / span;
    if (ratio > best) best = ratio;
  }
  return best;
}

/**
 * 단어 줄 bbox(pt)에서 적색 비율.
 * @param {Uint8Array} mask
 * @param {number} width
 * @param {number} scale
 * @param {{x0:number,x1:number,top:number,bottom:number}} box
 */
export function lineRedRatio(mask, width, scale, box) {
  return maxRowCoverage(mask, width, box.x0 * scale, box.x1 * scale, box.top * scale, box.bottom * scale);
}

/**
 * 어두운 픽셀(평균 < dark)의 세로 연속 run을 찾는다. 좌표는 pt(좌상단 원점).
 * @param {RgbaImage} image
 * @param {{scale?:number, dark?:number, minRunPx?:number}} [options]
 * @returns {{x:number,top:number,bottom:number,runPx:number}[]}
 */
export function findDarkVerticalRuns(image, options = {}) {
  const scale = options.scale || DEFAULT_SCALE;
  const dark = options.dark ?? 110;
  const minRunPx = options.minRunPx ?? 8;
  const { data, width, height } = image;
  const runs = [];
  for (let x = 0; x < width; x += 1) {
    let start = -1;
    for (let y = 0; y <= height; y += 1) {
      let isDark = false;
      if (y < height) {
        const k = (y * width + x) * 4;
        isDark = (data[k] + data[k + 1] + data[k + 2]) / 3 < dark;
      }
      if (isDark && start < 0) {
        start = y;
      } else if (!isDark && start >= 0) {
        const length = y - start;
        if (length >= minRunPx) {
          runs.push({
            x: (x + 0.5) / scale,
            top: start / scale,
            bottom: y / scale,
            runPx: length,
          });
        }
        start = -1;
      }
    }
  }
  return runs;
}

/** 래스터 페이지에서 열 경계 폴백용 세로 run 목록을 만든다. */
export function rasterVlinesFromPage(rasterPage) {
  return findDarkVerticalRuns(rasterPage.imageData, { scale: rasterPage.scale });
}
