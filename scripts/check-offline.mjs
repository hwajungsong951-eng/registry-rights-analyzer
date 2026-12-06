// P0 오프라인 점검: 빌드 산출물에 남은 URL·외부 참조와 소스의 네트워크 API를 검사한다.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distHtml = path.join(root, 'dist', '권리분석.html');
const srcDir = path.join(root, 'src');
const NETWORK_MODULES = [
  path.join('src', 'api', 'bldreg.js'),
  path.join('src', 'api', 'landprice.js'),
  path.join('src', 'api', 'landuse.js'),
].map((p) => p.split(path.sep).join('/'));

/**
 * 허용 URL 목록. "요청을 보내는 URL"이 아니라 "문자열로 존재할 수 있는 URL"만 허용한다.
 * 새 항목을 넣을 때는 왜 네트워크 요청이 아닌지 주석으로 남긴다.
 */
const ALLOWED_URLS = [
  // [API] 건축물대장 API 기본 URL (P8, 기본 비활성). CSP connect-src 는 이 호스트만 허용한다.
  { re: /^https:\/\/apis\.data\.go\.kr(?:\/|$)/, reason: '건축물대장 API 기본 URL' },
  // [API] vworld 개별공시지가·용도지역 JSONP (선택, 기본 비활성). 스크립트 로딩 호스트.
  { re: /^https:\/\/api\.vworld\.kr(?:[/;]|$)/, reason: 'vworld 공시지가/용도지역 JSONP' },

  // [XML] OOXML·XFA·XML 네임스페이스 식별자 (파일 형식 내부 문자열, 요청 아님)
  { re: /^https?:\/\/schemas\.openxmlformats\.org\//, reason: 'OOXML 네임스페이스' },
  { re: /^http:\/\/schemas\.microsoft\.com\//, reason: 'OOXML 네임스페이스' },
  { re: /^http:\/\/purl\.org\//, reason: 'Dublin Core 네임스페이스' },
  { re: /^https?:\/\/www\.w3\.org\//, reason: 'W3C 네임스페이스' },
  { re: /^http:\/\/ns\.adobe\.com\//, reason: 'Adobe XFA 네임스페이스' },
  { re: /^http:\/\/www\.xfa\.org\//, reason: 'XFA 네임스페이스' },

  // [LICENSE] 라이브러리 라이선스·문서 주석 속 URL (요청 아님)
  { re: /^https:\/\/github\.com\//, reason: '라이브러리 라이선스/문서' },
  { re: /^https:\/\/raw\.github\.com\//, reason: '라이브러리 라이선스/문서' },
  { re: /^https:\/\/feross\.org/, reason: 'buffer 라이선스' },
  { re: /^http:\/\/stuartk\.com\//, reason: 'jszip 문서' },
  { re: /^https:\/\/stuk\.github\.io\//, reason: 'jszip 문서' },
  { re: /^http:\/\/www\.apache\.org\/licenses\//, reason: 'pdf.js 라이선스' },

  // [PARSE] pdf.js가 상대 URL을 절대 URL로 해석할 때 쓰는 기준 주소 (요청 아님)
  { re: /^https:\/\/foo\.bar$/, reason: 'pdf.js URL 해석 기준' },
  { re: /^http:\/\/example\.com$/, reason: 'pdf.js URL 해석 기준' },
  { re: /^http:\/\/\$\{/, reason: 'pdf.js URL 해석 기준(템플릿)' },

  // [TEST] pdf.js에 번들된 core-js 의 URL 파서 자체 시험 문자열 (요청 아님)
  { re: /^https:\/\/a(?:[/@#$]|$)/, reason: 'core-js URL 파서 자체 시험' },
  { re: /^https:\/\/x$/, reason: 'core-js URL 파서 자체 시험' },
];

const FORBIDDEN_SOURCE_PATTERNS = [
  // 전역 fetch 호출. `async fetch(...)` 메서드 정의와 `obj.fetch(...)` 인터페이스 호출은 제외한다.
  { re: /(?<!async\s)(?<![\w$.])fetch\s*\(/, label: 'fetch(' },
  { re: /\bXMLHttpRequest\b/, label: 'XMLHttpRequest' },
  { re: /\bWebSocket\b/, label: 'WebSocket' },
  { re: /\bsendBeacon\b/, label: 'sendBeacon' },
  { re: /(?<![\w$.])import\s*\(/, label: 'import(' },
];

/** 주석을 지운다(문자열 안의 //, /* 는 고려하지 않는 단순 검사용). */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ''))
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

async function walk(dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

function normalize(p) {
  return path.relative(root, p).split(path.sep).join('/');
}

async function checkUrls(html) {
  const found = html.match(/https?:\/\/[^\s"'<>()`\\]+/g) || [];
  const denied = [];
  let allowedCount = 0;
  for (const url of new Set(found)) {
    if (ALLOWED_URLS.some((entry) => entry.re.test(url))) allowedCount += 1;
    else denied.push(url);
  }
  return { total: new Set(found).size, allowedCount, denied };
}

function checkExternalRefs(html) {
  // 마크업만 검사한다. 번들 JS 문자열 안의 `src="javascript:"` 같은 조각은 외부 참조가 아니다.
  const markup = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const problems = [];
  const attrRe = /\b(src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let match;
  while ((match = attrRe.exec(markup)) !== null) {
    const [, attr, dq, sq] = match;
    const value = (dq ?? sq ?? '').trim();
    if (!value) continue;
    if (value.startsWith('data:') || value.startsWith('#')) continue;
    const tagStart = markup.lastIndexOf('<', match.index);
    const tagEnd = markup.indexOf('>', match.index);
    const tag = markup.slice(tagStart, tagEnd + 1);
    problems.push(`${attr}="${value}" (${tag.slice(0, 80)}…)`);
  }
  return problems;
}

function checkCsp(html) {
  const expected =
    "default-src 'none'; script-src 'unsafe-inline' blob: https://api.vworld.kr; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; connect-src https://apis.data.go.kr https://api.vworld.kr";
  const match = html.match(/Content-Security-Policy"\s+content="([^"]+)"/i);
  if (!match) return 'CSP 메타 태그를 찾지 못했습니다.';
  const actual = match[1].trim().replace(/\s+/g, ' ');
  return actual === expected ? null : `CSP가 기대값과 다릅니다: ${actual}`;
}

async function checkSources() {
  const problems = [];
  const files = (await walk(srcDir)).filter((f) => f.endsWith('.js'));
  for (const file of files) {
    const rel = normalize(file);
    if (NETWORK_MODULES.includes(rel)) continue;
    const text = await fs.readFile(file, 'utf8');
    const lines = stripComments(text).split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const { re, label } of FORBIDDEN_SOURCE_PATTERNS) {
        if (re.test(line)) {
          problems.push(
            `${rel}:${index + 1} — ${label} (네트워크 호출은 ${NETWORK_MODULES.join(', ')} 에만 허용)`,
          );
        }
      }
    });
  }
  return problems;
}

async function main() {
  let html;
  try {
    html = await fs.readFile(distHtml, 'utf8');
  } catch {
    console.error(`빌드 산출물이 없습니다: ${normalize(distHtml)} — 먼저 npm run build`);
    process.exit(1);
  }

  const failures = [];

  const { total, allowedCount, denied } = await checkUrls(html);
  if (denied.length) {
    failures.push(`허용 목록에 없는 URL ${denied.length}개:`);
    for (const url of denied.slice(0, 20)) failures.push(`  - ${url}`);
  }

  const externalRefs = checkExternalRefs(html);
  if (externalRefs.length) {
    failures.push(`외부 src/href 참조 ${externalRefs.length}개:`);
    for (const ref of externalRefs.slice(0, 20)) failures.push(`  - ${ref}`);
  }

  const cspProblem = checkCsp(html);
  if (cspProblem) failures.push(cspProblem);

  const sourceProblems = await checkSources();
  if (sourceProblems.length) {
    failures.push(`src/ 네트워크 API 사용 ${sourceProblems.length}건:`);
    failures.push(...sourceProblems.map((p) => `  - ${p}`));
  }

  if (failures.length) {
    console.error('오프라인 점검 실패');
    for (const line of failures) console.error(line);
    process.exit(1);
  }

  console.log('오프라인 점검 통과');
  console.log(`  URL 문자열 ${total}개 중 허용 ${allowedCount}개, 외부 참조 0개, CSP 정상`);
  console.log(`  src/ 네트워크 API: ${NETWORK_MODULES.join(', ')} 외 사용 없음`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
