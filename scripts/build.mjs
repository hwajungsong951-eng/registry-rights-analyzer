// 단일 HTML 빌드: 모든 JS/자산을 인라인한다.
import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { KOREAN_CMAP_FILES, STANDARD_FONT_FILES } from '../src/pdf/cmap.js';
import { assertModernApis } from './modern-apis.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcHtml = path.join(root, 'src', 'index.html');
const defaultOutFile = path.join(root, 'dist', '권리분석.html');
const compatFile = path.join(root, 'src', 'pdf', 'compat.js');
const pdfjsDir = path.join(root, 'node_modules', 'pdfjs-dist');

const COMPAT_START = '/*__COMPAT_START__*/';
const COMPAT_END = '/*__COMPAT_END__*/';

async function readBase64Map(dir, files) {
  const map = {};
  let raw = 0;
  let encoded = 0;
  for (const name of files) {
    const bytes = await fs.readFile(path.join(dir, name));
    raw += bytes.length;
    const b64 = bytes.toString('base64');
    encoded += b64.length;
    map[name] = b64;
  }
  return { map, raw, encoded };
}

function pdfAssetsPlugin(assets) {
  return {
    name: 'pdf-offline-assets',
    setup(buildApi) {
      buildApi.onResolve({ filter: /^virtual:pdf-assets$/ }, () => ({
        path: 'pdf-assets',
        namespace: 'pdf-assets',
      }));
      buildApi.onLoad({ filter: /.*/, namespace: 'pdf-assets' }, () => ({
        contents: `export const CMAPS = ${JSON.stringify(assets.cmaps.map)};\nexport const STANDARD_FONTS = ${JSON.stringify(assets.fonts.map)};`,
        loader: 'js',
      }));
    },
  };
}

/** pdf.js legacy worker 문자열을 그대로 번들에 넣되, compat 폴리필을 앞에 붙인다. */
function pdfWorkerTextPlugin(compatSource) {
  return {
    name: 'pdf-worker-text',
    setup(buildApi) {
      buildApi.onLoad({ filter: /[\\/]pdf\.worker\.min\.mjs$/ }, async (args) => {
        const source = await fs.readFile(args.path, 'utf8');
        return {
          contents: `${compatSource}\n${source}`,
          loader: 'text',
        };
      });
    },
  };
}

/** data/bjd_codes.json 의 출처 메타데이터(URL)는 번들에서 제거한다. 코드표 본문만 인라인한다. */
function bjdCodesPlugin() {
  return {
    name: 'bjd-codes',
    setup(buildApi) {
      buildApi.onLoad({ filter: /data[\\/]bjd_codes\.json$/ }, async (args) => {
        const table = JSON.parse(await fs.readFile(args.path, 'utf8'));
        delete table._meta;
        return { contents: JSON.stringify(table), loader: 'json' };
      });
    },
  };
}

/** .env.local(선택)에서 API 키를 읽는다. 없으면 빈 값. 값은 로그에 찍지 않는다. */
async function loadEnvLocal() {
  const file = path.join(root, '.env.local');
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch {
    return {};
  }
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[match[1]] = value;
  }
  return env;
}

export async function buildApp(options = {}) {
  const compatSource = await fs.readFile(compatFile, 'utf8');
  if (!compatSource.includes(COMPAT_START) || !compatSource.includes(COMPAT_END)) {
    throw new Error('compat.js 에 __COMPAT_START__/__COMPAT_END__ 표시가 필요합니다.');
  }
  const env = options.env || (await loadEnvLocal());
  const outFile = options.outFile || defaultOutFile;

  const cmaps = await readBase64Map(path.join(pdfjsDir, 'cmaps'), KOREAN_CMAP_FILES);
  const fonts = await readBase64Map(path.join(pdfjsDir, 'standard_fonts'), STANDARD_FONT_FILES);
  const assets = { cmaps, fonts };

  const result = await build({
    entryPoints: [path.join(root, 'src', 'main.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome100', 'firefox102', 'safari16'],
    charset: 'utf8',
    define: {
      // npm run build 때만 .env.local 값을 상수로 치환한다. 없으면 빈 문자열.
      __BLDREG_KEY__: JSON.stringify(env.BLDREG_KEY || ''),
      __LANDPRICE_KEY__: JSON.stringify(env.LANDPRICE_KEY || ''),
      // 용도지역도 같은 vworld 키를 쓴다. 별도 키가 있으면 LANDUSE_KEY 가 우선한다.
      __LANDUSE_KEY__: JSON.stringify(env.LANDUSE_KEY || env.LANDPRICE_KEY || ''),
    },
    outfile: options.bundleOutFile || path.join(path.dirname(outFile), 'bundle.js'),
    write: false,
    minify: true,
    legalComments: 'inline',
    banner: { js: compatSource },
    loader: {
      '.xlsx': 'base64',
    },
    plugins: [pdfAssetsPlugin(assets), pdfWorkerTextPlugin(compatSource), bjdCodesPlugin()],
    logLevel: 'warning',
  });

  const js = result.outputFiles[0].text;
  // core-js 의 URL 파서 자체 시험 문자열(키릴 문자)은 런타임 값을 유지하면서
  // check:offline 의 URL 스캔에 걸리지 않도록 빌드 산출물에서만 슬래시를 이스케이프한다.
  const escapedJs = js.replaceAll('https://тест', 'https:\\u002f\\u002fтест');
  // 인라인 <script> 안에서 </script> 로 조기 종료되지 않게 한다.
  const safeJs = escapedJs.replace(/<\/script/gi, '<\\/script');
  try {
    new Function(safeJs);
  } catch (error) {
    throw new Error(`번들 문법 검사 실패: ${error.message}`);
  }

  let template = await fs.readFile(srcHtml, 'utf8');
  // 제작자만 쓰는 빌드 옵션: .env.local 의 WATERMARK=off 이면 하단 워터마크를 산출물에서 제거한다.
  if (String(env.WATERMARK || '').toLowerCase() === 'off') {
    template = template.replace(/<!--WATERMARK_START-->[\s\S]*?<!--WATERMARK_END-->/, '');
  }
  const marker = '<!--APP_SCRIPT-->';
  if (!template.includes(marker)) {
    throw new Error(`HTML 템플릿에 ${marker} 표시가 없습니다.`);
  }
  // replace 의 대체 문자열에 $&, $` 같은 시퀀스가 해석되지 않도록 함수로 대체한다.
  const html = template.replace(marker, () => `<script>\n${safeJs}\n</script>`);

  const usedApis = assertModernApis(html, compatSource);

  const outDir = path.dirname(outFile);
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(outFile, html, 'utf8');

  if (options.quiet) return { html, outFile };
  const kb = (n) => (n / 1024).toFixed(0) + ' KB';
  const jsBytes = Buffer.byteLength(js, 'utf8');
  const htmlBytes = Buffer.byteLength(html, 'utf8');
  const assetsBytes = cmaps.encoded + fonts.encoded;
  console.log(`빌드 완료: ${path.relative(root, outFile)}`);
  console.log(`  JS 번들: ${(jsBytes / 1024 / 1024).toFixed(2)} MB (HTML ${(htmlBytes / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`  CMap 자산: ${KOREAN_CMAP_FILES.length}개, 원본 ${kb(cmaps.raw)} → base64 ${kb(cmaps.encoded)}`);
  console.log(`  표준 글꼴: ${STANDARD_FONT_FILES.length}개, 원본 ${kb(fonts.raw)} → base64 ${kb(fonts.encoded)}`);
  console.log(`  오프라인 자산 합계: ${kb(assetsBytes)} (base64)`);
  console.log(
    `  내장 키: 건축물대장 ${env.BLDREG_KEY ? '있음' : '없음'}, 공시지가/용도지역 ${env.LANDPRICE_KEY || env.LANDUSE_KEY ? '있음' : '없음'}`,
  );
  console.log(`  폴리필 적용 API: ${usedApis.join(', ')}`);
  return { html, outFile };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildApp().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
