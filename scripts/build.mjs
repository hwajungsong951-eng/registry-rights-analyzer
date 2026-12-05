// 단일 HTML 빌드: 모든 JS/자산을 인라인한다 (P0)
import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcHtml = path.join(root, 'src', 'index.html');
const outFile = path.join(root, 'dist', '권리분석.html');

/** pdf.worker.min.mjs 를 문자열로 번들에 넣기 위한 로더 */
const pdfWorkerTextPlugin = {
  name: 'pdf-worker-text',
  setup(buildApi) {
    buildApi.onLoad({ filter: /[\\/]pdf\.worker\.min\.mjs$/ }, async (args) => ({
      contents: await fs.readFile(args.path, 'utf8'),
      loader: 'text',
    }));
  },
};

async function main() {
  const result = await build({
    entryPoints: [path.join(root, 'src', 'main.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome100', 'firefox102', 'safari16'],
    outfile: path.join(root, 'dist', 'bundle.js'),
    write: false,
    minify: true,
    legalComments: 'inline',
    loader: {
      '.xlsx': 'base64',
    },
    plugins: [pdfWorkerTextPlugin],
    logLevel: 'warning',
  });

  const js = result.outputFiles[0].text;
  // 인라인 <script> 안에서 </script> 로 조기 종료되지 않게 한다.
  const safeJs = js.replace(/<\/script/gi, '<\\/script');
  // 브라우저와 같은 스크립트(모듈 아님)로 문법 검사한다.
  try {
    new Function(safeJs);
  } catch (error) {
    throw new Error(`번들 문법 검사 실패: ${error.message}`);
  }

  const template = await fs.readFile(srcHtml, 'utf8');
  const marker = '<!--APP_SCRIPT-->';
  if (!template.includes(marker)) {
    throw new Error(`HTML 템플릿에 ${marker} 표시가 없습니다.`);
  }
  // replace 의 대체 문자열에 $&, $` 같은 시퀀스가 해석되지 않도록 함수로 대체한다.
  const html = template.replace(marker, () => `<script>\n${safeJs}\n</script>`);

  await fs.rm(path.join(root, 'dist'), { recursive: true, force: true });
  await fs.mkdir(path.join(root, 'dist'), { recursive: true });
  await fs.writeFile(outFile, html, 'utf8');

  const jsBytes = Buffer.byteLength(js, 'utf8');
  const htmlBytes = Buffer.byteLength(html, 'utf8');
  console.log(`빌드 완료: ${path.relative(root, outFile)}`);
  console.log(`  JS 번들: ${(jsBytes / 1024 / 1024).toFixed(2)} MB`);
  console.log(`  HTML 전체: ${(htmlBytes / 1024 / 1024).toFixed(2)} MB`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
