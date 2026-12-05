// 구역(zone)·열 경계 복원 (reference_poc/poc4_parse.py parse 이식, 순수 함수)

/** Python round()와 같은 은행가 반올림 */
export function pyRound(value) {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** 수치 목록을 허용오차로 묶고 평균을 낸다. (poc4.cluster) */
export function cluster(values, tolerance) {
  const sorted = [...values].sort((a, b) => a - b);
  const groups = [];
  for (const value of sorted) {
    if (groups.length && value - groups[groups.length - 1][groups[groups.length - 1].length - 1] <= tolerance) {
      groups[groups.length - 1].push(value);
    } else {
      groups.push([value]);
    }
  }
  return groups.map((group) => group.reduce((sum, v) => sum + v, 0) / group.length);
}

/**
 * 단어 → 줄. row 키는 top/2.5 반올림, 줄 텍스트는 공백 제거.
 * @param {import('./adapter.js').PageModelPage} page
 */
export function buildTextLines(page) {
  const rows = new Map();
  for (const word of page.words) {
    const key = pyRound(word.top / 2.5);
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push(word);
  }
  return [...rows.keys()]
    .sort((a, b) => a - b)
    .map((key) => {
      const words = rows.get(key).slice().sort((a, b) => a.x0 - b.x0);
      return {
        top: Math.min(...words.map((w) => w.top)),
        bottom: Math.max(...words.map((w) => w.bottom)),
        text: words
          .map((w) => w.text)
          .join('')
          .replace(/\s+/g, ''),
        words,
      };
    });
}

function markerCompare(a, b) {
  if (a.top !== b.top) return a.top - b.top;
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
  const av = String(a.value);
  const bv = String(b.value);
  if (av === bv) return 0;
  return av < bv ? -1 : 1;
}

function collectMarkers(lines, ytail) {
  const markers = [];
  for (const line of lines) {
    if (line.top >= ytail - 1) continue;
    const text = line.text;
    const band = text.match(/^【(.+?)】(.*)$/);
    if (band) {
      markers.push({ top: line.top, kind: 'band', value: band[1] });
      const rest = band[2];
      if (rest.startsWith('(') && rest.includes('표시') && rest.length < 30) {
        markers.push({ top: line.top + 0.01, kind: 'sub', value: rest.replace(/^\(+/, '').replace(/\)+$/, '') });
      }
    } else if (text.startsWith('(') && text.includes('표시') && !text.includes('【') && text.length < 30) {
      markers.push({ top: line.top, kind: 'sub', value: text.replace(/^\(+/, '').replace(/\)+$/, '') });
    } else if (/^(표시번호|순위번호|목록번호|일련번호)/.test(text)) {
      markers.push({ top: line.top, kind: 'header', value: text });
    } else if (text.startsWith('주요등기사항요약')) {
      markers.push({ top: line.top, kind: 'summary', value: text });
    } else if (text.includes('이하여백')) {
      markers.push({ top: line.top, kind: 'end', value: text });
    }
  }
  return markers.sort(markerCompare);
}

function findHeaderLine(lines, top) {
  return lines.find((line) => Math.abs(line.top - top) < 2.6) || null;
}

function headerFallbackBounds(headerWords) {
  const xs = new Set();
  for (const w of headerWords) {
    if (w.text.length > 1 && w.x0 > 60) xs.add(pyRound(w.x0 - 3));
  }
  return [24, ...[...xs].sort((a, b) => a - b), 575];
}

/** 래스터에서 얻은 세로 run 목록을 zone 구간으로 잘라 열 경계 후보를 만든다. */
export function rasterBoundsForZone(runs, top, y1, thresholdPx = 60, scale = 2) {
  if (!runs || !runs.length) return [];
  const thresholdPt = thresholdPx / scale;
  const zoneHeight = y1 - top;
  const minOverlap = Math.max(thresholdPt, 0.12 * zoneHeight);
  const xs = [];
  for (const run of runs) {
    const overlap = Math.min(run.bottom, y1) - Math.max(run.top, top);
    if (overlap >= minOverlap) xs.push(run.x);
  }
  return cluster(xs, 2.5);
}

/**
 * 쪽 묶음 → zone 목록. (poc4_parse.parse 의 zone/열 경계 부분)
 * @param {import('./adapter.js').PageModel|import('./adapter.js').PageModelPage[]} pageModels
 * @param {{scale?:number}} [options]
 */
export function buildZones(pageModels, options = {}) {
  const pages = Array.isArray(pageModels) ? pageModels : pageModels.pages;
  const scale = options.scale || 2;
  const zones = [];
  let band = null;
  let sub = null;

  for (const page of pages) {
    const lines = buildTextLines(page);
    const footTops = lines
      .filter((line) => line.text.startsWith('열람일시') || line.text.startsWith('출력일시'))
      .map((line) => line.top);
    const ytail = footTops.length ? Math.min(...footTops) : 9999;
    const markers = collectMarkers(lines, ytail);

    for (let i = 0; i < markers.length; i += 1) {
      const marker = markers[i];
      if (marker.kind === 'band') {
        band = marker.value;
        sub = null;
      } else if (marker.kind === 'sub') {
        sub = marker.value;
      } else if (marker.kind === 'summary') {
        band = '요약';
        sub = null;
      }
      if (marker.kind !== 'header') continue;

      const nextTops = markers
        .slice(i + 1)
        .filter((m) => ['band', 'sub', 'header', 'summary', 'end'].includes(m.kind))
        .map((m) => m.top);
      let y1 = nextTops.length ? Math.min(...nextTops) : ytail;
      y1 = Math.min(y1, ytail);

      const top = marker.top;
      const headerLine = findHeaderLine(lines, top);
      const rawBounds = cluster(
        page.vsegs
          .filter((seg) => Math.min(seg.bottom, y1) - Math.max(seg.top, top - 8) >= 10)
          .map((seg) => seg.x),
        2,
      );

      zones.push({
        page: page.n,
        band,
        sub,
        top,
        y1,
        bounds: rawBounds,
        header: headerLine ? headerLine.text : '',
        fallback: null,
        rawHeaderWords: headerLine ? headerLine.words : [],
        rasterVlines: page.rasterVlines || null,
      });
    }
  }

  // 갑구·을구 6열 경계 차용 후보는 폴백 전(수직선) 경계에서 찾는다 (poc4 parse 1차 루프).
  let lib = null;
  for (const zone of zones) {
    if ((zone.band === '갑구' || zone.band === '을구') && zone.bounds.length === 6) {
      lib = zone.bounds;
      break;
    }
  }

  for (const zone of zones) {
    if (zone.bounds.length < 4) {
      const raster = rasterBoundsForZone(zone.rasterVlines, zone.top, zone.y1, 60, scale);
      if (raster.length >= 4) {
        zone.bounds = raster;
        zone.fallback = 'raster';
      } else {
        zone.bounds = headerFallbackBounds(zone.rawHeaderWords);
        zone.fallback = 'header';
      }
    }
    if ((zone.band === '갑구' || zone.band === '을구') && zone.bounds.length !== 6 && lib) {
      zone.bounds = lib;
      zone.fallback = 'doc-lib';
    }
  }

  return zones;
}
