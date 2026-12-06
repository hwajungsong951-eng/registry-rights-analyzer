// 토지 공시지가(vworld JSONP) — PNU·URL·응답 파싱·최신연도 fallback·G열.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { unzipSync } from 'fflate';
import { createCanvas } from '@napi-rs/canvas';
import '../src/pdf/compat.js';
import { runBatch } from '../src/batch/pipeline.js';
import { writeWorkbook } from '../src/excel/writer.js';
import { lookupBjd, pnuFromAddress } from '../src/api/bjd.js';
import {
  buildLandPriceUrl,
  fetchLandPrice,
  parseLandPrice,
  resolveLandPrices,
} from '../src/api/landprice.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'fixtures', 'pdf');
const templateBuf = fs.readFileSync(path.join(root, 'template_blank.xlsx'));
const mapping = JSON.parse(fs.readFileSync(path.join(root, 'cell_mapping.json'), 'utf8'));
const groups = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'groups', 'expected_groups.json'), 'utf8'));
const normalNames = fs.readdirSync(pdfDir).filter((name) => name.endsWith('.pdf')).sort();
const RUN_DATE = '2026-12-05';
const file = (name) => ({ name, data: new Uint8Array(fs.readFileSync(path.join(pdfDir, name))) });

test('PNU: 법정동코드 + 필지구분(1/2) + 본번 + 부번 19자리', () => {
  const bjd = lookupBjd('서울특별시 종로구 청운동 1');
  assert.equal(bjd.ok, true);
  assert.equal(bjd.code, '1111010100');
  const pnu = pnuFromAddress('서울특별시 종로구 청운동 1');
  assert.equal(pnu.ok, true);
  assert.equal(pnu.pnu, '1111010100100010000');
  const mountain = pnuFromAddress('서울특별시 종로구 청운동 산 12-3');
  assert.equal(mountain.pnu, '1111010100200120003');
  // '외 5필지'·여러 필지 표기에서 첫 필지를 쓴다.
  assert.equal(pnuFromAddress('경상북도 청도군 청도읍 송읍리 323외 5필지').pnu, '4782025322103230000');
  assert.equal(
    pnuFromAddress('경상북도 청도군 청도읍 송읍리 323, 299-5, 315-16').pnu,
    '4782025322103230000',
  );
});

test('공시지가 URL: key·domain·pnu·format·stdrYear·callback', () => {
  const url = buildLandPriceUrl({
    key: 'KEY-1',
    domain: 'localhost',
    pnu: '1111010100100010000',
    stdrYear: 2025,
    callback: 'cb1',
  });
  assert.match(url, /^https:\/\/api\.vworld\.kr\/ned\/data\/getIndvdLandPriceAttr\?/);
  assert.match(url, /key=KEY-1/);
  assert.match(url, /domain=localhost/);
  assert.match(url, /pnu=1111010100100010000/);
  assert.match(url, /format=json/);
  assert.match(url, /stdrYear=2025/);
  assert.match(url, /callback=cb1/);
});

test('공시지가 응답: 최신 연도 선택, 요청 연도 우선, 키 오류 구분', () => {
  const payload = {
    indvdLandPrices: {
      resultCode: '0',
      resultMsg: 'OK',
      field: [
        { pblntfPclnd: '1,000,000', stdrYear: 2024 },
        { pblntfPclnd: '1,200,000', stdrYear: 2025 },
      ],
    },
  };
  const latest = parseLandPrice(payload);
  assert.equal(latest.price, 1200000);
  assert.equal(latest.year, 2025);
  const requested = parseLandPrice(payload, { year: 2024 });
  assert.equal(requested.price, 1000000);
  assert.equal(requested.year, 2024);

  const keyError = parseLandPrice({
    indvdLandPrices: { resultCode: 'INVALID_KEY', resultMsg: '등록되지 않은 인증키입니다.' },
  });
  assert.equal(keyError.authError, true);
  assert.equal(keyError.price, null);

  const xml =
    '<response><fields><field><pblntfPclnd>900000</pblntfPclnd><stdrYear>2023</stdrYear></field></fields></response>';
  const parsedXml = parseLandPrice(xml);
  assert.equal(parsedXml.price, 900000);
  assert.equal(parsedXml.year, 2023);
});

test('공시지가 응답: vworld error 객체·한글 메시지도 키 오류로 구분', () => {
  const err = parseLandPrice({
    error: { level: 3, code: 'INVALID_KEY', text: '등록되지 않은 인증키입니다.' },
  });
  assert.equal(err.authError, true);
  assert.equal(err.price, null);
  const korean = parseLandPrice({
    indvdLandPrices: { resultCode: '21', resultMsg: '등록되지 않은 인증키입니다.' },
  });
  assert.equal(korean.authError, true);
});

test('resolveLandPrices: JSONP 실패 시 fetch 로 재시도한다', async () => {
  const docs = [
    {
      file: 'L1',
      type: '토지',
      properties: [{ kind: 'land', address: '서울특별시 종로구 청운동 1' }],
    },
  ];
  const urls = [];
  const resolved = await resolveLandPrices(docs, {
    key: 'KEY',
    domain: 'localhost',
    runDate: RUN_DATE,
    jsonpImpl: async () => {
      throw new Error('JSONP script error');
    },
    fetchImpl: async (url) => {
      urls.push(url);
      const empty = url.includes('stdrYear=2026');
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            indvdLandPrices: {
              resultCode: '0',
              field: empty ? [] : [{ pblntfPclnd: '4321000', stdrYear: 2025 }],
            },
          }),
      };
    },
  });
  assert.equal(urls.length, 2, '2026 빈 결과 → 2025 재시도');
  assert.equal(resolved.results.get('L1').price, 4321000);
  assert.equal(resolved.results.get('L1').year, 2025);
});

test('resolveLandPrices: 토지만 조회, 최신연도 fallback, 건물 제외, 캐시', async () => {
  const docs = [
    {
      file: 'L1',
      type: '토지',
      properties: [{ kind: 'land', address: '서울특별시 종로구 청운동 1' }],
    },
    {
      file: 'L2',
      type: '토지',
      properties: [{ kind: 'land', address: '서울특별시 종로구 청운동 1' }],
    },
    {
      file: 'B1',
      type: '건물',
      properties: [{ kind: 'building', address: '서울특별시 종로구 청운동 1' }],
    },
  ];
  const urls = [];
  const jsonpImpl = async (url) => {
    urls.push(url);
    if (url.includes('stdrYear=2026')) {
      return { indvdLandPrices: { resultCode: '0', fields: { field: [] } } };
    }
    return {
      indvdLandPrices: {
        resultCode: '0',
        field: [{ pblntfPclnd: '1234567', stdrYear: 2025 }],
      },
    };
  };
  const resolved = await resolveLandPrices(docs, {
    key: 'KEY',
    domain: 'localhost',
    runDate: RUN_DATE,
    jsonpImpl,
  });
  assert.equal(resolved.results.get('L1').price, 1234567);
  assert.equal(resolved.results.get('L1').year, 2025);
  assert.equal(resolved.results.get('L2').price, 1234567);
  assert.equal(resolved.results.get('B1'), undefined);
  assert.equal(resolved.matched, 2);
  assert.equal(resolved.called, 2, '같은 PNU 는 캐시되어 2026→2025 두 번만 호출');
  assert.ok(urls.every((url) => !url.includes('B1')));
});

test('resolveLandPrices: 키 오류면 남은 호출 중단, 결과는 공란', async () => {
  const docs = [1, 2, 3].map((n) => ({
    file: `L${n}`,
    type: '토지',
    properties: [{ kind: 'land', address: `서울특별시 종로구 청운동 ${n}` }],
  }));
  let calls = 0;
  const jsonpImpl = async () => {
    calls += 1;
    return {
      indvdLandPrices: { resultCode: 'INVALID_KEY', resultMsg: '등록되지 않은 인증키입니다.' },
    };
  };
  const resolved = await resolveLandPrices(docs, {
    key: 'BAD',
    domain: 'localhost',
    runDate: RUN_DATE,
    jsonpImpl,
  });
  assert.equal(resolved.keyError.authError, true);
  assert.ok(calls <= 3, `키 오류 뒤 추가 호출: ${calls}`);
  for (const n of [1, 2, 3]) {
    assert.equal(resolved.results.get(`L${n}`).price, null);
  }
});

test('runBatch: 합성 주소가 법정동 코드와 맞지 않으면 공시지가는 공란', async () => {
  const landPdf = normalNames.find((name) => name.startsWith('F01')) || normalNames[0];
  let calls = 0;
  const jsonpImpl = async () => {
    calls += 1;
    return { indvdLandPrices: { resultCode: '0', field: [{ pblntfPclnd: '7654321', stdrYear: 2025 }] } };
  };
  const result = await runBatch([file(landPdf)], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
    landPrice: { enabled: true, key: 'KEY', domain: 'localhost', jsonpImpl },
  });
  assert.equal(result.report.landPrice.enabled, true);
  assert.equal(result.report.landPrice.considered, 1);
  assert.equal(result.report.landPrice.requests, 0);
  assert.equal(result.report.landPrice.matched, 0);
  assert.equal(calls, 0, 'PNU 를 만들 수 없으면 호출하지 않는다');
  const zip = unzipSync(new Uint8Array(await result.zipBlob.arrayBuffer()));
  const xlsx = Object.keys(zip).find((name) => name.endsWith('.xlsx'));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(zip[xlsx]));
  const ws = wb.getWorksheet('양식');
  assert.equal(ws.getCell('G7').value, null);
  assert.equal(ws.getCell('G5').value, '공시 지가 (2024)');
});

test('writeWorkbook: 토지 행 G열에 공시지가(원/㎡)를 쓰고 G5 연도를 갱신한다', async () => {
  const group = JSON.parse(JSON.stringify(groups[0]));
  group.land[0].landPrice = 7654321;
  group.land[0].landPriceYear = 2025;
  const buffer = await writeWorkbook(templateBuf, group, mapping);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.getWorksheet('양식');
  assert.equal(ws.getCell('G7').value, 7654321);
  assert.equal(ws.getCell('G5').value, '공시 지가 (2025)');
});

test('writeWorkbook: G5 는 가장 많이 쓴 연도, 다른 연도 행은 비고에 기준연도를 남긴다', async () => {
  const group = JSON.parse(JSON.stringify(groups[0]));
  // 3번째 토지 행을 합성으로 추가해 2026 2건 · 2025 1건을 만든다.
  group.land.push({ ...group.land[0], address: '가상도 시험시 연습면 연습리 12-9', marks: [], remark: '' });
  group.land[0].landPrice = '1,234,567'; // 문자열·쉼표도 숫자로 저장
  group.land[0].landPriceYear = 2026;
  group.land[1].landPrice = 2000000;
  group.land[1].landPriceYear = 2026;
  group.land[2].landPrice = 3000000;
  group.land[2].landPriceYear = 2025;

  const buffer = await writeWorkbook(templateBuf, group, mapping);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.getWorksheet('양식');

  assert.equal(ws.getCell('G5').value, '공시 지가 (2026)');
  assert.equal(ws.getCell('G7').value, 1234567);
  assert.equal(typeof ws.getCell('G7').value, 'number');
  assert.equal(ws.getCell('G8').value, 2000000);
  assert.equal(ws.getCell('G9').value, 3000000);
  // 대표 연도(2026)와 다른 2025년 행에만 기준연도를 붙인다.
  assert.equal(ws.getCell('R7').value, '갑구 제한: 가압류 1');
  assert.equal(ws.getCell('R8').value, null);
  assert.match(String(ws.getCell('R9').value), /공시지가 2025년 기준/);
});

test('writeWorkbook: G열에는 숫자 또는 공란만 들어간다(문자열·빈 문자열 금지)', async () => {
  const group = JSON.parse(JSON.stringify(groups[0]));
  group.land[0].landPrice = '';
  group.land[1].landPrice = '  ';
  let buffer = await writeWorkbook(templateBuf, group, mapping);
  let wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  let ws = wb.getWorksheet('양식');
  assert.equal(ws.getCell('G7').value, null);
  assert.equal(ws.getCell('G8').value, null);

  group.land[0].landPrice = 'abc';
  group.land[1].landPrice = -1;
  buffer = await writeWorkbook(templateBuf, group, mapping);
  wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  ws = wb.getWorksheet('양식');
  assert.equal(ws.getCell('G7').value, null);
  assert.equal(ws.getCell('G8').value, null);

  group.land[0].landPrice = '7654321';
  group.land[0].landPriceYear = 2026;
  buffer = await writeWorkbook(templateBuf, group, mapping);
  wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  ws = wb.getWorksheet('양식');
  assert.equal(ws.getCell('G7').value, 7654321);
  assert.equal(typeof ws.getCell('G7').value, 'number');
});

test('writeWorkbook: 공시지가 조회가 꺼져 있으면 G5 원본 머리글을 유지한다', async () => {
  const template = new ExcelJS.Workbook();
  await template.xlsx.load(templateBuf);
  const original = template.getWorksheet('양식').getCell('G5').value;

  const group = JSON.parse(JSON.stringify(groups[0]));
  for (const land of group.land) {
    delete land.landPrice;
    delete land.landPriceYear;
  }
  const buffer = await writeWorkbook(templateBuf, group, mapping);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  assert.equal(wb.getWorksheet('양식').getCell('G5').value, original);
});

test('writeWorkbook: 저장된 선택 셀을 A1로 고정한다(양식 원본은 J20)', async () => {
  const buffer = await writeWorkbook(templateBuf, groups[0], mapping);
  const zip = unzipSync(new Uint8Array(buffer));
  const sheet = Object.keys(zip).find((name) => name.includes('worksheets/sheet'));
  const xml = Buffer.from(zip[sheet]).toString('utf8');
  const views = xml.match(/<sheetViews>[\s\S]*?<\/sheetViews>/)[0];
  assert.match(views, /activeCell="A1"/);
  assert.doesNotMatch(views, /activeCell="J20"/);
});

test('writeWorkbook: 건물 행에는 공시지가를 쓰지 않는다', async () => {
  const group = JSON.parse(JSON.stringify(groups[1]));
  group.building[0].landPrice = 999999;
  const buffer = await writeWorkbook(templateBuf, group, mapping);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  assert.equal(wb.getWorksheet('양식').getCell('G18').value, null);
});
