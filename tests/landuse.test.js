// P10: 용도지역(vworld) — 국토계획법상 용도지역 필터·상태 표기·S열 출력·PDF 80개 제한.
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
import { validateTemplate } from '../src/excel/mapping.js';
import { MAX_PDF } from '../src/limits.js';
import { pnuFromAddress } from '../src/api/bjd.js';
import {
  LAND_USE_BASIS,
  buildLandUseUrl,
  landUseKey,
  parseLandUse,
  resolveLandUses,
  selectLandUseZones,
} from '../src/api/landuse.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'fixtures', 'pdf');
const templateBuf = fs.readFileSync(path.join(root, 'template_blank.xlsx'));
const mapping = JSON.parse(fs.readFileSync(path.join(root, 'cell_mapping.json'), 'utf8'));
const groups = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'groups', 'expected_groups.json'), 'utf8'));
const stressGroups = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'groups', 'stress_groups.json'), 'utf8'));
const RUN_DATE = '2026-12-05';
const F01 = fs.readdirSync(pdfDir).find((name) => name.startsWith('F01'));
const F02 = fs.readdirSync(pdfDir).find((name) => name.startsWith('F02'));
const file = (name) => ({ name, data: new Uint8Array(fs.readFileSync(path.join(pdfDir, name))) });
const F01_PAGE_MODEL = JSON.parse(
  fs.readFileSync(
    path.join(root, 'fixtures', 'pagemodel', fs.readdirSync(path.join(root, 'fixtures', 'pagemodel')).find((name) => name.startsWith('F01'))),
    'utf8',
  ),
);

/**
 * F01 합성 PDF의 PageModel에서 소재지 단어만 실제 법정동 이름 + 가짜 지번으로 바꾼다.
 * 좌표는 그대로 두어 열 경계 판정이 흔들리지 않게 한다.
 */
function pageModelWithAddress(address) {
  const tokens = address.split(/\s+/);
  const replace = new Map([
    ['가상도', tokens[0]],
    ['시험시', tokens[1]],
    ['시험군', tokens[1]],
    ['연습면', tokens[2]],
    ['연습리', tokens[3]],
    ['12', tokens.slice(4).join(' ')],
  ]);
  const model = structuredClone(F01_PAGE_MODEL);
  for (const page of model.pages) {
    // fixture 는 [text,x0,top,x1,bottom,size] 배열이다. 제품 PageModel 은 객체 단어를 쓰고
    // 어댑터가 30pt 이상 워터마크를 뺀다(p1 테스트와 같은 규칙).
    page.words = page.words
      .filter((word) => word[5] < 30)
      .map((word) => {
        const text = replace.has(word[0]) ? replace.get(word[0]) : word[0];
        return { text, x0: word[1], top: word[2], x1: word[3], bottom: word[4], size: word[5] };
      });
    // 선분·이미지도 fixture 는 배열, 제품 모델은 객체다.
    page.vsegs = page.vsegs.map(([x, top, bottom]) => ({ x, top, bottom }));
    page.hsegs = page.hsegs.map(([x0, x1, y, color, lineWidth]) => ({ x0, x1, y, color, lineWidth }));
    page.images = page.images.map(([x0, top, x1, bottom]) => ({ x0, top, x1, bottom }));
  }
  return model;
}

async function loadWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  return wb;
}

test('용도지역: 국토계획법상 용도지역만 고르고 (포함/저촉)을 붙인다', () => {
  const payload = {
    landUses: {
      resultCode: '0',
      resultMsg: 'OK',
      field: [
        { prposAreaDstrcCodeNm: '도시지역', cnflcAt: '1', cnflcAtNm: '포함' },
        { prposAreaDstrcCodeNm: '제2종일반주거지역', cnflcAt: '1', cnflcAtNm: '포함' },
        { prposAreaDstrcCodeNm: '계획관리지역', cnflcAt: '1', cnflcAtNm: '포함' },
        { prposAreaDstrcCodeNm: '농림지역', cnflcAt: '2', cnflcAtNm: '저촉' },
        { prposAreaDstrcCodeNm: '개발제한구역', cnflcAt: '1', cnflcAtNm: '포함' },
        { prposAreaDstrcCodeNm: '농업진흥구역', cnflcAt: '1', cnflcAtNm: '포함' },
        { prposAreaDstrcCodeNm: '상세계획구역', cnflcAt: '1', cnflcAtNm: '포함' },
        { prposAreaDstrcCodeNm: '시가화조정구역', cnflcAt: '1', cnflcAtNm: '포함' },
      ],
    },
  };
  const parsed = parseLandUse(payload);
  assert.equal(parsed.ok, true);
  assert.equal(
    parsed.text,
    '제2종일반주거지역(포함)·계획관리지역(포함)·농림지역(저촉)·개발제한구역(포함)·농업진흥구역(포함)',
  );
  assert.deepEqual(parsed.excluded, ['상세계획구역', '시가화조정구역']);
  assert.match(LAND_USE_BASIS, /국토계획법상 용도지역/);
});

test('용도지역: 세분 전 도시지역만 오면 도시지역으로 표시하고 상태 코드를 해석한다', () => {
  const selected = selectLandUseZones([
    { name: '도시지역', cnflcAt: '1' },
    { name: '보전관리지역', cnflcAt: '2' },
  ]);
  assert.equal(selected.text, '보전관리지역(저촉)');
  const onlyGeneric = parseLandUse({
    landUses: { resultCode: '0', field: [{ prposAreaDstrcCodeNm: '도시지역', cnflcAt: '1' }] },
  });
  assert.equal(onlyGeneric.text, '도시지역(포함)');
  const empty = parseLandUse({ landUses: { resultCode: '0', field: [] } });
  assert.equal(empty.text, '');
  assert.equal(empty.note, '확인 필요');
  assert.equal(empty.errorKind, 'no_data');
});

test('용도지역 오류: 일일 한도·도메인·키·파라미터를 구분한다', () => {
  const limit = parseLandUse({
    landUses: {
      resultCode: 'LIMIT_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS',
      resultMsg: '일일 요청 한도를 초과했습니다.',
    },
  });
  assert.equal(limit.errorKind, 'daily_limit');
  assert.equal(limit.authError, false);
  const domain = parseLandUse({ error: { code: 'INVALID_DOMAIN', text: '등록되지 않은 도메인입니다.' } });
  assert.equal(domain.errorKind, 'domain');
  const auth = parseLandUse({ landUses: { resultCode: 'INVALID_KEY', resultMsg: '등록되지 않은 인증키입니다.' } });
  assert.equal(auth.errorKind, 'auth');
  assert.equal(auth.authError, true);
  const param = parseLandUse({ landUses: { resultCode: 'PARAM_REQUIRED', resultMsg: '필수 파라미터 누락' } });
  assert.equal(param.errorKind, 'param');
});

test('용도지역 URL: key·domain·pnu·format·numOfRows, 키는 한 번만 인코딩', () => {
  const url = buildLandUseUrl({
    key: 'KEY/1',
    domain: 'localhost',
    pnu: '1111010100100010000',
    numOfRows: 1000,
  });
  assert.match(url, /^https:\/\/api\.vworld\.kr\/ned\/data\/getLandUseAttr\?/);
  assert.match(url, /key=KEY%2F1/);
  assert.match(url, /domain=localhost/);
  assert.match(url, /pnu=1111010100100010000/);
  assert.match(url, /format=json/);
  assert.match(url, /numOfRows=1000/);
  const encoded = buildLandUseUrl({ key: 'A%2FB', pnu: '1' });
  assert.match(encoded, /key=A%2FB/);
});

test('resolveLandUses: 꺼져 있으면 호출 0, 켜면 PNU 중복 1회, 실패는 확인 필요', async () => {
  const item = { file: 'L1', address: '서울특별시 종로구 청운동 1' };
  let calls = 0;
  const off = await resolveLandUses([item], {
    mode: 'off',
    jsonpImpl: async () => {
      calls += 1;
      return {};
    },
  });
  assert.equal(off.called, 0);
  assert.equal(off.results.size, 0);
  assert.equal(calls, 0);

  const urls = [];
  const on = await resolveLandUses([item, { ...item, file: 'L2' }], {
    mode: 'manual',
    manualKey: 'KEY',
    domain: 'localhost',
    jsonpImpl: async (url) => {
      urls.push(url);
      return {
        landUses: {
          resultCode: '0',
          field: [{ prposAreaDstrcCodeNm: '계획관리지역', cnflcAt: '1', cnflcAtNm: '포함' }],
        },
      };
    },
  });
  assert.equal(on.called, 1);
  assert.equal(urls.length, 1);
  assert.equal(on.results.get(landUseKey('L1', item.address)).text, '계획관리지역(포함)');
  assert.equal(on.results.get(landUseKey('L2', item.address)).text, '계획관리지역(포함)');
  assert.equal(on.requests, 1);

  const failed = await resolveLandUses([item], {
    mode: 'manual',
    manualKey: 'KEY',
    jsonpImpl: async () => {
      throw new Error('network');
    },
  });
  const info = failed.results.get(landUseKey('L1', item.address));
  assert.equal(info.text, '확인 필요');
  assert.equal(info.errorKind, 'network');
  assert.equal(failed.failed, 1);
});

test('S열(용도지역): 토지 행만 값, 머리글 병합·숨김 해제·너비 15, 비고 서식 복사', async () => {
  const group = structuredClone(groups[0]);
  group.land[0].landUse = '계획관리지역(포함)·농림지역(저촉)';
  group.land[1].landUse = '확인 필요';
  const originalRemark = group.land[0].remark;
  const out = await writeWorkbook(templateBuf, group, mapping);
  const ws = (await loadWorkbook(out)).getWorksheet('양식');

  assert.equal(ws.getCell('S5').value, '용도지역');
  assert.equal(ws.getColumn('S').hidden, false);
  assert.ok(Math.abs(ws.getColumn('S').width - mapping.landUse.width) < 0.1);
  assert.ok(ws.model.merges.includes('S5:S6'));
  assert.ok(ws.model.merges.includes('A2:S2'));
  assert.equal(ws.getCell('S7').value, '계획관리지역(포함)·농림지역(저촉)');
  assert.equal(ws.getCell('S8').value, '확인 필요');
  assert.equal(ws.getCell('R7').value, originalRemark);
  assert.equal(ws.getCell('S7').style.border?.left?.style, ws.getCell('R7').style.border?.left?.style);
  assert.equal(ws.getCell('S5').style.fill?.fgColor?.argb, ws.getCell('R5').style.fill?.fgColor?.argb);
  assert.match(ws.pageSetup.printArea, /A2:S48/);

  // 건물 전용 시트는 용도지역 칸이 비어 있다.
  const building = await writeWorkbook(templateBuf, structuredClone(groups[1]), mapping);
  const bws = (await loadWorkbook(building)).getWorksheet('양식');
  assert.equal(bws.getCell('S5').value, '용도지역');
  for (let row = 7; row <= 9; row += 1) assert.equal(bws.getCell(`S${row}`).value, null);
});

test('근저당 열이 삽입되면 용도지역도 비고 오른쪽으로 이동한다(S→V)', async () => {
  const group = structuredClone(stressGroups[0]);
  if (group.land && group.land[0]) group.land[0].landUse = '생산관리지역(포함)';
  const out = await writeWorkbook(templateBuf, group, mapping);
  const ws = (await loadWorkbook(out)).getWorksheet('양식');
  // 근저당 3열 삽입 → 원본 S(19)는 V(22), 비고는 U.
  assert.equal(ws.getCell('V5').value, '용도지역');
  assert.ok(ws.model.merges.includes('V5:V6'));
  assert.ok(ws.model.merges.includes('A2:V2'));
  if (group.land && group.land[0]) assert.equal(ws.getCell('V7').value, '생산관리지역(포함)');
});

test('E07: 용도지역 칸은 비어 있거나 머리글이면 통과, 다른 값이면 중단', async () => {
  const wb = await loadWorkbook(templateBuf);
  const empty = validateTemplate(wb.getWorksheet('양식'), mapping);
  assert.equal(empty.ok, true);

  const header = await loadWorkbook(templateBuf);
  header.getWorksheet('양식').getCell('S5').value = '용도지역';
  assert.equal(validateTemplate(header.getWorksheet('양식'), mapping).ok, true);

  const bad = await loadWorkbook(templateBuf);
  bad.getWorksheet('양식').getCell('S5').value = '다른 머리글';
  const result = validateTemplate(bad.getWorksheet('양식'), mapping);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.label === '용도지역'));
});

test('runBatch: 용도지역 옵션이 꺼져 있으면 호출하지 않고 landUse.enabled=false', async () => {
  let calls = 0;
  const result = await runBatch([file(F01)], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
    landUse: {
      mode: 'off',
      jsonpImpl: async () => {
        calls += 1;
        return { landUses: { resultCode: '0', field: [] } };
      },
    },
  });
  assert.equal(calls, 0);
  assert.equal(result.report.landUse.enabled, false);
  assert.equal(result.report.parcels[0].landUse, '');
});

test('runBatch: 용도지역 조회 실패는 확인 필요로 쓰고 나머지 처리는 계속한다', async () => {
  let calls = 0;
  const result = await runBatch([file(F01)], {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    createCanvas,
    landUse: {
      mode: 'manual',
      manualKey: 'KEY',
      domain: 'localhost',
      jsonpImpl: async () => {
        calls += 1;
        return { landUses: { resultCode: '0', field: [] } };
      },
    },
  });
  // 합성 주소는 법정동 코드표에 없어 PNU 생성 단계에서 실패한다(외부 호출 없음).
  assert.equal(calls, 0);
  assert.equal(result.report.landUse.enabled, true);
  assert.equal(result.report.landUse.called, 0);
  assert.equal(result.report.landUse.failed, result.report.parcels.length);
  assert.ok(result.report.parcels.length >= 1);
  assert.equal(result.report.parcels[0].landUse, '확인 필요');

  const zip = unzipSync(new Uint8Array(await result.zipBlob.arrayBuffer()));
  const xlsxName = Object.keys(zip).find((name) => name.endsWith('.xlsx'));
  const ws = (await loadWorkbook(Buffer.from(zip[xlsxName]))).getWorksheet('양식');
  assert.equal(ws.getCell('S7').value, '확인 필요');
});

test('정상 경로: 실제 법정동 + 가짜 지번 → PNU → 모의 공시지가·용도지역 → G/S열·요약표', async () => {
  const cases = [
    {
      file: '청운동',
      address: '서울특별시 종로구 청운동 123-4',
      pnu: '1111010100101230004',
      price: 1234567,
      landUse: '제2종일반주거지역(포함)',
    },
    {
      file: '아미리',
      address: '경기도 이천시 부발읍 아미리 산 45-2',
      pnu: '4150025330200450002',
      price: 7654321,
      landUse: '계획관리지역(포함)',
    },
  ];
  for (const item of cases) {
    const converted = pnuFromAddress(item.address);
    assert.equal(converted.ok, true, `${item.address} PNU 생성`);
    assert.equal(converted.pnu, item.pnu);
    assert.match(converted.pnu, /^\d{19}$/);
  }

  const pricePnus = [];
  const landUsePnus = [];
  const result = await runBatch(
    cases.map((item, index) => ({
      name: `${item.file}.pdf`,
      data: new Uint8Array([0x25, 0x50, 0x44, 0x46, index]),
    })),
    {
      template: templateBuf,
      mapping,
      runDate: RUN_DATE,
      readPdf: async (_bytes, meta) => {
        const item = cases.find((candidate) => meta.name === `${candidate.file}.pdf`);
        return pageModelWithAddress(item.address);
      },
      readRasterMasks: async () => null,
      landPrice: {
        mode: 'manual',
        manualKey: 'KEY',
        domain: 'localhost',
        jsonpImpl: async (url) => {
          const pnu = new URL(url).searchParams.get('pnu');
          pricePnus.push(pnu);
          const item = cases.find((candidate) => candidate.pnu === pnu);
          return {
            indvdLandPrices: {
              resultCode: '0',
              field: [{ pblntfPclnd: String(item.price), stdrYear: 2026 }],
            },
          };
        },
      },
      landUse: {
        mode: 'manual',
        manualKey: 'KEY',
        domain: 'localhost',
        jsonpImpl: async (url) => {
          const pnu = new URL(url).searchParams.get('pnu');
          landUsePnus.push(pnu);
          const item = cases.find((candidate) => candidate.pnu === pnu);
          return {
            landUses: {
              resultCode: '0',
              field: [
                {
                  pnu,
                  prposAreaDstrcCodeNm: item.landUse.replace('(포함)', ''),
                  cnflcAt: '1',
                  cnflcAtNm: '포함',
                },
              ],
            },
          };
        },
      },
    },
  );

  assert.equal(result.report.sheets.length, 1);
  assert.equal(result.report.landPrice.matched, 2);
  assert.equal(result.report.landUse.matched, 2);
  assert.deepEqual(pricePnus.sort(), cases.map((item) => item.pnu).sort());
  assert.deepEqual(landUsePnus.sort(), cases.map((item) => item.pnu).sort());
  assert.equal(result.report.parcels.length, 2);

  // 요약표 데이터(report.parcels)까지 값이 이어진다.
  for (const item of cases) {
    const parcel = result.report.parcels.find((row) => row.address === item.address);
    assert.ok(parcel, `요약표에 ${item.address}`);
    assert.equal(parcel.landPrice, item.price);
    assert.equal(parcel.landPriceYear, 2026);
    assert.equal(parcel.landUse, item.landUse);
  }

  const zip = unzipSync(new Uint8Array(await result.zipBlob.arrayBuffer()));
  const xlsxName = Object.keys(zip).find((name) => name.endsWith('.xlsx'));
  const ws = (await loadWorkbook(Buffer.from(zip[xlsxName]))).getWorksheet('양식');
  assert.equal(ws.getCell('G5').value, '공시 지가 (2026)');
  assert.equal(ws.getCell('S5').value, '용도지역');
  const rowByAddress = new Map();
  for (let row = 7; row <= 8; row += 1) rowByAddress.set(ws.getCell(`B${row}`).value, row);
  for (const item of cases) {
    const row = rowByAddress.get(item.address);
    assert.ok(row, `엑셀 B열에 ${item.address}`);
    assert.equal(ws.getCell(`G${row}`).value, item.price);
    assert.equal(ws.getCell(`S${row}`).value, item.landUse);
  }
});

test('근저당 5개(열 2개 삽입) 케이스에서 용도지역은 U열에 들어간다', async () => {
  const group = structuredClone(stressGroups[0]);
  group.mortgages = group.mortgages.slice(0, 5);
  for (const row of [...(group.land || []), ...(group.building || [])]) {
    row.marks = (row.marks || []).filter((mark) => mark < 5);
  }
  group.land[0].landUse = '계획관리지역(포함)';
  const out = await writeWorkbook(templateBuf, group, mapping);
  const ws = (await loadWorkbook(out)).getWorksheet('양식');
  // 기본 3열 + 2열 삽입 → 비고 T, 용도지역 U.
  assert.equal(ws.getCell('U5').value, '용도지역');
  assert.ok(ws.model.merges.includes('U5:U6'));
  assert.ok(ws.model.merges.includes('A2:U2'));
  assert.equal(ws.getCell('U7').value, '계획관리지역(포함)');
});

test('모든 PDF가 실패해 시트가 0개면 ZIP 없이 리포트만 만든다', async () => {
  const result = await runBatch(
    [{ name: '깨진.pdf', data: new Uint8Array([1, 2, 3, 4]) }],
    {
      template: templateBuf,
      mapping,
      runDate: RUN_DATE,
      createCanvas,
    },
  );
  assert.equal(result.report.sheets.length, 0);
  assert.equal(result.zipBlob, null);
  assert.ok(result.reportBlob, '리포트 텍스트 Blob');
  assert.equal(result.reportFileName, '처리결과_리포트.txt');
  const text = await result.reportBlob.text();
  assert.match(text, /PDF 1개 중 실패 1개/);
  assert.match(text, /\[E99\]/);
});

test('PDF 80개 제한: 81개는 고정 문구로 거절, 80개는 처리한다', async () => {
  assert.equal(MAX_PDF, 80);
  const many = (count) =>
    Array.from({ length: count }, (_, index) => ({
      name: `p${index}.pdf`,
      data: new Uint8Array([0x25, 0x50, index & 0xff, index >> 8]),
    }));
  await assert.rejects(
    () => runBatch(many(81), { template: templateBuf, mapping, runDate: RUN_DATE }),
    /PDF는 최대 80개까지 첨부할 수 있습니다\(현재 81개\)/,
  );

  const emptyPage = { n: 1, w: 595.28, h: 841.89, words: [], vsegs: [], hsegs: [], images: [] };
  const result = await runBatch(many(80), {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    readPdf: async () => ({ producer: null, info: {}, pdfVersion: '1.4', pages: [emptyPage] }),
  });
  assert.equal(result.report.failed.length, 80);
  assert.equal(result.report.sheets.length, 0);
});

test('PDF 파싱은 최대 2개만 동시에 실행한다', async () => {
  let active = 0;
  let maxActive = 0;
  const files = Array.from({ length: 8 }, (_, index) => ({
    name: `c${index}.pdf`,
    data: new Uint8Array([0x25, 0x50, 0x43, index]),
  }));
  await runBatch(files, {
    template: templateBuf,
    mapping,
    runDate: RUN_DATE,
    readPdf: async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return {
        producer: null,
        info: {},
        pdfVersion: '1.4',
        pages: [{ n: 1, w: 595.28, h: 841.89, words: [], vsegs: [], hsegs: [], images: [] }],
      };
    },
  });
  assert.ok(maxActive <= 2, `동시 파싱 ${maxActive}개`);
  assert.equal(maxActive, 2);
});
