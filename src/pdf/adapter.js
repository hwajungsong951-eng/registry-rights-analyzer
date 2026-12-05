// pdf.js 어댑터: PDF 바이트 → PageModel(쪽별 단어·선분·이미지).
// 순수 계산은 layout.js/raster.js 가 맡고, 이 파일은 pdf.js 연산자 해석만 담당한다.
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildRedMask, renderPageRaster } from './raster.js';

const { GlobalWorkerOptions, OPS } = pdfjsLib;
const { getDocument } = pdfjsLib;

// OPS 는 이름→번호 맵이므로 번호→이름 역맵을 만든다.
const OP_NAMES = Object.fromEntries(Object.entries(OPS).map(([key, value]) => [value, key]));

/**
 * @typedef {{text:string,x0:number,x1:number,top:number,bottom:number,size:number}} PageWord
 * @typedef {{x:number,top:number,bottom:number}} VerticalSegment
 * @typedef {{x0:number,x1:number,y:number,color:number[],lineWidth:number}} HorizontalSegment
 * @typedef {{x0:number,top:number,x1:number,bottom:number}} ImageBox
 * @typedef {{n:number,w:number,h:number,words:PageWord[],vsegs:VerticalSegment[],hsegs:HorizontalSegment[],images:ImageBox[],rasterVlines?:number[]}} PageModelPage
 * @typedef {{producer:string|null,pages:PageModelPage[]}} PageModel
 */

let workerObjectUrl = null;

/** pdf.js worker를 별도 파일 없이 Blob URL로 붙인다. Node(pdf.js worker 비활성)에서는 건너뛴다. */
export function ensurePdfWorker(workerSource) {
  if (GlobalWorkerOptions.workerSrc) return GlobalWorkerOptions.workerSrc;
  if (typeof Worker === 'undefined' || !workerSource) return '';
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

// ---------- 행렬 ----------
const IDENTITY = [1, 0, 0, 1, 0, 0];

function toMatrix(value) {
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    if (value.length === 6) return Array.from(value, Number);
    if (value.length === 1) return toMatrix(value[0]);
  }
  if (value && typeof value === 'object') {
    const keys = ['0', '1', '2', '3', '4', '5'];
    if (keys.every((k) => k in value)) return keys.map((k) => Number(value[k]));
  }
  return IDENTITY.slice();
}

function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function applyMatrix(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

// ---------- 색 ----------
function parseColor(value) {
  if (typeof value === 'string' && value.startsWith('#')) {
    const hex = value.slice(1);
    if (hex.length === 6) {
      return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    }
    if (hex.length === 3) {
      return [0, 1, 2].map((i) => parseInt(hex[i] + hex[i], 16) / 255);
    }
  }
  if (typeof value === 'number') return [value, value, value];
  if (Array.isArray(value) && value.length >= 3) {
    return [Number(value[0]), Number(value[1]), Number(value[2])];
  }
  if (Array.isArray(value) && value.length === 1) {
    return [Number(value[0]), Number(value[0]), Number(value[0])];
  }
  return [0, 0, 0];
}

function roundColor(color) {
  return color.map((v) => Math.round(v * 100) / 100);
}

// ---------- 경로 해석 ----------
function decodePath(data) {
  const commands = [];
  let hasCurve = false;
  if (!data) return { commands, hasCurve };
  const flat = data[0] instanceof Float32Array || (Array.isArray(data[0]) && data.length === 1) ? data[0] : data;
  for (let i = 0; i < flat.length; ) {
    const op = flat[i++];
    if (op === 0 || op === 1) commands.push([op, flat[i++], flat[i++]]);
    else if (op === 2) {
      hasCurve = true;
      commands.push([op, flat[i++], flat[i++], flat[i++], flat[i++], flat[i++], flat[i++]]);
    } else if (op === 3) {
      hasCurve = true;
      commands.push([op, flat[i++], flat[i++], flat[i++], flat[i++]]);
    } else if (op === 4) commands.push([op]);
    else {
      hasCurve = true;
      break;
    }
  }
  return { commands, hasCurve };
}

function isClosedRect(points, commands) {
  if (points.length !== 4 || !commands.some((c) => c[0] === 4)) return false;
  const xs = new Set(points.map((p) => Math.round(p[0] * 100) / 100));
  const ys = new Set(points.map((p) => Math.round(p[1] * 100) / 100));
  return xs.size === 2 && ys.size === 2;
}

// ---------- 쪽 해석 ----------
/**
 * @param {any} page pdf.js PDFPageProxy
 * @param {number} pageNo
 */
async function readPage(page, pageNo) {
  // TODO(P9): 회전(Rotate) 페이지는 viewport 회전행렬을 좌표에 반영해야 한다. 픽스처는 회전 0.
  const viewport = page.getViewport({ scale: 1 });
  const W = viewport.width;
  const H = viewport.height;
  const [textContent, opList] = await Promise.all([page.getTextContent(), page.getOperatorList()]);

  const words = [];
  const vsegs = [];
  const hsegs = [];
  const images = [];
  let hasCurve = false;

  let ctm = IDENTITY.slice();
  const stack = [];
  let textMatrix = IDENTITY.slice();
  let leading = 0;
  let fontSize = 0;
  let charSpacing = 0;
  let wordSpacing = 0;
  let hScale = 1;
  let textRise = 0;
  let strokeColor = [0, 0, 0];
  let fillColor = [0, 0, 0];
  let lineWidth = 1;

  const glyphs = [];
  const nameOf = (fn) => OP_NAMES[fn];

  const addSegment = (x0, y0, x1, y1, isFill, isRect, rectHeight) => {
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    if (dx < 0.8 && dy > 3) {
      vsegs.push({ x: x0, top: H - Math.max(y0, y1), bottom: H - Math.min(y0, y1) });
    } else if (dy < 0.8 && dx > 3) {
      const color = roundColor(isFill ? fillColor : strokeColor);
      hsegs.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), y: H - y0, color, lineWidth: isRect ? rectHeight : lineWidth });
    }
  };

  for (let i = 0; i < opList.fnArray.length; i += 1) {
    const name = nameOf(opList.fnArray[i]);
    const args = opList.argsArray[i];
    switch (name) {
      case 'save':
        stack.push(ctm.slice());
        break;
      case 'restore':
        ctm = stack.pop() || IDENTITY.slice();
        break;
      case 'transform':
        ctm = multiply(ctm, toMatrix(args));
        break;
      case 'beginText':
        // BT 는 텍스트/줄 행렬을 단위행렬로 초기화한다(실제 PDF 는 moveText 를 쓴다).
        textMatrix = IDENTITY.slice();
        break;
      case 'setTextMatrix':
        textMatrix = toMatrix(args);
        break;
      case 'moveText':
        // Td: 현재 줄 행렬 기준으로 이동한다.
        textMatrix = multiply(textMatrix, [1, 0, 0, 1, Number(args[0]) || 0, Number(args[1]) || 0]);
        break;
      case 'setLeading':
        leading = Number(args[0]) || 0;
        break;
      case 'nextLine':
        // T*: 다음 줄로 이동한다.
        textMatrix = multiply(textMatrix, [1, 0, 0, 1, 0, -leading]);
        break;
      case 'setFont':
        fontSize = Number(args[1]) || 0;
        break;
      case 'setCharSpacing':
        charSpacing = Number(args[0]) || 0;
        break;
      case 'setWordSpacing':
        wordSpacing = Number(args[0]) || 0;
        break;
      case 'setHScale':
        hScale = (Number(args[0]) || 100) / 100;
        break;
      case 'setTextRise':
        textRise = Number(args[0]) || 0;
        break;
      case 'setLineWidth':
        lineWidth = Number(args[0]) || 0;
        break;
      case 'setStrokeRGBColor':
        strokeColor = parseColor(args[0]);
        break;
      case 'setFillRGBColor':
        fillColor = parseColor(args[0]);
        break;
      case 'setStrokeGray':
        strokeColor = [Number(args[0]), Number(args[0]), Number(args[0])];
        break;
      case 'setFillGray':
        fillColor = [Number(args[0]), Number(args[0]), Number(args[0])];
        break;
      case 'showText': {
        const list = Array.isArray(args[0]) ? args[0] : args;
        const full = multiply(ctm, textMatrix);
        const scaleX = Math.hypot(full[0], full[1]);
        const size = fontSize * Math.hypot(full[2], full[3]);
        const baseline = full[5] + textRise;
        let pen = 0;
        for (const glyph of list) {
          const glyphWidth = ((Number(glyph.width) || 0) / 1000) * fontSize;
          const advance = (glyphWidth + charSpacing + (glyph.isSpace ? wordSpacing : 0)) * hScale;
          if (glyph.unicode && glyph.unicode.trim()) {
            const x = full[4] + full[0] * pen;
            const y = baseline + full[1] * pen;
            glyphs.push({
              text: glyph.unicode,
              x0: x,
              x1: x + glyphWidth * hScale * scaleX,
              top: H - y - 0.8 * size,
              bottom: H - y + 0.2 * size,
              size,
            });
          }
          pen += advance;
        }
        break;
      }
      case 'constructPath': {
        const paintOp = args[0];
        const decoded = decodePath(args[1]);
        const commands = decoded.commands;
        if (decoded.hasCurve) hasCurve = true;
        // 곡선(curveTo/quadratic)은 직선 근사하지 않고 건너뛴다. 경고 대상으로 표시한다.
        const points = commands
          .filter((c) => c[0] === 0 || c[0] === 1)
          .map((c) => applyMatrix(ctm, c[1], c[2]));
        const isFill = paintOp === OPS.fill || paintOp === OPS.eoFill || paintOp === OPS.fillStroke;
        if (isClosedRect(points, commands)) {
          const xs = points.map((p) => p[0]);
          const ys = points.map((p) => p[1]);
          const x0 = Math.min(...xs);
          const x1 = Math.max(...xs);
          const y0 = Math.min(...ys);
          const y1 = Math.max(...ys);
          const w = x1 - x0;
          const h = y1 - y0;
          if (w < 1.2 && h > 3) {
            vsegs.push({ x: (x0 + x1) / 2, top: H - y1, bottom: H - y0 });
          } else if (h < 1.2 && w > 3) {
            const color = roundColor(isFill ? fillColor : strokeColor);
            hsegs.push({ x0, x1, y: H - (y0 + y1) / 2, color, lineWidth: Math.round(h * 100) / 100 });
          }
        } else {
          for (let k = 0; k + 1 < points.length; k += 1) {
            addSegment(points[k][0], points[k][1], points[k + 1][0], points[k + 1][1], isFill, false, 0);
          }
        }
        break;
      }
      case 'paintImageXObject':
      case 'paintInlineImageXObject':
      case 'paintImageMaskXObject': {
        const corners = [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ].map(([x, y]) => applyMatrix(ctm, x, y));
        const xs = corners.map((p) => p[0]);
        const ys = corners.map((p) => p[1]);
        images.push({
          x0: Math.min(...xs),
          x1: Math.max(...xs),
          top: H - Math.max(...ys),
          bottom: H - Math.min(...ys),
        });
        break;
      }
      default:
        break;
    }
  }

  // 글자 → 단어 (pdfplumber extract_words: x_tolerance 1.5, y_tolerance 3, 워터마크 size>=30 제외)
  let current = null;
  for (const g of glyphs) {
    if (g.size >= 30) {
      current = null;
      continue;
    }
    if (!current || Math.abs(g.top - current.top) > 3 || g.x0 - current.x1 > 1.5) {
      current = { ...g };
      words.push(current);
    } else {
      current.text += g.text;
      current.x1 = Math.max(current.x1, g.x1);
      current.bottom = Math.max(current.bottom, g.bottom);
    }
  }
  words.sort((a, b) => a.top - b.top || a.x0 - b.x0);
  for (const w of words) {
    w.top = round2(w.top);
    w.bottom = round2(w.bottom);
    w.x0 = round2(w.x0);
    w.x1 = round2(w.x1);
    w.size = round2(w.size);
  }
  // textContent는 어댑터 진단용(단어 수 확인). 좌표는 연산자 해석 결과를 쓴다.
  void textContent;

  return {
    n: pageNo,
    w: round2(W),
    h: round2(H),
    rotation: Number(page.rotate || 0),
    curves: hasCurve,
    words,
    vsegs,
    hsegs,
    images,
  };
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function pdfHeaderVersion(bytes) {
  const head = String.fromCharCode(...Array.from(bytes.slice(0, 32)));
  const match = /%PDF-(\d+\.\d+)/.exec(head);
  return match ? match[1] : '';
}

/**
 * PDF 바이트 → PageModel.
 * @param {Uint8Array|ArrayBuffer} data
 * @param {{binaryDataFactory?: any}} [options]
 * @returns {Promise<PageModel>}
 */
export async function pdfToPageModel(data, options = {}) {
  ensurePdfWorker();
  // File/Blob 을 직접 받아도 처리한다.
  const input = data && typeof data.arrayBuffer === 'function' && !(data instanceof Uint8Array) ? await data.arrayBuffer() : data;
  // pdf.js가 worker로 buffer를 transfer 하므로 호출자의 바이트를 보존한다.
  // Buffer는 Uint8Array 하위형이지만 pdf.js 6이 거부하므로 일반 Uint8Array로 복사한다.
  const bytes = input instanceof Uint8Array ? new Uint8Array(input) : new Uint8Array(input).slice();
  const params = {
    data: bytes,
    isEvalSupported: false,
    useWorkerFetch: false,
    verbosity: 0,
  };
  if (options.BinaryDataFactory) params.BinaryDataFactory = options.BinaryDataFactory;
  const loadingTask = getDocument(params);
  const doc = await loadingTask.promise;
  try {
    const meta = await doc.getMetadata();
    const pages = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      pages.push(await readPage(await doc.getPage(n), n));
    }
    const info = (meta && meta.info) || {};
    return {
      producer: info.Producer || null,
      info: {
        Producer: info.Producer || '',
        Creator: info.Creator || '',
        Title: info.Title || '',
        Author: info.Author || '',
      },
      pdfVersion: info.PDFFormatVersion || pdfHeaderVersion(bytes),
      pages,
    };
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * PDF 바이트 → 쪽별 적색 마스크. Print-To-PDF(래스터 말소선) 보조 판정에만 쓴다.
 * @param {Uint8Array|ArrayBuffer|Blob|File} data
 * @param {{scale?:number, threshold?:number, createCanvas?:(w:number,h:number)=>any, BinaryDataFactory?:any}} [options]
 * @returns {Promise<Object<number,{mask:Uint8Array,width:number,scale:number}>>}
 */
export async function pdfToRasterMasks(data, options = {}) {
  ensurePdfWorker();
  const input = data && typeof data.arrayBuffer === 'function' && !(data instanceof Uint8Array) ? await data.arrayBuffer() : data;
  const bytes = input instanceof Uint8Array ? input.slice() : new Uint8Array(input).slice();
  const params = {
    data: bytes,
    isEvalSupported: false,
    useWorkerFetch: false,
    verbosity: 0,
  };
  if (options.BinaryDataFactory) params.BinaryDataFactory = options.BinaryDataFactory;
  const loadingTask = getDocument(params);
  const doc = await loadingTask.promise;
  const masks = {};
  try {
    const scale = options.scale || 2;
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const raster = await renderPageRaster(page, { scale, createCanvas: options.createCanvas });
      masks[n] = {
        mask: buildRedMask(raster.imageData, options.threshold == null ? 70 : options.threshold),
        width: raster.imageData.width,
        scale: raster.scale,
      };
    }
  } finally {
    await loadingTask.destroy();
  }
  return masks;
}

/** P0 화면 호환: 첫 쪽 텍스트 줄. */
export async function readPdfFirstPage(data, options = {}) {
  const model = await pdfToPageModel(data, options);
  const page = model.pages[0];
  const rows = new Map();
  for (const word of page.words) {
    const key = Math.round(word.top / 2.5);
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push(word);
  }
  const lines = [...rows.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, ws]) =>
      ws
        .sort((a, b) => a.x0 - b.x0)
        .map((w) => w.text)
        .join(' '),
    );
  return { pages: model.pages.length, firstPageLines: lines };
}
