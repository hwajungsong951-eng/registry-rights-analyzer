// 인증키 3모드(사용 안 함/내장/직접 입력)·우선순위·인코딩, API별 모의 응답·동시성·실패 격리.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import '../src/pdf/compat.js';
import { runBatch } from '../src/batch/pipeline.js';
import { resolveBuildingYears } from '../src/api/bldreg.js';
import { resolveLandPrices } from '../src/api/landprice.js';
import { encodeKeyParam, keyMode, selectKey } from '../src/api/key.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'fixtures', 'pdf');
const templateBuf = fs.readFileSync(path.join(root, 'template_blank.xlsx'));
const mapping = JSON.parse(fs.readFileSync(path.join(root, 'cell_mapping.json'), 'utf8'));
const normalNames = fs.readdirSync(pdfDir).filter((name) => name.endsWith('.pdf')).sort();
const file = (name) => ({ name, data: new Uint8Array(fs.readFileSync(path.join(pdfDir, name))) });

const buildingDoc = (n = 1) => ({
  file: `B${n}`,
  type: '건물',
  properties: [{ kind: 'building', address: `서울특별시 종로구 청운동 ${n}` }],
});
const landDoc = (n = 1) => ({
  file: `L${n}`,
  type: '토지',
  properties: [{ kind: 'land', address: `서울특별시 종로구 청운동 ${n}` }],
});

const singleTitle = JSON.stringify({
  response: {
    header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' },
    body: { items: { item: { dongNm: '', useAprDay: '20260215', platPlc: '서울특별시 종로구 청운동 1' } } },
  },
});
const emptyTitle = JSON.stringify({
  response: { header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' }, body: { items: { item: [] } } },
});
const keyErrorTitle = JSON.stringify({
  response: {
    header: {
      resultCode: '30',
      resultMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR',
    },
  },
});
const jsonResponse = (body) => ({ ok: true, status: 200, text: async () => body });

test('키 인코딩: %가 있으면 그대로, 없으면 한 번만 인코딩', () => {
  assert.equal(encodeKeyParam('abc%2Fdef'), 'abc%2Fdef');
  assert.equal(encodeKeyParam('abc/def'), 'abc%2Fdef');
  assert.equal(encodeKeyParam('a b+c'), 'a%20b%2Bc');
  assert.equal(encodeKeyParam(''), '');
  assert.equal(encodeKeyParam(null), '');
});

test('키 모드: 사용 안 함 / 내장 / 직접 입력, 잘못된 값은 안전한 기본값', () => {
  assert.equal(keyMode({ mode: 'off' }), 'off');
  assert.equal(keyMode({ mode: 'builtin' }), 'builtin');
  assert.equal(keyMode({ mode: 'manual' }), 'manual');
  assert.equal(keyMode({}), 'off');
  assert.equal(keyMode({ enabled: true }), 'manual');
  assert.equal(keyMode({ enabled: false, key: 'K' }), 'off');
  assert.equal(keyMode({ key: 'K' }), 'manual', '키만 있으면 직접 입력으로 본다');

  assert.deepEqual(selectKey({ mode: 'off', manualKey: 'K' }), { mode: 'off', key: '', error: null });
  assert.deepEqual(selectKey({ mode: 'builtin' }, 'BKEY'), { mode: 'builtin', key: 'BKEY', error: null });
  const missing = selectKey({ mode: 'builtin' }, '');
  assert.equal(missing.error, 'builtin_unavailable');
  assert.equal(missing.key, '');
  const required = selectKey({ mode: 'manual', manualKey: '   ' }, 'BKEY');
  assert.equal(required.error, 'key_required');
  assert.equal(required.key, '', '내장 키로 몰래 대체하지 않는다');
  assert.deepEqual(selectKey({ mode: 'builtin', manualKey: 'MKEY' }, 'BKEY'), {
    mode: 'builtin',
    key: 'BKEY',
    error: null,
  });
  assert.deepEqual(selectKey({ mode: 'manual', manualKey: ' M ' }), {
    mode: 'manual',
    key: ' M ',
    error: null,
  });
});

test('건축물대장: 사용 안 함이면 요청을 만들지 않는다', async () => {
  let calls = 0;
  const result = await resolveBuildingYears([buildingDoc()], {
    mode: 'off',
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(singleTitle);
    },
  });
  assert.equal(calls, 0);
  assert.equal(result.requests, 0);
  assert.equal(result.mode, 'off');
});

test('건축물대장: 내장 키가 없으면(테스트 빌드) 호출 없이 키 오류', async () => {
  let calls = 0;
  const result = await resolveBuildingYears([buildingDoc()], {
    mode: 'builtin',
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(singleTitle);
    },
  });
  assert.equal(calls, 0);
  assert.equal(result.keyError.reason, 'builtin_unavailable');
  assert.equal(result.mode, 'builtin');
});

test('건축물대장: 직접 입력 키는 한 번 인코딩되어 URL 로 가고 단건을 읽는다', async () => {
  const urls = [];
  const result = await resolveBuildingYears([buildingDoc()], {
    mode: 'manual',
    manualKey: 'test/key',
    fetchImpl: async (url) => {
      urls.push(url);
      return jsonResponse(singleTitle);
    },
  });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /serviceKey=test%2Fkey/);
  assert.equal(result.results.get('B1').yearMonth, '2026.02');
  assert.equal(result.mode, 'manual');
});

test('건축물대장: 결과 없음은 연도 공란, 네트워크 오류는 남은 호출을 멈추지 않는다', async () => {
  const empty = await resolveBuildingYears([buildingDoc()], {
    mode: 'manual',
    manualKey: 'K',
    fetchImpl: async () => jsonResponse(emptyTitle),
  });
  assert.equal(empty.results.get('B1').year, null);
  assert.match(empty.results.get('B1').note, /건축년도/);

  let calls = 0;
  const failed = await resolveBuildingYears([buildingDoc(1), buildingDoc(2), buildingDoc(3)], {
    mode: 'manual',
    manualKey: 'K',
    sleepImpl: async () => {},
    fetchImpl: async () => {
      calls += 1;
      throw new Error('network');
    },
  });
  assert.equal(calls, 6, '네트워크 오류는 문서마다 2초 뒤 1번 재시도한다');
  assert.equal(failed.keyError, null);
  for (const n of [1, 2, 3]) assert.equal(failed.results.get(`B${n}`).year, null);
});

test('건축물대장: 키 오류면 남은 호출을 중단한다', async () => {
  let calls = 0;
  const result = await resolveBuildingYears([buildingDoc(1), buildingDoc(2), buildingDoc(3)], {
    mode: 'manual',
    manualKey: 'K',
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(keyErrorTitle);
    },
  });
  assert.ok(calls <= 3, `키 오류 뒤 호출 ${calls}`);
  assert.equal(result.keyError.authError, true);
});

test('건축물대장: 동시 호출은 최대 3건', async () => {
  let active = 0;
  let peak = 0;
  const docs = [1, 2, 3, 4, 5, 6].map((n) => buildingDoc(n));
  await resolveBuildingYears(docs, {
    mode: 'manual',
    manualKey: 'K',
    fetchImpl: async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return jsonResponse(singleTitle);
    },
  });
  assert.ok(peak <= 3, `동시 호출 ${peak}`);
  assert.ok(peak >= 2, `동시 호출 ${peak}`);
});

test('공시지가: 사용 안 함이면 JSONP/fetch 를 호출하지 않는다', async () => {
  let calls = 0;
  const result = await resolveLandPrices([landDoc()], {
    mode: 'off',
    jsonpImpl: async () => {
      calls += 1;
    },
    fetchImpl: async () => {
      calls += 1;
    },
  });
  assert.equal(calls, 0);
  assert.equal(result.requests, 0);
  assert.equal(result.mode, 'off');
});

test('공시지가: 내장 키가 없으면 호출 없이 키 오류', async () => {
  let calls = 0;
  const result = await resolveLandPrices([landDoc()], {
    mode: 'builtin',
    jsonpImpl: async () => {
      calls += 1;
    },
  });
  assert.equal(calls, 0);
  assert.equal(result.keyError.reason, 'builtin_unavailable');
});

test('공시지가: 직접 입력 키·단건·결과 없음·네트워크 오류', async () => {
  const urls = [];
  const single = await resolveLandPrices([landDoc()], {
    mode: 'manual',
    manualKey: 'test/key',
    domain: 'localhost',
    runDate: '2026-12-05',
    jsonpImpl: async (url) => {
      urls.push(url);
      return {
        indvdLandPrices: { resultCode: '0', field: [{ pblntfPclnd: '1234000', stdrYear: 2026 }] },
      };
    },
  });
  assert.match(urls[0], /key=test%2Fkey/);
  assert.equal(single.results.get('L1').price, 1234000);

  let emptyCalls = 0;
  const empty = await resolveLandPrices([landDoc()], {
    mode: 'manual',
    manualKey: 'K',
    years: [2026],
    jsonpImpl: async () => {
      emptyCalls += 1;
      return { indvdLandPrices: { resultCode: '0', field: [] } };
    },
  });
  assert.equal(emptyCalls, 1);
  assert.equal(empty.results.get('L1').price, null);

  let failedCalls = 0;
  const failed = await resolveLandPrices([landDoc(1), landDoc(2), landDoc(3)], {
    mode: 'manual',
    manualKey: 'K',
    years: [2026],
    jsonpImpl: async () => {
      failedCalls += 1;
      throw new Error('network');
    },
    fetchImpl: async () => {
      throw new Error('network');
    },
  });
  assert.equal(failedCalls, 3, '네트워크 오류는 문서마다 시도한다');
  assert.equal(failed.keyError, null);
  for (const n of [1, 2, 3]) assert.equal(failed.results.get(`L${n}`).price, null);
});

test('공시지가: 키 오류면 남은 호출을 중단한다', async () => {
  let calls = 0;
  const docs = [1, 2, 3].map((n) => landDoc(n));
  const result = await resolveLandPrices(docs, {
    mode: 'manual',
    manualKey: 'K',
    years: [2026],
    jsonpImpl: async () => {
      calls += 1;
      return { indvdLandPrices: { resultCode: 'INVALID_KEY', resultMsg: '등록되지 않은 인증키입니다.' } };
    },
  });
  assert.ok(calls <= 3, `키 오류 뒤 호출 ${calls}`);
  assert.equal(result.keyError.authError, true);
});

test('공시지가: 동시 호출은 최대 3건', async () => {
  let active = 0;
  let peak = 0;
  const docs = [1, 2, 3, 4, 5, 6].map((n) => landDoc(n));
  await resolveLandPrices(docs, {
    mode: 'manual',
    manualKey: 'K',
    years: [2026],
    jsonpImpl: async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return { indvdLandPrices: { resultCode: '0', field: [{ pblntfPclnd: '1000', stdrYear: 2026 }] } };
    },
  });
  assert.ok(peak <= 3, `동시 호출 ${peak}`);
  assert.ok(peak >= 2, `동시 호출 ${peak}`);
});

test('runBatch: 건축물대장 옵션과 공시지가 옵션이 서로를 막지 않는다', async () => {
  const keyError = JSON.stringify({
    response: { header: { resultCode: '30', resultMsg: 'SERVICE KEY IS NOT REGISTERED ERROR.' } },
  });
  const result = await runBatch([file(normalNames[6])], {
    template: templateBuf,
    mapping,
    runDate: '2026-12-05',
    createCanvas,
    bldreg: {
      mode: 'manual',
      manualKey: 'BADKEY',
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => keyError }),
    },
    landPrice: {
      mode: 'manual',
      manualKey: 'LANDKEY',
      jsonpImpl: async () => ({ indvdLandPrices: { resultCode: '0', field: [] } }),
    },
  });
  assert.equal(result.report.failed.length, 0, '배치는 실패하지 않는다');
  assert.equal(result.report.sheets.length, 1);
  assert.equal(result.report.bldreg.enabled, true);
  assert.equal(result.report.landPrice.enabled, true);
  assert.equal(result.report.landPrice.keyError, null);
  assert.ok(!JSON.stringify(result.report).includes('BADKEY'), '리포트에 키가 남지 않는다');
  assert.ok(!JSON.stringify(result.report).includes('LANDKEY'), '리포트에 키가 남지 않는다');
});
