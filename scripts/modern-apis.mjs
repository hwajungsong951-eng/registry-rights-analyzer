// Chrome 100에 없는 API 목록과 빌드 검사. 빌드/테스트가 함께 쓴다.
export const MODERN_APIS = [
  { name: 'Promise.withResolvers', usage: /Promise\.withResolvers/, polyfill: /['"]withResolvers['"]/ },
  { name: 'Promise.try', usage: /Promise\.try\b/, polyfill: /['"]try['"]/ },
  { name: 'URL.parse', usage: /URL\.parse\b/, polyfill: /['"]parse['"]/ },
  { name: 'URL.canParse', usage: /URL\.canParse\b/, polyfill: /['"]canParse['"]/ },
  { name: 'Uint8Array.fromBase64', usage: /Uint8Array\.fromBase64\b/, polyfill: /['"]fromBase64['"]/ },
  { name: 'Uint8Array.prototype.toBase64', usage: /\.toBase64\(/, polyfill: /['"]toBase64['"]/ },
  { name: 'Uint8Array.fromHex', usage: /Uint8Array\.fromHex\b/, polyfill: /['"]fromHex['"]/ },
  { name: 'Uint8Array.prototype.toHex', usage: /\.toHex\(/, polyfill: /['"]toHex['"]/ },
  { name: 'Uint8Array.prototype.setFromHex', usage: /\.setFromHex\(/, polyfill: /['"]setFromHex['"]/ },
  { name: 'Array.prototype.toSpliced', usage: /\.toSpliced\(/, polyfill: /['"]toSpliced['"]/ },
  { name: 'Array.prototype.toSorted', usage: /\.toSorted\(/, polyfill: /['"]toSorted['"]/ },
  { name: 'Array.prototype.toReversed', usage: /\.toReversed\(/, polyfill: /['"]toReversed['"]/ },
  { name: 'Object.groupBy', usage: /Object\.groupBy\b/, polyfill: /groupBy/ },
  { name: 'Map.groupBy', usage: /Map\.groupBy\b/, polyfill: /groupBy/ },
  { name: 'Array.fromAsync', usage: /Array\.fromAsync\b/, polyfill: /fromAsync/ },
  { name: 'RegExp.escape', usage: /RegExp\.escape\b/, polyfill: /RegExp\.escape/ },
  { name: 'String.prototype.isWellFormed', usage: /\.isWellFormed\(/, polyfill: /isWellFormed/ },
  { name: 'String.prototype.toWellFormed', usage: /\.toWellFormed\(/, polyfill: /toWellFormed/ },
  { name: 'Math.sumPrecise', usage: /Math\.sumPrecise\b/, polyfill: /['"]sumPrecise['"]/ },
];

/**
 * 번들에 최신 API 사용이 있으면 compat.js 에 대응 폴리필이 있는지 확인한다.
 * @param {string} html 빌드 산출물
 * @param {string} compatSource compat.js 원문
 * @returns {string[]} 사용 중이며 폴리필로 덮인 API 이름
 */
export function assertModernApis(html, compatSource) {
  const problems = [];
  const compatCount = (html.match(/\/\*__COMPAT_START__\*\//g) || []).length;
  if (compatCount < 2) {
    problems.push(`compat 폴리필 블록이 ${compatCount}개뿐입니다(메인+worker 각 1개 필요).`);
  }
  const used = [];
  for (const api of MODERN_APIS) {
    if (!api.usage.test(html)) continue;
    used.push(api.name);
    if (!api.polyfill.test(compatSource)) {
      problems.push(`${api.name} 사용은 있으나 compat.js 에 폴리필이 없습니다.`);
    }
  }
  if (problems.length) {
    throw new Error(`최신 API 호환 검사 실패:\n- ${problems.join('\n- ')}`);
  }
  return used;
}
