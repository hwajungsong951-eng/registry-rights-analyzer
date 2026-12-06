// P8: 내장 법정동 코드표·건축물대장 API(모의)·기본 비활성·키 비저장·D열. P7 보완(P8 관련) 포함.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { unzipSync, strFromU8 } from 'fflate';
import { createCanvas } from '@napi-rs/canvas';
import '../src/pdf/compat.js';
import { buildResultCsv, runBatch } from '../src/batch/pipeline.js';
import { writeWorkbook } from '../src/excel/writer.js';
import {
  extractDongName,
  lookupBjd,
  parcelToApi,
  parseJibunList,
  splitLegalDongCode,
} from '../src/api/bjd.js';
import {
  AUTH_ERROR_MESSAGE,
  BLDREG_BASE_URL,
  buildBrTitleUrl,
  extractUseYearMonth,
  fetchBrTitle,
  parseBrTitle,
  resolveBuildingYears,
} from '../src/api/bldreg.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'fixtures', 'pdf');
const apiDir = path.join(root, 'fixtures', 'api');
const RUN_DATE = '2026-12-05';
const templateBuf = fs.readFileSync(path.join(root, 'template_blank.xlsx'));
const mapping = JSON.parse(fs.readFileSync(path.join(root, 'cell_mapping.json'), 'utf8'));
const unitCases = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'unit_cases.json'), 'utf8'));
const normalNames = fs.readdirSync(pdfDir).filter((name) => name.endsWith('.pdf')).sort();
const file = (name) => ({ name, data: new Uint8Array(fs.readFileSync(path.join(pdfDir, name))) });

const fixture = (name) => JSON.parse(fs.readFileSync(path.join(apiDir, name), 'utf8'));
const mockResponse = (payload) => ({ ok: true, text: async () => JSON.stringify(payload) });
const httpResponse = (status, payload) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload)),
});

const modelDir = path.join(root, 'fixtures', 'pagemodel');
const F02_MODEL = JSON.parse(
  fs.readFileSync(path.join(modelDir, fs.readdirSync(modelDir).find((name) => name.startsWith('F02'))), 'utf8'),
);

/** F02 건물 PageModel 의 소재지만 실제 법정동 + 가짜 지번으로 바꾼다. */
function buildingPageModel(address) {
  const tokens = address.split(/\s+/);
  const replace = new Map([
    ['가상도', tokens[0]],
    ['시험군', tokens[1]],
    ['시험읍', tokens[2]],
    ['샘플리', tokens[3]],
    ['77-1', tokens[4]],
  ]);
  const model = structuredClone(F02_MODEL);
  for (const page of model.pages) {
    page.words = page.words
      .filter((word) => word[5] < 30)
      .map((word) => ({
        text: replace.has(word[0]) ? replace.get(word[0]) : word[0],
        x0: word[1],
        top: word[2],
        x1: word[3],
        bottom: word[4],
        size: word[5],
      }));
    page.vsegs = page.vsegs.map(([x, top, bottom]) => ({ x, top, bottom }));
    page.hsegs = page.hsegs.map(([x0, x1, y, color, lineWidth]) => ({ x0, x1, y, color, lineWidth }));
    page.images = (page.images || []).map(([x0, top, x1, bottom]) => ({ x0, top, x1, bottom }));
  }
  return model;
}

const BUILDING_ADDRESS = '경기도 수원시 영통구 영통동 1 가동';
const buildingFile = (no = 1) => ({
  name: `건물시험${no}.pdf`,
  data: new Uint8Array([0x25, 0x50, 0x44, 0x46, no]),
});

test('address_to_bjd 18건과 legal_dong_code.split 이 bjd_match.py 와 같은 결과', () => {
  for (const item of unitCases.address_to_bjd) {
    const result = lookupBjd(item.address);
    assert.equal(result.code, item.code, `${item.address}: 코드`);
    assert.equal(result.warning || null, item.warning || null, `${item.address}: 경고`);
    if (item.reason) assert.equal(result.reason, item.reason, `${item.address}: 사유`);
  }
  assert.deepEqual(splitLegalDongCode(unitCases.legal_dong_code.split.code), unitCases.legal_dong_code.split);
});

test('parcel_to_api 4건: 산/부번/0패딩', () => {
  for (const item of unitCases.parcel_to_api) {
    assert.deepEqual(
      parcelToApi(item.address),
      { bun: item.bun, ji: item.ji, platGbCd: item.platGbCd },
      item.address,
    );
  }
});

test('모의 응답 5종: 단건·복수(동명 일치)·useAprDay 없음·결과 없음·키 오류', () => {
  const single = parseBrTitle(fixture('title_single.json'), {});
  assert.equal(single.ok, true);
  assert.equal(single.year, '2026');
  assert.equal(single.yearMonth, '2026.02');

  const multi = parseBrTitle(fixture('title_multi_dong.json'), { dongNm: '가동' });
  assert.equal(multi.year, '2026');
  assert.equal(multi.yearMonth, '2026.02');
  assert.equal(multi.items.length, 2);
  assert.equal(multi.remark, null, '동명이 일치하면 비고 없이 그 동을 쓴다');

  // 동명이 일치하지 않으면 주건축물 중 연면적 최대 1건을 쓰고 확인 비고를 남긴다.
  const noMatch = parseBrTitle(fixture('title_multi_dong.json'), { dongNm: '다동' });
  assert.equal(noMatch.year, '2026');
  assert.equal(noMatch.yearMonth, '2026.02');
  assert.equal(noMatch.remark, '동 특정 불가, 확인 필요');

  const noUse = parseBrTitle(fixture('title_no_useAprDay.json'), {});
  assert.equal(noUse.year, null);
  assert.equal(noUse.yearMonth, null);
  assert.equal(noUse.note, '건축년도 확인 필요');

  const empty = parseBrTitle(fixture('title_empty.json'), {});
  assert.equal(empty.year, null);
  assert.equal(empty.yearMonth, null);
  assert.equal(empty.note, '건축년도 확인 필요');

  const noData = parseBrTitle({
    response: { header: { resultCode: '03', resultMsg: 'NODATA_ERROR' }, body: { items: '' } },
  });
  assert.equal(noData.ok, true);
  assert.equal(noData.reason, 'no_result');

  const keyError = parseBrTitle(fixture('error_key.json'), {});
  assert.equal(keyError.ok, false);
  assert.equal(keyError.authError, true);
  assert.equal(keyError.year, null);
  assert.equal(keyError.yearMonth, null);
  assert.equal(keyError.error, AUTH_ERROR_MESSAGE);
});

test('대장 3건: 동명 → 면적 ±1% → 주건축물 최대 순서로 고른다', () => {
  const payload = {
    response: {
      header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' },
      body: {
        items: {
          item: [
            { dongNm: '1동', mainAtchGbCdNm: '주건축물', totArea: '100', useAprDay: '20190101' },
            { dongNm: '2동', mainAtchGbCdNm: '주건축물', totArea: '200', useAprDay: '20200101' },
            { dongNm: '3동', mainAtchGbCdNm: '주건축물', totArea: '300', useAprDay: '20210202' },
          ],
        },
      },
    },
  };
  const byDong = parseBrTitle(payload, { dongNm: '제2동호' });
  assert.equal(byDong.item.dongNm, '2동');
  assert.equal(byDong.year, '2020');
  assert.equal(byDong.remark, null);

  // 동명이 없을 때는 등기부 면적 합계와 ±1% 안의 1건을 쓴다.
  const byArea = parseBrTitle(payload, { registryArea: 202 });
  assert.equal(byArea.item.dongNm, '2동');
  assert.equal(byArea.remark, null);

  // 동·면적으로도 하나를 못 고르면 주건축물 중 연면적 최대를 쓰고 비고를 남긴다.
  const byMain = parseBrTitle(payload, {});
  assert.equal(byMain.item.dongNm, '3동');
  assert.equal(byMain.year, '2021');
  assert.equal(byMain.remark, '동 특정 불가, 확인 필요');
});

test('결과 없음이면 부번 0000으로 재조회하고 실제 조회값을 남긴다', async () => {
  const address = '경기도 수원시 영통구 영통동 12-3 가동';
  const doc = {
    file: 'F',
    type: '건물',
    properties: [{ kind: 'building', address }],
  };
  const calls = [];
  const resolved = await resolveBuildingYears([doc], {
    serviceKey: 'K',
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      calls.push({ operation: parsed.pathname.split('/').pop(), ji: parsed.searchParams.get('ji') });
      return parsed.searchParams.get('ji') === '0003'
        ? mockResponse(fixture('title_empty.json'))
        : mockResponse(fixture('title_single.json'));
    },
  });
  const info = resolved.results.get('F');
  assert.deepEqual(calls, [
    { operation: 'getBrTitleInfo', ji: '0003' },
    { operation: 'getBrTitleInfo', ji: '0000' },
  ]);
  assert.equal(info.year, '2026');
  assert.equal(info.yearMonth, '2026.02');
  assert.equal(info.remark, '대장 지번 상이(부번 무시)');
  assert.equal(info.fallback, 'ji0000');
  assert.deepEqual(info.query, {
    sigunguCd: '41117',
    bjdongCd: '10500',
    platGbCd: '0',
    bun: '0012',
    ji: '0000',
    address,
  });
});

test('집합건물 결과 없음이면 총괄표제부로 재조회한다', async () => {
  const address = '경기도 수원시 영통구 영통동 1';
  const doc = {
    file: 'C',
    type: '집합건물',
    properties: [{ kind: 'unit', address }],
  };
  const calls = [];
  const resolved = await resolveBuildingYears([doc], {
    serviceKey: 'K',
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      calls.push(parsed.pathname.split('/').pop());
      return parsed.pathname.endsWith('/getBrRecapTitleInfo')
        ? mockResponse(fixture('title_single.json'))
        : mockResponse(fixture('title_empty.json'));
    },
  });
  const info = resolved.results.get('C');
  assert.deepEqual(calls, ['getBrTitleInfo', 'getBrRecapTitleInfo']);
  assert.equal(info.year, '2026');
  assert.equal(info.yearMonth, '2026.02');
  assert.equal(info.remark, '총괄표제부 기준');
  assert.equal(info.fallback, 'recap');
});

test('소재지 지번 여러 개와 동 표기를 분리한다', () => {
  const three = parseJibunList('경기도 수원시 영통구 영통동 269, 270, 271 제2동호');
  assert.deepEqual(
    three.parcels.map((parcel) => parcel.label),
    ['269', '270', '271'],
  );
  assert.deepEqual(
    three.parcels.map((parcel) => parcel.bun),
    ['0269', '0270', '0271'],
  );
  assert.equal(three.dongNm, '2동호');

  const etc = parseJibunList('경기도 수원시 영통구 영통동 123-1, 123-2 외 1필지');
  assert.deepEqual(
    etc.parcels.map((parcel) => parcel.label),
    ['123-1', '123-2'],
  );
  assert.equal(etc.dongNm, '');
});

test('지번이 여러 개면 동·면적이 맞는 지번까지 순서대로 조회하고 비고를 남긴다', async () => {
  const address = '경기도 수원시 영통구 영통동 269, 270, 271 가동';
  const doc = {
    file: 'M',
    type: '건물',
    properties: [{ kind: 'building', address, floors: [['2층', 205.5]] }],
  };
  const calls = [];
  const resolved = await resolveBuildingYears([doc], {
    serviceKey: 'K',
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      calls.push(parsed.searchParams.get('bun'));
      return parsed.searchParams.get('bun') === '0270'
        ? mockResponse(fixture('title_single.json'))
        : mockResponse(fixture('title_empty.json'));
    },
  });
  const info = resolved.results.get('M');
  assert.deepEqual(calls, ['0269', '0270']);
  assert.equal(info.year, '2026');
  assert.equal(info.yearMonth, '2026.02');
  assert.equal(info.remark, '대장 지번 270');
  assert.equal(info.queries.length, 2);
  assert.equal(info.query.bun, '0270');
});

test('같은 PDF 3동이 같은 지번 묶음을 쓰면 지번당 한 번만 조회하고 동별로 고른다', async () => {
  const base = '경기도 수원시 영통구 영통동 1';
  const doc = {
    file: 'D3',
    type: '건물',
    properties: [
      { kind: 'building', address: `${base} 제1동`, floors: [['1층', 100]] },
      { kind: 'building', address: `${base} 제2동`, floors: [['1층', 200]] },
      { kind: 'building', address: `${base} 제3동`, floors: [['1층', 300]] },
    ],
  };
  const items = [
    { dongNm: '1동', mainAtchGbCdNm: '주건축물', totArea: '100', useAprDay: '20190101' },
    { dongNm: '2동', mainAtchGbCdNm: '주건축물', totArea: '200', useAprDay: '20200101' },
    { dongNm: '3동', mainAtchGbCdNm: '주건축물', totArea: '300', useAprDay: '20210101' },
  ];
  let calls = 0;
  const resolved = await resolveBuildingYears([doc], {
    serviceKey: 'K',
    fetchImpl: async () => {
      calls += 1;
      return mockResponse({
        response: { header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' }, body: { items: { item: items } } },
      });
    },
  });
  assert.equal(calls, 1, '같은 지번은 한 번만 조회한다');
  const byAddress = new Map(resolved.targets.map((target) => [target.address, target.info]));
  assert.equal(byAddress.get(`${base} 제1동`).year, '2019');
  assert.equal(byAddress.get(`${base} 제2동`).year, '2020');
  assert.equal(byAddress.get(`${base} 제3동`).year, '2021');
});

test('동·면적이 안 맞는 지번은 건너뛰고 다음 지번에서 동별로 고른다', async () => {
  const base = '경기도 수원시 영통구 영통동';
  const doc = {
    file: 'SKIP',
    type: '건물',
    properties: [
      { kind: 'building', address: `${base} 269, 270 제1동`, floors: [['1층', 100]] },
      { kind: 'building', address: `${base} 269, 270 제2동`, floors: [['1층', 200]] },
      { kind: 'building', address: `${base} 269, 270 제3동`, floors: [['1층', 300]] },
    ],
  };
  const calls = [];
  const resolved = await resolveBuildingYears([doc], {
    serviceKey: 'K',
    fetchImpl: async (url) => {
      const bun = new URL(url).searchParams.get('bun');
      calls.push(bun);
      const item =
        bun === '0269'
          ? [{ dongNm: '창고동', mainAtchGbCdNm: '주건축물', totArea: '9999', useAprDay: '20100101' }]
          : [
              { dongNm: '1동', mainAtchGbCdNm: '주건축물', totArea: '100', useAprDay: '20190101' },
              { dongNm: '2동', mainAtchGbCdNm: '주건축물', totArea: '200', useAprDay: '20200101' },
              { dongNm: '3동', mainAtchGbCdNm: '주건축물', totArea: '300', useAprDay: '20210101' },
            ];
      return mockResponse({
        response: { header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' }, body: { items: { item } } },
      });
    },
  });
  assert.equal(calls.length, 2, '지번당 한 번만 조회한다');
  assert.deepEqual([...new Set(calls)].sort(), ['0269', '0270']);
  const byAddress = new Map(resolved.targets.map((target) => [target.address, target.info]));
  assert.equal(byAddress.get(`${base} 269, 270 제1동`).year, '2019');
  assert.equal(byAddress.get(`${base} 269, 270 제2동`).year, '2020');
  assert.equal(byAddress.get(`${base} 269, 270 제3동`).year, '2021');
  for (const address of [`${base} 269, 270 제1동`, `${base} 269, 270 제2동`, `${base} 269, 270 제3동`]) {
    assert.equal(byAddress.get(address).remark, '대장 지번 270');
  }
});

test('모든 지번에 대장이 있어도 동·면적 일치가 없으면 전체 후보에서 고른다', async () => {
  const base = '경기도 수원시 영통구 영통동';
  const address = `${base} 269, 270 제9동`;
  const doc = {
    file: 'ALLFAIL',
    type: '건물',
    properties: [{ kind: 'building', address, floors: [['1층', 500]] }],
  };
  const resolved = await resolveBuildingYears([doc], {
    serviceKey: 'K',
    fetchImpl: async (url) => {
      const bun = new URL(url).searchParams.get('bun');
      const item =
        bun === '0269'
          ? [{ dongNm: '창고동', mainAtchGbCdNm: '주건축물', totArea: '9999', useAprDay: '20100101' }]
          : [
              { dongNm: '1동', mainAtchGbCdNm: '주건축물', totArea: '100', useAprDay: '20190101' },
              { dongNm: '2동', mainAtchGbCdNm: '주건축물', totArea: '200', useAprDay: '20200101' },
              { dongNm: '3동', mainAtchGbCdNm: '주건축물', totArea: '300', useAprDay: '20210101' },
            ];
      return mockResponse({
        response: { header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' }, body: { items: { item } } },
      });
    },
  });
  const info = resolved.results.get('ALLFAIL');
  assert.equal(info.year, '2010', '전체 후보 중 주건축물 연면적 최대');
  assert.equal(info.remark, '동 특정 불가, 확인 필요');
  assert.equal(info.queries.length, 2);
});

test('totalCount 4를 4페이지로 나눠 받아도 1·2·3동을 모두 매칭한다', async () => {
  const base = '경기도 수원시 영통구 영통동';
  const doc = {
    file: 'PAGED',
    type: '건물',
    properties: [
      { kind: 'building', address: `${base} 1 제1동`, floors: [['1층', 1174.5], ['2층', 92], ['3층', 92]] },
      { kind: 'building', address: `${base} 1 제2동`, floors: [['1층', 200]] },
      { kind: 'building', address: `${base} 1 제3동`, floors: [['1층', 300]] },
    ],
  };
  const items = [
    { dongNm: '1동', mainAtchGbCd: '0', mainAtchGbCdNm: '주건축물', totArea: '1358.5', useAprDay: '20150701' },
    { dongNm: '2동', mainAtchGbCd: '0', mainAtchGbCdNm: '주건축물', totArea: '200', useAprDay: '20150701' },
    { dongNm: '3동', mainAtchGbCd: '0', mainAtchGbCdNm: '주건축물', totArea: '300', useAprDay: '20150701' },
    { dongNm: '4동', mainAtchGbCd: '0', mainAtchGbCdNm: '주건축물', totArea: '400', useAprDay: '20150701' },
  ];
  const pages = [];
  const resolved = await resolveBuildingYears([doc], {
    serviceKey: 'K',
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      const pageNo = Number(parsed.searchParams.get('pageNo'));
      assert.equal(parsed.searchParams.get('numOfRows'), '100');
      pages.push(pageNo);
      return mockResponse({
        response: {
          header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' },
          body: { items: { item: items[pageNo - 1] }, totalCount: 4, pageNo, numOfRows: 100 },
        },
      });
    },
  });
  assert.deepEqual(pages, [1, 2, 3, 4]);
  const byAddress = new Map(resolved.targets.map((target) => [target.address, target.info]));
  for (const dong of ['1동', '2동', '3동']) {
    const info = byAddress.get(`${base} 1 제${dong}`);
    assert.equal(info.yearMonth, '2015.07', `${dong} D열 연·월`);
    assert.equal(info.query.totalCount, 4);
    assert.equal(info.query.received, 4);
  }

  // 세 동의 연·월이 각 건물 행 D열에 그대로 기록되는지 확인한다.
  const groups = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'groups', 'expected_groups.json'), 'utf8'));
  const group = JSON.parse(JSON.stringify(groups[1]));
  group.building.forEach((row, index) => {
    row.builtYearMonth = byAddress.get(`${base} 1 제${['1동', '2동', '3동'][index]}`).yearMonth;
  });
  const buffer = await writeWorkbook(templateBuf, group, mapping);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  for (const cell of ['D18', 'D19', 'D20']) {
    assert.equal(wb.getWorksheet('양식').getCell(cell).value, '2015.07', cell);
  }
});

test('numOfRows=100으로 4건을 한 번에 받아도 1·2·3동 매칭 결과가 같다', async () => {
  const base = '경기도 수원시 영통구 영통동';
  const doc = {
    file: 'ONEPAGE',
    type: '건물',
    properties: [
      { kind: 'building', address: `${base} 1 제1동`, floors: [['1층', 1358.5]] },
      { kind: 'building', address: `${base} 1 제2동`, floors: [['1층', 200]] },
      { kind: 'building', address: `${base} 1 제3동`, floors: [['1층', 300]] },
    ],
  };
  const items = [
    { dongNm: '1동', mainAtchGbCd: '0', mainAtchGbCdNm: '주건축물', totArea: '1358.5', useAprDay: '20150701' },
    { dongNm: '2동', mainAtchGbCd: '0', mainAtchGbCdNm: '주건축물', totArea: '200', useAprDay: '20150701' },
    { dongNm: '3동', mainAtchGbCd: '0', mainAtchGbCdNm: '주건축물', totArea: '300', useAprDay: '20150701' },
    { dongNm: '4동', mainAtchGbCd: '0', mainAtchGbCdNm: '주건축물', totArea: '400', useAprDay: '20150701' },
  ];
  let calls = 0;
  const resolved = await resolveBuildingYears([doc], {
    serviceKey: 'K',
    fetchImpl: async (url) => {
      calls += 1;
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get('numOfRows'), '100');
      assert.equal(parsed.searchParams.get('pageNo'), '1');
      return mockResponse({
        response: {
          header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' },
          body: { items: { item: items }, totalCount: 4, pageNo: 1, numOfRows: 100 },
        },
      });
    },
  });
  assert.equal(calls, 1);
  const byAddress = new Map(resolved.targets.map((target) => [target.address, target.info]));
  for (const dong of ['1동', '2동', '3동']) {
    assert.equal(byAddress.get(`${base} 1 제${dong}`).yearMonth, '2015.07');
  }
});

test('등기부 한 동의 층별 면적 합 1358.5로 totArea를 매칭한다', async () => {
  const base = '경기도 수원시 영통구 영통동';
  const doc = {
    file: 'AREA',
    type: '건물',
    properties: [{ kind: 'building', address: `${base} 1`, floors: [['1층', 1174.5], ['2층', 92], ['3층', 92]] }],
  };
  const resolved = await resolveBuildingYears([doc], {
    serviceKey: 'K',
    fetchImpl: async () =>
      mockResponse({
        response: {
          header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' },
          body: {
            items: {
              item: [
                { dongNm: '1동', mainAtchGbCd: '0', totArea: '1358.5', useAprDay: '20150701' },
                { dongNm: '2동', mainAtchGbCd: '0', totArea: '2000', useAprDay: '20200101' },
              ],
            },
            totalCount: 2,
          },
        },
      }),
  });
  const info = resolved.results.get('AREA');
  assert.equal(info.yearMonth, '2015.07');
  assert.equal(info.remark, null, '면적이 맞으면 주건축물 폴백 비고를 붙이지 않는다');
});

test('부속건축물은 동명칭이 맞을 때만 쓰고, 면적만으로는 고르지 않는다', async () => {
  const base = '경기도 수원시 영통구 영통동';
  const doc = {
    file: 'ATTACH',
    type: '건물',
    properties: [{ kind: 'building', address: `${base} 1`, floors: [['1층', 1358.5]] }],
  };
  const resolved = await resolveBuildingYears([doc], {
    serviceKey: 'K',
    fetchImpl: async () =>
      mockResponse({
        response: {
          header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' },
          body: {
            items: {
              item: [
                { dongNm: '창고동', mainAtchGbCd: '0', totArea: '1000', useAprDay: '20190101' },
                { dongNm: '창고동', mainAtchGbCd: '1', totArea: '1358.5', useAprDay: '20150101' },
              ],
            },
            totalCount: 2,
          },
        },
      }),
  });
  const info = resolved.results.get('ATTACH');
  assert.equal(info.year, '2019', '면적이 맞아도 부속건축물은 고르지 않는다');
  assert.equal(info.remark, '동 특정 불가, 확인 필요');
});

test('모든 지번이 결과 없음이면 시도한 지번을 모두 남긴다', async () => {
  const address = '경기도 수원시 영통구 영통동 269, 270, 271 제2동호';
  const doc = {
    file: 'N3',
    type: '건물',
    properties: [{ kind: 'building', address, floors: [['1층', 100]] }],
  };
  const resolved = await resolveBuildingYears([doc], {
    serviceKey: 'K',
    fetchImpl: async () => mockResponse(fixture('title_empty.json')),
  });
  const info = resolved.results.get('N3');
  assert.equal(info.category, 'no_result');
  assert.deepEqual(
    info.queries.map((query) => [query.bun, query.ji]),
    [
      ['0269', '0000'],
      ['0270', '0000'],
      ['0271', '0000'],
    ],
  );
  assert.ok(info.queries.every((query) => query.address === address));
});

test('네트워크 실패는 2초 뒤 1번 재시도해 성공한다', async () => {
  const doc = {
    file: 'N',
    type: '건물',
    properties: [{ kind: 'building', address: '경기도 수원시 영통구 영통동 1' }],
  };
  let calls = 0;
  const delays = [];
  const resolved = await resolveBuildingYears([doc], {
    serviceKey: 'K',
    sleepImpl: async (ms) => delays.push(ms),
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) throw new Error('CORS');
      return mockResponse(fixture('title_single.json'));
    },
  });
  assert.equal(calls, 2);
  assert.deepEqual(delays, [2000]);
  assert.equal(resolved.results.get('N').year, '2026');
  assert.equal(resolved.keyError, null);
});

test('사용승인일 연·월: YYYY.MM, 월 없음/00이면 연도만', () => {
  assert.equal(extractUseYearMonth('20260210'), '2026.02');
  assert.equal(extractUseYearMonth('20191231'), '2019.12');
  assert.equal(extractUseYearMonth('20260000'), '2026');
  assert.equal(extractUseYearMonth('2026'), '2026');
  assert.equal(extractUseYearMonth(''), '');
});

test('XML 응답도 최소 파서로 useAprDay 를 읽는다', () => {
  const xml =
    '<response><header><resultCode>00</resultCode><resultMsg>NORMAL</resultMsg></header>' +
    '<body><items><item><dongNm>가동</dongNm><useAprDay>20250101</useAprDay></item></items></body></response>';
  const parsed = parseBrTitle(xml, { dongNm: '가동' });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.year, '2025');
  assert.equal(parsed.yearMonth, '2025.01');
});

test('요청 URL: 5+5 코드·산/부번 0패딩·_type=json, 인증키는 % 포함 시 재인코딩하지 않음', () => {
  const url = buildBrTitleUrl({
    serviceKey: 'a+b&c',
    code: '4159125322',
    platGbCd: '1',
    bun: '12',
    ji: '3',
  });
  assert.ok(url.startsWith(`${BLDREG_BASE_URL}/getBrTitleInfo?`));
  assert.match(url, /sigunguCd=41591/);
  assert.match(url, /bjdongCd=25322/);
  assert.match(url, /platGbCd=1/);
  assert.match(url, /bun=0012/);
  assert.match(url, /ji=0003/);
  assert.match(url, /_type=json/);
  assert.match(url, /numOfRows=100/);
  assert.match(url, /pageNo=1/);
  assert.match(url, /serviceKey=a%2Bb%26c/);
  assert.ok(!url.includes('a+b&c'), '키 원문이 URL 에 그대로 남으면 안 된다.');

  const encoded = buildBrTitleUrl({
    serviceKey: 'a%2Bb%26c',
    code: '4159125322',
    bun: '12',
    ji: '3',
  });
  assert.match(encoded, /serviceKey=a%2Bb%26c/);
  assert.ok(!encoded.includes('%252B'), '% 가 있으면 다시 인코딩하면 안 된다.');
});

test('resolveBuildingYears: 코드 매칭 실패 W23, 단건/복수 동명, 동시 3건 이하', async () => {
  const docs = [
    { file: 'A', type: '건물', properties: [{ kind: 'building', address: '경기도 수원시 영통구 영통동 1' }] },
    { file: 'B', type: '건물', properties: [{ kind: 'building', address: '경기도 수원시 영통구 영통동 2 가동' }] },
    { file: 'C', type: '집합건물', properties: [{ kind: 'unit', address: '경기도 화성시 향남읍' }] },
  ];
  let active = 0;
  let maxActive = 0;
  const fetchImpl = async (url) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    const bun = new URL(url).searchParams.get('bun');
    return mockResponse(fixture(bun === '0002' ? 'title_multi_dong.json' : 'title_single.json'));
  };

  const resolved = await resolveBuildingYears(docs, { serviceKey: 'test-key', fetchImpl });
  assert.equal(resolved.results.get('A').year, '2026');
  assert.equal(resolved.results.get('A').yearMonth, '2026.02');
  assert.equal(resolved.results.get('B').year, '2026');
  assert.equal(resolved.results.get('B').yearMonth, '2026.02');
  assert.equal(resolved.results.get('C').warning, 'W23');
  assert.equal(resolved.results.get('C').reason, 'ri_required');
  assert.ok(maxActive <= 3, `동시 호출 ${maxActive} > 3`);
  assert.equal(resolved.called, 2);
});

test('resolveBuildingYears: 키 오류면 남은 호출을 중단하고 계속 진행한다', async () => {
  const docs = [1, 2, 3, 4, 5].map((n) => ({
    file: `F${n}`,
    type: '건물',
    properties: [{ kind: 'building', address: `경기도 수원시 영통구 영통동 ${n}` }],
  }));
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return mockResponse(fixture('error_key.json'));
  };
  const resolved = await resolveBuildingYears(docs, { serviceKey: 'bad-key', fetchImpl, concurrency: 3 });
  assert.ok(resolved.keyError, '키 오류를 반환해야 한다.');
  assert.equal(resolved.keyError.error, AUTH_ERROR_MESSAGE);
  assert.ok(calls <= 3, `키 오류 후 추가 호출 ${calls}`);
  assert.equal(resolved.results.get('F1').year, null);
});

test('건축물대장 오류를 원인별로 분류: HTTP 403 키 오류·일일 한도·결과 없음·네트워크·파싱', async () => {
  const authEnvelope = {
    OpenAPI_ServiceResponse: {
      cmmMsgHeader: {
        errMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR',
        returnAuthMsg: '등록되지 않은 서비스키',
        returnReasonCode: '30',
      },
    },
  };
  const quotaEnvelope = {
    OpenAPI_ServiceResponse: {
      cmmMsgHeader: {
        errMsg: 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR',
        returnAuthMsg: '일일 트래픽 초과',
        returnReasonCode: '22',
      },
    },
  };

  const auth = parseBrTitle(authEnvelope);
  assert.equal(auth.ok, false);
  assert.equal(auth.authError, true);
  assert.equal(auth.errorKind, 'auth');
  assert.equal(auth.resultCode, '30');

  const quota = parseBrTitle(quotaEnvelope);
  assert.equal(quota.ok, false);
  assert.equal(quota.authError, false);
  assert.equal(quota.errorKind, 'daily_limit');

  const xmlAuth = parseBrTitle(
    '<OpenAPI_ServiceResponse><cmmMsgHeader>' +
      '<errMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</errMsg>' +
      '<returnReasonCode>30</returnReasonCode>' +
      '</cmmMsgHeader></OpenAPI_ServiceResponse>',
  );
  assert.equal(xmlAuth.authError, true);
  assert.equal(xmlAuth.errorKind, 'auth');

  const fetchedAuth = await fetchBrTitle(
    { serviceKey: 'bad' },
    { fetchImpl: async () => httpResponse(403, authEnvelope) },
  );
  assert.equal(fetchedAuth.authError, true);
  assert.equal(fetchedAuth.errorKind, 'auth');

  const parsedFailure = parseBrTitle('{not-json');
  assert.equal(parsedFailure.ok, false);
  assert.equal(parsedFailure.errorKind, 'parse');

  const successCodeZero = parseBrTitle({
    response: {
      header: { resultCode: '0', resultMsg: 'OK' },
      body: { items: { item: { useAprDay: '20200101' } } },
    },
  });
  assert.equal(successCodeZero.year, '2020');

  const docs = [1, 2, 3, 4, 5].map((n) => ({
    file: `F${n}`,
    type: '건물',
    properties: [{ kind: 'building', address: `경기도 수원시 영통구 영통동 ${n}` }],
  }));
  let calls = 0;
  const authResolved = await resolveBuildingYears(docs, {
    serviceKey: 'bad',
    fetchImpl: async () => {
      calls += 1;
      return httpResponse(403, authEnvelope);
    },
  });
  assert.equal(authResolved.keyError.category, 'auth');
  assert.ok(calls <= 3, `키 오류 뒤 호출 ${calls}`);

  const quotaResolved = await resolveBuildingYears([docs[0]], {
    serviceKey: 'quota',
    fetchImpl: async () => httpResponse(403, quotaEnvelope),
  });
  assert.equal(quotaResolved.keyError.category, 'daily_limit');
  assert.equal(quotaResolved.results.get('F1').category, 'daily_limit');

  const noResult = await resolveBuildingYears([docs[0]], {
    serviceKey: 'ok',
    fetchImpl: async () => mockResponse(fixture('title_empty.json')),
  });
  assert.equal(noResult.results.get('F1').category, 'no_result');

  const network = await resolveBuildingYears([docs[0]], {
    serviceKey: 'ok',
    sleepImpl: async () => {},
    fetchImpl: async () => {
      throw new Error('network');
    },
  });
  assert.equal(network.results.get('F1').category, 'network');

  const parse = await resolveBuildingYears([docs[0]], {
    serviceKey: 'ok',
    fetchImpl: async () => httpResponse(200, '{not-json'),
  });
  assert.equal(parse.results.get('F1').category, 'parse');
});

test('23 초당 한도는 1초 뒤 재시도해 성공하고, 3회 연속이면 그 건만 초당 한도로 남긴다', async () => {
  const perSecond = {
    OpenAPI_ServiceResponse: {
      cmmMsgHeader: {
        errMsg: 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_PER_SECOND_EXCEEDS_ERROR',
        returnAuthMsg: '초당 요청 수 초과',
        returnReasonCode: '23',
      },
    },
  };
  const docs = [1, 2].map((n) => ({
    file: `F${n}`,
    type: '건물',
    properties: [{ kind: 'building', address: `경기도 수원시 영통구 영통동 ${n}` }],
  }));

  let calls = 0;
  const delays = [];
  const retried = await resolveBuildingYears([docs[0]], {
    serviceKey: 'K',
    sleepImpl: async (ms) => delays.push(ms),
    fetchImpl: async () => {
      calls += 1;
      return calls === 1 ? httpResponse(403, perSecond) : mockResponse(fixture('title_single.json'));
    },
  });
  assert.equal(calls, 2, '23 뒤 한 번 재시도해 성공');
  assert.deepEqual(delays, [1000]);
  assert.equal(retried.results.get('F1').year, '2026');
  assert.equal(retried.keyError, null);

  calls = 0;
  const delays2 = [];
  const exhausted = await resolveBuildingYears(docs, {
    serviceKey: 'K',
    concurrency: 1,
    sleepImpl: async (ms) => delays2.push(ms),
    fetchImpl: async (url) => {
      calls += 1;
      const bun = new URL(url).searchParams.get('bun');
      return bun === '0001' ? httpResponse(403, perSecond) : mockResponse(fixture('title_single.json'));
    },
  });
  assert.equal(calls, 4, '첫 문서 3회 시도 + 둘째 문서 1회');
  assert.deepEqual(delays2, [1000, 1000]);
  assert.equal(exhausted.results.get('F1').category, 'per_second');
  assert.equal(exhausted.results.get('F1').year, null);
  assert.equal(exhausted.results.get('F2').year, '2026');
  assert.equal(exhausted.keyError, null, '23은 남은 호출을 멈추지 않는다');
});

test('22 일일 한도는 재시도하지 않고 남은 호출을 멈춘다', async () => {
  const daily = {
    OpenAPI_ServiceResponse: {
      cmmMsgHeader: {
        errMsg: 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR',
        returnAuthMsg: '일일 트래픽 초과',
        returnReasonCode: '22',
      },
    },
  };
  let calls = 0;
  const delays = [];
  const docs = [1, 2, 3, 4, 5].map((n) => ({
    file: `F${n}`,
    type: '건물',
    properties: [{ kind: 'building', address: `경기도 수원시 영통구 영통동 ${n}` }],
  }));
  const resolved = await resolveBuildingYears(docs, {
    serviceKey: 'K',
    concurrency: 1,
    sleepImpl: async (ms) => delays.push(ms),
    fetchImpl: async () => {
      calls += 1;
      return httpResponse(403, daily);
    },
  });
  assert.equal(calls, 1, '22는 재시도도, 남은 호출도 하지 않는다');
  assert.deepEqual(delays, []);
  assert.equal(resolved.keyError.category, 'daily_limit');
});

test('23이 3회 연속 실패한 건만 리포트에 초당 한도로 남고 다음 건은 처리된다', async () => {
  const perSecond = {
    OpenAPI_ServiceResponse: {
      cmmMsgHeader: {
        errMsg: 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_PER_SECOND_EXCEEDS_ERROR',
        returnAuthMsg: '초당 요청 수 초과',
        returnReasonCode: '23',
      },
    },
  };
  const result = await runBatch([buildingFile(1), buildingFile(2)], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    readPdf: async (_bytes, meta) =>
      buildingPageModel(
        meta.name === '건물시험1.pdf'
          ? '경기도 수원시 영통구 영통동 1 가동'
          : '경기도 수원시 영통구 영통동 2 가동',
      ),
    bldreg: {
      mode: 'manual',
      manualKey: 'K',
      concurrency: 1,
      sleepImpl: async () => {},
      fetchImpl: async (url) => {
        const bun = new URL(url).searchParams.get('bun');
        return bun === '0001'
          ? httpResponse(403, perSecond)
          : mockResponse(fixture('title_single.json'));
      },
    },
  });
  assert.equal(result.report.bldreg.categories.per_second, 1);
  assert.equal(result.report.bldreg.matched, 1);
  assert.equal(result.report.bldreg.keyError, null);
  const zip = unzipSync(new Uint8Array(await result.zipBlob.arrayBuffer()));
  assert.match(strFromU8(zip['오류_리포트.txt']), /초당 한도: 1건/);
});

test('결과 없음 리포트에 키·URL 없이 실제 조회값과 원래 소재지를 남긴다', async () => {
  const address = '경기도 수원시 영통구 영통동 12-3 가동';
  const result = await runBatch([buildingFile(9)], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    readPdf: async () => buildingPageModel(address),
    bldreg: {
      mode: 'manual',
      manualKey: 'TEST-KEY-MUST-NOT-APPEAR',
      fetchImpl: async () => mockResponse(fixture('title_empty.json')),
    },
  });
  assert.equal(result.report.bldreg.categories.no_result, 1);
  assert.deepEqual(result.report.bldreg.queries, [
    {
      file: '건물시험9',
      sigunguCd: '41117',
      bjdongCd: '10500',
      platGbCd: '0',
      bun: '0012',
      ji: '0003',
      address: '경기도 수원시 영통구 영통동 12-3 가동',
      totalCount: 0,
      received: 0,
    },
  ]);
  const zip = unzipSync(new Uint8Array(await result.zipBlob.arrayBuffer()));
  const text = strFromU8(zip['오류_리포트.txt']);
  assert.match(text, /sigunguCd=41117 bjdongCd=10500 platGbCd=0 bun=0012 ji=0003/);
  assert.match(text, /totalCount=0 received=0/);
  assert.match(text, /경기도 수원시 영통구 영통동 12-3 가동/);
  assert.ok(!text.includes('serviceKey='), '키/URL 전체를 남기지 않는다');
  assert.ok(!text.includes('TEST-KEY-MUST-NOT-APPEAR'));

  const csv = strFromU8(zip['처리결과_리포트.csv']);
  assert.match(csv, /건축물대장/);
  assert.match(csv, /sigunguCd=41117 bjdongCd=10500 platGbCd=0 bun=0012 ji=0003/);
  assert.match(csv, /totalCount=0 received=0/);
  assert.ok(!csv.includes('serviceKey='), 'CSV 에도 키/URL 전체를 남기지 않는다');
  assert.ok(!csv.includes('TEST-KEY-MUST-NOT-APPEAR'));
});

test('처리결과 CSV 에 결과 없음 지번 3세트를 모두 남긴다', () => {
  const address = '경기도 수원시 영통구 영통동 269, 270, 271 제2동호';
  const queries = ['0269', '0270', '0271'].map((bun) => ({
    sigunguCd: '41117',
    bjdongCd: '10500',
    platGbCd: '0',
    bun,
    ji: '0000',
    address,
    totalCount: 4,
    received: 1,
  }));
  const csv = buildResultCsv(
    {
      fileList: [],
      sheets: [],
      bldreg: {
        failures: [
          {
            file: '건물시험1',
            address,
            category: 'no_result',
            label: '결과 없음',
            reason: 'no_result',
            queries,
          },
        ],
      },
    },
    [],
  );
  assert.match(csv, /건축물대장/);
  for (const bun of ['0269', '0270', '0271']) {
    assert.match(csv, new RegExp(`bun=${bun}`));
  }
  assert.match(csv, /totalCount=4 received=1/);
  assert.ok(!csv.includes('serviceKey='));
});

test('부번 0000 재조회 성공은 D열과 비고에 반영된다', async () => {
  const address = '경기도 수원시 영통구 영통동 12-3 가동';
  const result = await runBatch([buildingFile(8)], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    readPdf: async () => buildingPageModel(address),
    bldreg: {
      mode: 'manual',
      manualKey: 'K',
      fetchImpl: async (url) => {
        const parsed = new URL(url);
        return parsed.searchParams.get('ji') === '0003'
          ? mockResponse(fixture('title_empty.json'))
          : mockResponse(fixture('title_single.json'));
      },
    },
  });
  assert.equal(result.report.bldreg.matched, 1);
  const zip = unzipSync(new Uint8Array(await result.zipBlob.arrayBuffer()));
  const xlsxName = Object.keys(zip).find((name) => name.endsWith('.xlsx'));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(zip[xlsxName]));
  const ws = wb.getWorksheet('양식');
  assert.equal(ws.getCell('D18').value, '2026.02');
  assert.match(String(ws.getCell('R18').value || ''), /대장 지번 상이\(부번 무시\)/);
});

test('모의 useAprDay 가 runBatch 를 거쳐 D열 연·월로 기록된다', async () => {
  const result = await runBatch([buildingFile()], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    readPdf: async () => buildingPageModel(BUILDING_ADDRESS),
    bldreg: {
      mode: 'manual',
      manualKey: 'test-key',
      fetchImpl: async () => mockResponse(fixture('title_single.json')),
    },
  });
  assert.equal(result.report.bldreg.matched, 1);
  assert.equal(result.report.bldreg.categories.auth, undefined);
  const zip = unzipSync(new Uint8Array(await result.zipBlob.arrayBuffer()));
  const xlsxName = Object.keys(zip).find((name) => name.endsWith('.xlsx'));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(zip[xlsxName]));
  assert.equal(wb.getWorksheet('양식').getCell('D18').value, '2026.02');
});

test('건축물대장 키 오류는 리포트에 키 오류로, 결과 없음은 결과 없음으로 남는다', async () => {
  const authEnvelope = {
    OpenAPI_ServiceResponse: {
      cmmMsgHeader: {
        errMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR',
        returnAuthMsg: '등록되지 않은 서비스키',
        returnReasonCode: '30',
      },
    },
  };
  const auth = await runBatch([buildingFile(1)], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    readPdf: async () => buildingPageModel(BUILDING_ADDRESS),
    bldreg: {
      mode: 'manual',
      manualKey: 'bad',
      fetchImpl: async () => httpResponse(403, authEnvelope),
    },
  });
  assert.equal(auth.report.bldreg.categories.auth, 1);
  assert.equal(auth.report.bldreg.keyError.kind, 'auth');
  const authZip = unzipSync(new Uint8Array(await auth.zipBlob.arrayBuffer()));
  assert.match(strFromU8(authZip['오류_리포트.txt']), /\[건축물대장\][\s\S]*키 오류: 1건/);

  const empty = await runBatch([buildingFile(2)], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    readPdf: async () => buildingPageModel(BUILDING_ADDRESS),
    bldreg: {
      mode: 'manual',
      manualKey: 'ok',
      fetchImpl: async () => mockResponse(fixture('title_empty.json')),
    },
  });
  assert.equal(empty.report.bldreg.categories.no_result, 1);
  assert.equal(empty.report.bldreg.keyError, null);

  const missing = await runBatch([buildingFile(3)], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    readPdf: async () => buildingPageModel(BUILDING_ADDRESS),
    bldreg: { mode: 'manual', manualKey: '' },
  });
  assert.equal(missing.report.bldreg.categories.key_missing, 1);
  assert.equal(missing.report.bldreg.keyError.kind, 'key_missing');
});

test('기본 설정에서 P7 8개 PDF 전체 처리 중 fetch 호출 0회(코드표 fetch 포함)', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error('fetch 호출 금지');
  };
  try {
    const result = await runBatch(normalNames.map(file), {
      template: templateBuf,
      mapping,
      runDate: RUN_DATE,
      createCanvas,
    });
    assert.equal(calls, 0, '기본 설정에서 fetch 가 호출되면 안 된다.');
    assert.equal(result.report.bldreg.enabled, false);
    assert.equal(result.report.bldreg.categories.off, 4, '건물·집합건물 4건은 키 없음(사용 안 함)');
  } finally {
    globalThis.fetch = original;
  }
});

test('건축년도 활성 + 지번 매칭 실패 → W23, D 공란, 비고, API 호출 0', async () => {
  let calls = 0;
  const { report, zipBlob } = await runBatch([file(normalNames[6])], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
    bldreg: {
      enabled: true,
      serviceKey: 'test-key',
      fetchImpl: async () => {
        calls += 1;
        return mockResponse(fixture('title_single.json'));
      },
    },
  });
  const key = normalNames[6].replace(/\.pdf$/i, '');
  assert.equal(calls, 0, '법정동 매칭 실패면 API 를 호출하지 않는다.');
  assert.ok(report.files[key].codes.includes('W23'));
  assert.equal(report.bldreg.enabled, true);
  assert.equal(report.bldreg.called, 0);
  assert.equal(report.bldreg.categories.address, 1);

  const zip = unzipSync(new Uint8Array(await zipBlob.arrayBuffer()));
  const xlsxName = Object.keys(zip).find((name) => name.endsWith('.xlsx'));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(zip[xlsxName]));
  const ws = wb.getWorksheet('양식');
  assert.equal(ws.getCell('D18').value, null, '건축년도는 공란');
  assert.match(String(ws.getCell('R18').value || ''), /건축년도 확인 필요/);
});

test('D열: builtYearMonth 가 있으면 건물 첫 행에 연·월(YYYY.MM)을 쓴다', async () => {
  const groups = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'groups', 'expected_groups.json'), 'utf8'));
  const group = JSON.parse(JSON.stringify(groups[1]));
  group.building[0].builtYearMonth = '2026.02';
  const buffer = await writeWorkbook(templateBuf, group, mapping);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  assert.equal(wb.getWorksheet('양식').getCell('D18').value, '2026.02');
});

test('D열: builtYearMonth 가 없으면 기존 builtYear(연도)로 폴백한다', async () => {
  const groups = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'groups', 'expected_groups.json'), 'utf8'));
  const group = JSON.parse(JSON.stringify(groups[1]));
  group.building[0].builtYear = 2026;
  const buffer = await writeWorkbook(templateBuf, group, mapping);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  assert.equal(wb.getWorksheet('양식').getCell('D18').value, 2026);
});

test('인증키는 dist·localStorage·로그·URL 해시에 저장되지 않는다', async () => {
  const mockKey = 'MOCKKEY-1234567890-SECRET';
  const dist = fs.readFileSync(path.join(root, 'dist', '권리분석.html'), 'utf8');
  assert.ok(!dist.includes(mockKey), 'dist 에 키가 남으면 안 된다.');

  const source = fs.readFileSync(path.join(root, 'src', 'api', 'bldreg.js'), 'utf8');
  for (const forbidden of ['localStorage', 'sessionStorage', 'document.cookie', 'location.hash', 'console.log']) {
    assert.ok(!source.includes(forbidden), `bldreg.js 에 ${forbidden} 가 있으면 안 된다.`);
  }

  const docs = [
    { file: 'A', type: '건물', properties: [{ kind: 'building', address: '경기도 수원시 영통구 영통동 1' }] },
  ];
  const resolved = await resolveBuildingYears(docs, {
    serviceKey: mockKey,
    fetchImpl: async () => mockResponse(fixture('title_single.json')),
  });
  assert.ok(!JSON.stringify([...resolved.results.entries()]).includes(mockKey));

  const batch = await runBatch([file(normalNames[6])], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
    bldreg: {
      enabled: true,
      serviceKey: mockKey,
      fetchImpl: async () => mockResponse(fixture('title_single.json')),
    },
  });
  assert.ok(!JSON.stringify(batch.report).includes(mockKey), '리포트에 키가 남으면 안 된다.');
});

test('번들에 내장 코드표의 시도명이 있고 CSP connect-src 는 API 호스트만 허용', () => {
  const dist = fs.readFileSync(path.join(root, 'dist', '권리분석.html'), 'utf8');
  assert.ok(dist.includes('전남광주통합특별시'), '내장 코드표 시도명');
  assert.ok(dist.includes('전북특별자치도'), '내장 코드표 시도명');
  assert.match(dist, /connect-src https:\/\/apis\.data\.go\.kr/);
  assert.ok(!dist.includes('www.data.go.kr'), '코드표 출처 URL 은 번들에서 제거되어야 한다.');
});

test('extractDongName: 지번 뒤 동명만 뽑고 법정동 이름은 쓰지 않는다', () => {
  assert.equal(extractDongName('가상도 시험군 시험읍 샘플리 77-1 가동'), '가동');
  assert.equal(extractDongName('경기도 수원시 영통구 영통동 1'), '');
  assert.equal(extractDongName('서울 어딘가 500 테스트아파트 제101동 제5층 제502호'), '101동');
});
