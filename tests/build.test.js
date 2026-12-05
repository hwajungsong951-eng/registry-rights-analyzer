// P1 추가 지시: 브라우저 번들의 최신 API 호환(폴리필) 검사
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertModernApis, MODERN_APIS } from '../scripts/modern-apis.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distFile = path.join(root, 'dist', '권리분석.html');
const compatFile = path.join(root, 'src', 'pdf', 'compat.js');

test('빌드 산출물의 최신 API는 모두 compat.js 폴리필로 덮인다', () => {
  const html = fs.readFileSync(distFile, 'utf8');
  const compat = fs.readFileSync(compatFile, 'utf8');
  const used = assertModernApis(html, compat);
  assert.ok(used.includes('Promise.withResolvers'), 'withResolvers 사용이 탐지되어야 한다.');
  assert.ok(used.includes('Promise.try'));
  const markers = html.match(/\/\*__COMPAT_START__\*\//g) || [];
  assert.ok(markers.length >= 2, `compat 블록이 ${markers.length}개`);
});

test('폴리필이 없는 최신 API가 섞이면 검사가 실패한다', () => {
  const fakeHtml = '/*__COMPAT_START__*/x/*__COMPAT_END__*/ /*__COMPAT_START__*/y/*__COMPAT_END__*/ Object.groupBy(a, b);';
  assert.throws(() => assertModernApis(fakeHtml, 'var x = 1;'), /Object\.groupBy/);
});

test('Chrome 100에 없는 API를 지운 상태에서도 compat + pdf.js 가 F01을 읽는다', () => {
  const result = spawnSync(process.execPath, [path.join(root, 'tests', 'helpers', 'compat-child.mjs')], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120000,
  });
  assert.equal(result.status, 0, `자식 프로세스 실패\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /COMPAT OK/);
});

test('최신 API 목록이 비어 있지 않고 withResolvers 를 포함한다', () => {
  assert.ok(MODERN_APIS.length >= 10);
  assert.ok(MODERN_APIS.some((api) => api.name === 'Promise.withResolvers'));
});
