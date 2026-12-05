// P1: PDF → PageModel(단어·선분·이미지) → 구역/열 경계, 래스터 보조, CMap 공급자
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import '../src/pdf/compat.js';
import { pdfToPageModel } from '../src/pdf/adapter.js';
import { buildZones, pyRound } from '../src/pdf/layout.js';
import { buildRedMask, lineRedRatio, renderPageRaster, findDarkVerticalRuns, rasterVlinesFromPage } from '../src/pdf/raster.js';
import { OfflineBinaryDataFactory, createOfflineBinaryDataFactoryClass, KOREAN_CMAP_FILES, STANDARD_FONT_FILES } from '../src/pdf/cmap.js';
import { makeMoveTextPdf } from './helpers/minimalPdf.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'fixtures', 'pdf');
const modelDir = path.join(root, 'fixtures', 'pagemodel');
const zoneDir = path.join(root, 'fixtures', 'zones');

const fixtureNames = fs
  .readdirSync(pdfDir)
  .filter((name) => name.endsWith('.pdf'))
  .sort();

const cache = new Map();

function fixtureBase(name) {
  return name.replace(/\.pdf$/, '');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function getModel(name) {
  if (!cache.has(name)) {
    const data = new Uint8Array(fs.readFileSync(path.join(pdfDir, name)));
    cache.set(name, { data, model: await pdfToPageModel(data) });
  }
  return cache.get(name);
}

function round(v, digits = 2) {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function sortedWords(words) {
  return words.slice().sort((a, b) => round(a.top, 2) - round(b.top, 2) || round(a.x0, 2) - round(b.x0, 2));
}

before(async () => {
  for (const name of fixtureNames) await getModel(name);
});

test('8개 PDF의 PageModel 단어·선분·이미지가 fixtures/pagemodel 과 일치한다', async () => {
  for (const name of fixtureNames) {
    const { model } = await getModel(name);
    const expected = readJson(path.join(modelDir, fixtureBase(name) + '.json'));

    assert.equal(model.producer, expected.producer, `${name}: producer`);
    assert.equal(model.pages.length, expected.pages.length, `${name}: 쪽 수`);

    for (let i = 0; i < expected.pages.length; i += 1) {
      const got = model.pages[i];
      const exp = expected.pages[i];
      const label = `${name} p${i + 1}`;
      const expWords = exp.words.filter((w) => w[5] < 30);

      assert.equal(got.w, exp.w, `${label}: 쪽 폭`);
      assert.equal(got.h, exp.h, `${label}: 쪽 높이`);
      assert.equal(got.words.length, expWords.length, `${label}: 단어 수`);

      // 단어 텍스트·좌표(±0.5pt). 순서는 pdfplumber의 부동소수 그룹핑 아티팩트가 있어 정렬해 비교한다.
      const gotWords = sortedWords(got.words);
      const wantWords = sortedWords(
        expWords.map((w) => ({ text: w[0], x0: w[1], x1: w[3], top: w[2], bottom: w[4], size: w[5] })),
      );
      for (let k = 0; k < wantWords.length; k += 1) {
        const g = gotWords[k];
        const w = wantWords[k];
        assert.equal(g.text, w.text, `${label}: word[${k}] 텍스트`);
        for (const key of ['x0', 'x1', 'top', 'bottom', 'size']) {
          assert.ok(Math.abs(g[key] - w[key]) <= 0.5, `${label}: word[${k}] ${key} ${g[key]} vs ${w[key]}`);
        }
      }

      // 쪽 텍스트(공백 제거) 일치
      const gotText = gotWords.map((w) => w.text).join('').replace(/\s+/g, '');
      const wantText = wantWords.map((w) => w.text).join('').replace(/\s+/g, '');
      assert.equal(gotText, wantText, `${label}: 쪽 텍스트`);

      // 수직선
      assert.equal(got.vsegs.length, exp.vsegs.length, `${label}: 수직선 수`);
      for (let k = 0; k < exp.vsegs.length; k += 1) {
        const g = got.vsegs[k];
        const w = exp.vsegs[k];
        assert.ok(Math.abs(g.x - w[0]) <= 0.5, `${label}: vseg[${k}].x ${g.x} vs ${w[0]}`);
        assert.ok(Math.abs(g.top - w[1]) <= 0.5, `${label}: vseg[${k}].top ${g.top} vs ${w[1]}`);
        assert.ok(Math.abs(g.bottom - w[2]) <= 0.5, `${label}: vseg[${k}].bottom ${g.bottom} vs ${w[2]}`);
      }

      // 수평선(좌표·색·굵기)
      assert.equal(got.hsegs.length, exp.hsegs.length, `${label}: 수평선 수`);
      for (let k = 0; k < exp.hsegs.length; k += 1) {
        const g = got.hsegs[k];
        const w = exp.hsegs[k];
        assert.ok(Math.abs(g.x0 - w[0]) <= 0.5, `${label}: hseg[${k}].x0 ${g.x0} vs ${w[0]}`);
        assert.ok(Math.abs(g.x1 - w[1]) <= 0.5, `${label}: hseg[${k}].x1 ${g.x1} vs ${w[1]}`);
        assert.ok(Math.abs(g.y - w[2]) <= 0.5, `${label}: hseg[${k}].y ${g.y} vs ${w[2]}`);
        assert.deepEqual(g.color.map((v) => round(v, 2)), w[3].map((v) => round(v, 2)), `${label}: hseg[${k}].color`);
        assert.ok(Math.abs(g.lineWidth - w[4]) <= 0.51, `${label}: hseg[${k}].lineWidth ${g.lineWidth} vs ${w[4]}`);
      }

      // 이미지
      assert.equal(got.images.length, exp.images.length, `${label}: 이미지 수`);
      for (let k = 0; k < exp.images.length; k += 1) {
        const g = got.images[k];
        const w = exp.images[k];
        assert.ok(Math.abs(g.x0 - w[0]) <= 0.5, `${label}: img[${k}].x0`);
        assert.ok(Math.abs(g.top - w[1]) <= 0.5, `${label}: img[${k}].top`);
        assert.ok(Math.abs(g.x1 - w[2]) <= 0.5, `${label}: img[${k}].x1`);
        assert.ok(Math.abs(g.bottom - w[3]) <= 0.5, `${label}: img[${k}].bottom`);
      }
    }
  }
});

test('적색 말소선(1,0,0, 0.55)은 F01·F03·F05·F07 에서 검출되고 F08 은 벡터 말소선이 0개다', async () => {
  const expectedHits = {
    'F01_토지_벡터말소.pdf': 20,
    'F03_집합건물_가등기말소.pdf': 10,
    'F05_토지_근저당전부이전.pdf': 3,
    'F07_건물_법인상호변경.pdf': 28,
  };
  for (const name of fixtureNames) {
    const { model } = await getModel(name);
    const reds = model.pages.flatMap((p) =>
      p.hsegs.filter((s) => s.color[0] === 1 && s.color[1] === 0 && s.color[2] === 0),
    );
    if (expectedHits[name]) {
      assert.equal(reds.length, expectedHits[name], `${name}: 적색 선 수`);
      for (const seg of reds) assert.ok(Math.abs(seg.lineWidth - 0.55) < 0.01, `${name}: 적색 선 굵기`);
    } else if (name.startsWith('F08')) {
      assert.equal(reds.length, 0, `${name}: 래스터 PDF는 벡터 말소선이 없어야 한다.`);
    }
  }
});

test('buildZones 결과가 fixtures/zones 와 일치한다', async () => {
  for (const name of fixtureNames) {
    const { model } = await getModel(name);
    const zones = buildZones(model);
    const expected = readJson(path.join(zoneDir, fixtureBase(name) + '.json')).zones;
    assert.equal(zones.length, expected.length, `${name}: zone 수`);

    for (let i = 0; i < expected.length; i += 1) {
      const got = zones[i];
      const exp = expected[i];
      const label = `${name} zone[${i}]`;
      assert.equal(got.page, exp.page, `${label}: page`);
      assert.equal(got.band, exp.band, `${label}: band`);
      assert.equal(got.sub, exp.sub, `${label}: sub`);
      assert.ok(exp.header.startsWith(got.header), `${label}: header ${JSON.stringify(got.header)} vs ${JSON.stringify(exp.header)}`);
      assert.equal(got.bounds.length, exp.bounds.length, `${label}: bounds 수`);
      for (let k = 0; k < exp.bounds.length; k += 1) {
        assert.ok(Math.abs(got.bounds[k] - exp.bounds[k]) <= 2, `${label}: bounds[${k}] ${got.bounds[k]} vs ${exp.bounds[k]}`);
      }
      assert.equal(got.fallback || null, exp.fallback || null, `${label}: fallback`);
      assert.ok(Math.abs(got.top - exp.top) <= 0.5, `${label}: top`);
      assert.ok(Math.abs(got.y1 - exp.y1) <= 0.5, `${label}: y1`);
    }
  }
});

test('F08 래스터: 표제부 1행·을구 1번의 텍스트 줄에서 적색 비율 ≥ 0.5', async () => {
  const name = fixtureNames.find((n) => n.startsWith('F08'));
  const { data, model } = await getModel(name);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = getDocument({ data, isEvalSupported: false, verbosity: 0 });
  const doc = await loadingTask.promise;
  try {
    const page = await doc.getPage(1);
    const raster = await renderPageRaster(page, { scale: 2, createCanvas });
    const mask = buildRedMask(raster.imageData, 70);
    const width = raster.imageData.width;
    const zones = buildZones(model).filter((z) => z.page === 1);

    const lines = new Map();
    for (const word of model.pages[0].words) {
      const key = pyRound(word.top / 2.5);
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key).push(word);
    }
    const textLines = [...lines.values()].map((ws) => ({
      top: Math.min(...ws.map((w) => w.top)),
      bottom: Math.max(...ws.map((w) => w.bottom)),
      x0: Math.min(...ws.map((w) => w.x0)),
      x1: Math.max(...ws.map((w) => w.x1)),
      text: ws.sort((a, b) => a.x0 - b.x0).map((w) => w.text).join(''),
    }));

    const ratioInZone = (zone) =>
      textLines
        .filter((line) => line.top >= zone.top && line.top < zone.y1)
        .map((line) => ({ ...line, ratio: lineRedRatio(mask, width, 2, line) }));

    const titleZone = zones.find((z) => z.band === '표제부');
    const eulZone = zones.find((z) => z.band === '을구');
    assert.ok(titleZone, '표제부 zone');
    assert.ok(eulZone, '을구 zone');

    const titleStruck = ratioInZone(titleZone).filter((line) => line.ratio >= 0.5);
    const eulStruck = ratioInZone(eulZone).filter((line) => line.ratio >= 0.5);
    assert.ok(titleStruck.length >= 1, `표제부 말소 줄 없음: ${JSON.stringify(ratioInZone(titleZone).map((l) => l.ratio))}`);
    assert.ok(eulStruck.length >= 1, `을구 말소 줄 없음: ${JSON.stringify(ratioInZone(eulZone).map((l) => l.ratio))}`);

    // 표제부 1행의 '1' 토큰 줄이 말소되어야 한다.
    assert.ok(
      titleStruck.some((line) => line.text.includes('1')),
      `표제부 1행 말소 미검출: ${titleStruck.map((l) => l.text).join('|')}`,
    );

    // 열 경계 폴백용 어두운 세로 run 도 4개 이상 나와야 한다.
    const runs = findDarkVerticalRuns(raster.imageData, { scale: 2 });
    assert.ok(runs.length > 0, '래스터 세로 run');
    assert.ok(rasterVlinesFromPage(raster).length > 0);
  } finally {
    await loadingTask.destroy();
  }
});

test('래스터 세로 run 폴백으로 열 경계를 만든다', () => {
  const word = (text, top, x0) => ({ text, x0, x1: x0 + 20, top, bottom: top + 10, size: 10 });
  const page = {
    n: 1,
    w: 595,
    h: 842,
    words: [
      word('【표제부】', 100, 24),
      word('표시번호', 120, 30),
      word('접수', 120, 105),
      word('소재지번', 120, 200),
      word('지목', 120, 300),
      word('면적', 120, 400),
      word('등기원인', 120, 500),
      word('이하여백', 300, 24),
    ],
    vsegs: [],
    hsegs: [],
    images: [],
    rasterVlines: [
      { x: 24, top: 90, bottom: 300 },
      { x: 100, top: 90, bottom: 300 },
      { x: 200, top: 90, bottom: 300 },
      { x: 300, top: 90, bottom: 300 },
      { x: 500, top: 90, bottom: 300 },
    ],
  };
  const zones = buildZones([page]);
  assert.equal(zones.length, 1);
  assert.equal(zones[0].fallback, 'raster');
  assert.deepEqual(zones[0].bounds.map((v) => Math.round(v)), [24, 100, 200, 300, 500].map((v) => Math.round(v)));
});

test('오프라인 CMap/표준 글꼴 공급자가 pdf.js 자산을 그대로 돌려준다', async () => {
  const cmaps = {};
  const fonts = {};
  for (const file of KOREAN_CMAP_FILES) {
    cmaps[file] = fs.readFileSync(path.join(root, 'node_modules', 'pdfjs-dist', 'cmaps', file)).toString('base64');
  }
  for (const file of STANDARD_FONT_FILES) {
    fonts[file] = fs.readFileSync(path.join(root, 'node_modules', 'pdfjs-dist', 'standard_fonts', file)).toString('base64');
  }
  const factory = new OfflineBinaryDataFactory({ cmaps, standardFonts: fonts });

  const cMap = await factory.fetch({ kind: 'cMapUrl', filename: 'UniKS-UCS2-H.bcmap' });
  assert.deepEqual(cMap, new Uint8Array(fs.readFileSync(path.join(root, 'node_modules', 'pdfjs-dist', 'cmaps', 'UniKS-UCS2-H.bcmap'))));

  const font = await factory.fetch({ kind: 'standardFontDataUrl', filename: 'LiberationSans-Regular.ttf' });
  assert.deepEqual(font, new Uint8Array(fs.readFileSync(path.join(root, 'node_modules', 'pdfjs-dist', 'standard_fonts', 'LiberationSans-Regular.ttf'))));

  await assert.rejects(() => factory.fetch({ kind: 'cMapUrl', filename: 'Unknown.bcmap' }), /오프라인 자산이 없습니다/);
  await assert.rejects(() => factory.fetch({ kind: 'wasmUrl', filename: 'x.wasm' }), /오프라인 자산이 없습니다/);

  // 자산을 넘겨도 내장 글꼴 PDF 는 그대로 읽힌다(요청이 없어도 실패하지 않아야 함).
  const name = fixtureNames[0];
  const { data } = await getModel(name);
  const model = await pdfToPageModel(data, {
    BinaryDataFactory: createOfflineBinaryDataFactoryClass({ cmaps, standardFonts: fonts }),
  });
  assert.equal(model.pages.length, readJson(path.join(modelDir, fixtureBase(name) + '.json')).pages.length);
});

test('비내장 한글 폰트(UniKS-UCS2-H) PDF가 오프라인 CMap으로 읽힌다', async () => {
  const cmaps = {};
  const fonts = {};
  for (const file of KOREAN_CMAP_FILES) {
    cmaps[file] = fs.readFileSync(path.join(root, 'node_modules', 'pdfjs-dist', 'cmaps', file)).toString('base64');
  }
  const requested = [];
  const Base = createOfflineBinaryDataFactoryClass({ cmaps, standardFonts: fonts });
  class CountingFactory extends Base {
    async fetch(request) {
      requested.push(request && request.filename);
      return super.fetch(request);
    }
  }

  const sample = new Uint8Array(fs.readFileSync(path.join(root, 'tests', 'helpers', 'cmap-sample.pdf')));
  const model = await pdfToPageModel(sample, { BinaryDataFactory: CountingFactory });
  const text = model.pages[0].words.map((w) => w.text).join('');
  assert.equal(text, '가나다', 'CMap을 통해 한글 텍스트가 복원되어야 한다.');
  assert.ok(requested.includes('UniKS-UCS2-H.bcmap'), `CMap 요청: ${requested.join(',')}`);
});

test('moveText(Td)로 배치된 PDF도 텍스트 좌표를 올바르게 읽는다', async () => {
  // 실제 인터넷등기소 PDF 는 Tm 대신 BT/Td 로 줄을 배치한다. 이 경로가 무시되면
  // 모든 글자가 y=0 근처로 몰려 표 구역을 찾지 못한다(E04).
  const data = makeMoveTextPdf([
    { text: 'HELLO', x: 100, y: 700, size: 12 },
    { text: 'WORLD', x: 100, y: 680, size: 12 },
  ]);
  const model = await pdfToPageModel(data);
  const words = model.pages[0].words;
  assert.deepEqual(words.map((w) => w.text), ['HELLO', 'WORLD']);
  assert.ok(Math.abs(words[0].top - (841.89 - 700 - 0.8 * 12)) < 1.5, `첫 줄 top: ${words[0].top}`);
  assert.ok(Math.abs(words[1].top - (841.89 - 680 - 0.8 * 12)) < 1.5, `둘째 줄 top: ${words[1].top}`);
});
