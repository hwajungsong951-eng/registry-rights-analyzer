// Chrome 100에서 없는 API를 지운 뒤 compat.js 폴리필로 pdf.js가 동작하는지 확인하는 자식 프로세스.
import fs from 'node:fs';
import path from 'node:path';

function del(obj, key) {
  try {
    delete obj[key];
  } catch {
    /* non-configurable */
  }
}

del(Promise, 'withResolvers');
del(Promise, 'try');
del(URL, 'parse');
del(URL, 'canParse');
del(Uint8Array, 'fromBase64');
del(Uint8Array.prototype, 'toBase64');
del(Uint8Array, 'fromHex');
del(Uint8Array.prototype, 'toHex');
del(Uint8Array.prototype, 'setFromHex');
del(Set.prototype, 'intersection');
del(Set.prototype, 'union');
del(Set.prototype, 'difference');
del(Object, 'groupBy');
del(Map, 'groupBy');
del(Array, 'fromAsync');
del(Math, 'sumPrecise');

await import('../../src/pdf/compat.js');

const checks = {
  withResolvers: typeof Promise.withResolvers,
  promiseTry: typeof Promise.try,
  urlParse: typeof URL.parse,
  fromBase64: typeof Uint8Array.fromBase64,
  toBase64: typeof Uint8Array.prototype.toBase64,
  fromHex: typeof Uint8Array.fromHex,
  toHex: typeof Uint8Array.prototype.toHex,
  setFromHex: typeof Uint8Array.prototype.setFromHex,
  sumPrecise: typeof Math.sumPrecise,
};
for (const [name, type] of Object.entries(checks)) {
  if (type !== 'function') {
    console.error(`폴리필 누락: ${name} (${type})`);
    process.exit(1);
  }
}

const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
const dir = path.resolve('fixtures/pdf');
const file = fs.readdirSync(dir).find((x) => x.startsWith('F01'));
const data = new Uint8Array(fs.readFileSync(path.join(dir, file)));
const task = getDocument({ data, isEvalSupported: false, verbosity: 0 });
const doc = await task.promise;
const page = await doc.getPage(1);
const text = await page.getTextContent();
const ops = await page.getOperatorList();
const joined = text.items.map((i) => i.str || '').join('');
if (!joined.includes('등기사항전부증명서') || !joined.includes('[토지]') || ops.fnArray.length === 0) {
  console.error('pdf.js 텍스트/연산자 읽기 실패');
  process.exit(1);
}
const numPages = doc.numPages;
await task.destroy();
console.log('COMPAT OK', numPages);
