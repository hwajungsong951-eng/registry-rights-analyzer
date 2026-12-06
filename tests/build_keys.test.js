// 키 주입 빌드 회귀: 가짜 키가 번들에 들어가고, 그 빌드의 기본 모드는 내장 키 사용이다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../scripts/build.mjs';
import { defaultApiMode } from '../src/api/key.js';

test('가짜 키를 주입한 빌드: 키가 포함되고 기본 모드는 builtin', async () => {
  const fakeBldreg = 'FAKE-BLDREG-KEY-ONLY-FOR-TEST';
  const fakeVworld = 'FAKE-VWORLD-KEY-ONLY-FOR-TEST';
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'registry-build-'));
  try {
    const { html } = await buildApp({
      env: { BLDREG_KEY: fakeBldreg, LANDPRICE_KEY: fakeVworld },
      outFile: path.join(dir, '권리분석.html'),
      bundleOutFile: path.join(dir, 'bundle.js'),
      quiet: true,
    });
    assert.ok(html.includes(fakeBldreg), '건축물대장 가짜 키가 번들에 주입되어야 한다.');
    assert.ok(html.includes(fakeVworld), 'vworld 가짜 키가 번들에 주입되어야 한다.');
    assert.equal(defaultApiMode(true), 'builtin');
    assert.equal(defaultApiMode(false), 'off');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
