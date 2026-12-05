// pdf.js worker 소스(문자열). 빌드에서 esbuild text 로더로 인라인된다.
// 이 파일은 브라우저 엔트리(app.js)에서만 import 한다(node 테스트에서는 pdf.js worker 비활성).
import workerSource from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs';

export { workerSource as pdfWorkerSource };
