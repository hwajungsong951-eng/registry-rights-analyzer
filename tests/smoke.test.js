// P0 스모크 테스트: 단일 파일 빌드·오프라인 점검·PDF 텍스트·양식 읽기
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import ExcelJS from 'exceljs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const distFile = path.join(distDir, '권리분석.html');
const fixturePdf = path.join(root, 'fixtures', 'pdf');
const templateUrl = path.join(root, 'template_blank.xlsx');

function readDist() {
  assert.ok(fs.existsSync(distFile), `빌드 산출물이 없습니다: ${distFile}`);
  return fs.readFileSync(distFile, 'utf8');
}

function markupOnly(html) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
}

test('① dist 는 HTML 1개 파일이고 외부 src/href 참조가 없다', () => {
  const entries = fs.readdirSync(distDir);
  assert.deepEqual(entries, ['권리분석.html'], `dist 안에는 HTML 1개만 있어야 합니다: ${entries.join(', ')}`);

  const html = readDist();
  const markup = markupOnly(html);
  const attrRe = /\b(src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  const external = [];
  let match;
  while ((match = attrRe.exec(markup)) !== null) {
    const value = (match[2] ?? match[3] ?? '').trim();
    if (!value || value.startsWith('data:') || value.startsWith('#')) continue;
    external.push(`${match[1]}="${value}"`);
  }
  assert.deepEqual(external, [], `외부 참조가 남아 있습니다: ${external.join(', ')}`);

  const inlineScripts = markup.match(/<script\b/g) || [];
  assert.equal(inlineScripts.length, 0, '마크업에 남은 <script> 태그가 없어야 합니다(모두 인라인).');

  // 번들 코드 안의 문자열("<script")은 태그가 아니다. 실제 요소만 센다.
  const lower = html.toLowerCase();
  let cursor = 0;
  let scriptTags = 0;
  let scriptTagText = '';
  while ((cursor = lower.indexOf('<script', cursor)) !== -1) {
    const tagEnd = html.indexOf('>', cursor);
    scriptTagText = html.slice(cursor, tagEnd + 1);
    assert.doesNotMatch(scriptTagText, /\bsrc\s*=/i, `스크립트에 src 가 있습니다: ${scriptTagText}`);
    scriptTags += 1;
    const close = lower.indexOf('</script>', tagEnd);
    if (close === -1) break;
    cursor = close + '</script>'.length;
  }
  assert.equal(scriptTags, 1, '인라인 <script> 는 정확히 1개여야 합니다.');
  assert.match(html, /<meta http-equiv="Content-Security-Policy"/i);
  assert.match(html, /createObjectURL/);
});

test('② check:offline 이 통과한다', () => {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'check-offline.mjs')], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `check:offline 실패\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /오프라인 점검 통과/);
});

test('③ pdf.js(legacy)로 F01 첫 쪽 텍스트를 읽는다', async () => {
  const file = fs.readdirSync(fixturePdf).find((name) => name.startsWith('F01') && name.endsWith('.pdf'));
  assert.ok(file, 'fixtures/pdf 에 F01 PDF 가 있어야 합니다.');

  const data = new Uint8Array(fs.readFileSync(path.join(fixturePdf, file)));
  const loadingTask = getDocument({ data, isEvalSupported: false });
  const doc = await loadingTask.promise;
  try {
    const page = await doc.getPage(1);
    const textContent = await page.getTextContent();
    const text = textContent.items.map((item) => item.str ?? '').join('');
    const compact = text.replace(/\s+/g, '');
    assert.ok(compact.includes('등기사항전부증명서'.replace(/\s+/g, '')), '첫 쪽에 등기사항전부증명서가 있어야 합니다.');
    assert.ok(compact.includes('[토지]'), '첫 쪽에 [토지] 표시가 있어야 합니다.');
  } finally {
    await loadingTask.destroy();
  }
});

test('④ ExcelJS 로 template_blank.xlsx 의 시트 이름과 병합 31개를 확인한다', async () => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(new Uint8Array(fs.readFileSync(templateUrl)));
  assert.deepEqual(
    workbook.worksheets.map((ws) => ws.name),
    ['양식'],
    '시트 이름은 양식 하나여야 합니다.',
  );
  const merges = workbook.getWorksheet('양식').model.merges;
  assert.equal(merges.length, 31, `병합 셀은 31개여야 합니다: ${merges.length}`);
});
