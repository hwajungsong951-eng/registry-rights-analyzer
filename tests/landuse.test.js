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
