// P7 추가 지시: npm run samples 가 정답 5개 + 스트레스_01 xlsx 를 out/samples 에 만든다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { buildSamples, SAMPLE_NAMES } from '../scripts/samples.mjs';

test('샘플 산출: 정답 5개 + 스트레스_01 xlsx 6개를 만들고 다시 열 수 있다', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'registry-samples-'));
  const files = await buildSamples(dir);

  assert.deepEqual(
    files.map((file) => path.basename(file)),
    SAMPLE_NAMES.map((name) => `${name}.xlsx`),
  );
  for (const file of files) {
    const stat = await fs.stat(file);
    assert.ok(stat.size > 1000, `${file}: 너무 작음`);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await fs.readFile(file));
    assert.ok(wb.getWorksheet('양식'), `${file}: 양식 시트`);
  }
});
