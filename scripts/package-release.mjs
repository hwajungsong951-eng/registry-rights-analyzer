// 팀 배포용 ZIP/단독 HTML을 만든다. dist 빌드 후 실행한다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version;
const dist = path.join(root, 'dist', '권리분석.html');
if (!fs.existsSync(dist)) {
  console.error('빌드 산출물이 없습니다: dist/권리분석.html — 먼저 npm run build');
  process.exit(1);
}

const outDir = path.join(root, 'out');
const stage = path.join(outDir, `권리분석_설치_v${version}`);
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
fs.copyFileSync(dist, path.join(stage, '권리분석.html'));

const extra = ['install.ps1', 'uninstall.ps1', '설치.cmd', '삭제.cmd', '사용안내.txt', 'README.txt'];
for (const name of extra) {
  fs.copyFileSync(path.join(root, 'installer', name), path.join(stage, name));
}

const entries = {};
for (const name of fs.readdirSync(stage)) {
  entries[name] = new Uint8Array(fs.readFileSync(path.join(stage, name)));
}
const zipPath = path.join(outDir, `권리분석_설치_v${version}.zip`);
fs.writeFileSync(zipPath, zipSync(entries, { level: 9 }));

const htmlPath = path.join(outDir, `권리분석_v${version}.html`);
fs.copyFileSync(dist, htmlPath);

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;
console.log(`설치 ZIP: ${path.relative(root, zipPath)} (${mb(fs.statSync(zipPath).size)})`);
console.log(`단독 HTML: ${path.relative(root, htmlPath)} (${mb(fs.statSync(htmlPath).size)})`);
console.log(`구성: ${Object.keys(entries).join(', ')}`);
