// 설정 화면 API 연결 시험: 세 API의 성공/실패와 원인 분류만 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runConnectionTest, CONNECTION_TEST_ADDRESS } from '../src/api/connection-test.js';
import { defaultApiMode } from '../src/api/key.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiDir = path.join(root, 'fixtures', 'api');
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(apiDir, name), 'utf8'));
const json = (payload) => ({ ok: true, text: async () => JSON.stringify(payload) });
const http = (status, payload) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload)),
});
const byName = (results, name) => results.find((item) => item.name === name);

const landPriceOk = {
  indvdLandPrices: {
    resultCode: '0',
    field: [{ pblntfPclnd: '1234567', stdrYear: 2026 }],
  },
};
const landUseOk = {
  landUses: {
    resultCode: '0',
    field: [
      {
        prposAreaDstrcCodeNm: '제2종일반주거지역',
        cnflcAt: '1',
        cnflcAtNm: '포함',
      },
    ],
  },
};

const authEnvelope = {
  OpenAPI_ServiceResponse: {
    cmmMsgHeader: {
      errMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR',
      returnAuthMsg: '등록되지 않은 서비스키',
      returnReasonCode: '30',
    },
  },
};

test('API 연결 시험: 세 API 성공과 사용 안 함을 구분한다', async () => {
  assert.equal(CONNECTION_TEST_ADDRESS, '서울특별시 종로구 청운동 1');
  const { results } = await runConnectionTest({
    bldreg: {
      mode: 'manual',
      manualKey: 'K',
      fetchImpl: async () => json(fixture('title_single.json')),
    },
    landPrice: { mode: 'manual', manualKey: 'K', jsonpImpl: async () => landPriceOk },
    landUse: { mode: 'manual', manualKey: 'K', jsonpImpl: async () => landUseOk },
  });
  assert.equal(results.length, 3);
  for (const item of results) {
    assert.equal(item.ok, true, item.name);
    assert.equal(item.category, null, item.name);
  }

  const off = await runConnectionTest({
    bldreg: { mode: 'off' },
    landPrice: { mode: 'off' },
    landUse: { mode: 'off' },
  });
  for (const item of off.results) {
    assert.equal(item.ok, null);
    assert.equal(item.category, 'off');
  }
});

test('API 연결 시험: 키 오류·일일 한도·결과 없음·키 없음을 분류한다', async () => {
  const keyError = await runConnectionTest({
    bldreg: {
      mode: 'manual',
      manualKey: 'bad',
      fetchImpl: async () => http(403, authEnvelope),
    },
    landPrice: {
      mode: 'manual',
      manualKey: 'bad',
      jsonpImpl: async () => ({
        indvdLandPrices: { resultCode: 'INVALID_KEY', resultMsg: '등록되지 않은 인증키입니다.' },
      }),
    },
    landUse: {
      mode: 'manual',
      manualKey: 'bad',
      jsonpImpl: async () => ({
        landUses: { resultCode: '22', resultMsg: 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR' },
      }),
    },
  });
  assert.equal(byName(keyError.results, '건축물대장').category, 'auth');
  assert.equal(byName(keyError.results, '공시지가').category, 'auth');
  assert.equal(byName(keyError.results, '용도지역').category, 'daily_limit');

  const quota = await runConnectionTest({
    bldreg: { mode: 'off' },
    landPrice: {
      mode: 'manual',
      manualKey: 'K',
      jsonpImpl: async () => ({
        indvdLandPrices: { resultCode: '22', resultMsg: 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR' },
      }),
    },
    landUse: { mode: 'off' },
  });
  assert.equal(byName(quota.results, '공시지가').category, 'daily_limit');

  const noResult = await runConnectionTest({
    bldreg: {
      mode: 'manual',
      manualKey: 'K',
      fetchImpl: async () => json(fixture('title_empty.json')),
    },
    landPrice: {
      mode: 'manual',
      manualKey: 'K',
      jsonpImpl: async () => ({ indvdLandPrices: { resultCode: '0', field: [] } }),
    },
    landUse: { mode: 'manual', manualKey: 'K', jsonpImpl: async () => landUseOk },
  });
  assert.equal(byName(noResult.results, '건축물대장').category, 'no_result');
  assert.equal(byName(noResult.results, '공시지가').category, 'no_result');
  assert.equal(byName(noResult.results, '용도지역').ok, true);

  const missing = await runConnectionTest({
    bldreg: { mode: 'manual', manualKey: '' },
    landPrice: { mode: 'manual', manualKey: '' },
    landUse: { mode: 'manual', manualKey: '' },
  });
  for (const item of missing.results) {
    assert.equal(item.ok, false);
    assert.equal(item.category, 'key_missing');
  }
});

test('defaultApiMode: 키가 주입된 빌드에서만 내장 키 사용이 기본이다', () => {
  assert.equal(defaultApiMode(true), 'builtin');
  assert.equal(defaultApiMode(false), 'off');
  assert.equal(defaultApiMode(undefined), 'off');
});
