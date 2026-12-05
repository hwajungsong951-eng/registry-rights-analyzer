# 의존성과 라이선스 (AGENTS.md §1-6)

| 패키지 | 버전 | 용도 | 라이선스 | 상용 사용 |
|---|---|---|---|---|
| pdfjs-dist | 6.5.438 | 등기부 PDF 텍스트·좌표·선분·이미지 해석 (P1~) | Apache-2.0 | 가능 |
| exceljs | 4.4.0 | 회사 양식 xlsx 읽기·쓰기 (P0, P6) | MIT | 가능 |
| fflate | 0.8.3 | 결과 ZIP 생성 (P7) | MIT | 가능 |
| esbuild | 0.28.2 | 단일 HTML 번들 (개발 전용) | MIT | 가능 |
| @napi-rs/canvas | 1.2.1 | node 테스트에서 PDF 래스터 렌더 (개발 전용, 제품 번들 제외) | MIT | 가능 |

- 브라우저 런타임에는 pdfjs-dist·exceljs·fflate만 포함된다. esbuild와 @napi-rs/canvas는 빌드/테스트 도구이며 산출물에 들어가지 않는다.
- P1부터 브라우저 번들은 pdf.js **legacy 빌드**(`pdfjs-dist/legacy/build/*`)를 쓴다. esbuild target은 chrome100이다.
- pdf.js 6 legacy는 문법은 낮추지만 API는 낮추지 않아 `Promise.withResolvers`, `Promise.try`, `URL.parse`, `Uint8Array.fromBase64/toBase64/fromHex/toHex/setFromHex`, `Array.prototype.toSpliced`, `Math.sumPrecise`를 직접 호출한다. `src/pdf/compat.js`가 이들을 폴리필하고, 빌드(`scripts/modern-apis.mjs`)가 "사용 중인 최신 API에 폴리필이 있는지"를 검사한다. 폴리필 블록은 메인 번들과 pdf.js worker 문자열 양쪽 앞에 삽입된다.
- P1에서 인라인한 오프라인 자산(모두 pdfjs-dist 배포물, 라이선스는 pdfjs-dist와 동일):
  - Adobe-Korea1/KS CMap 24개: 원본 157 KB → base64 209 KB
  - 표준 글꼴 14개(Liberation/Foxit): 원본 756 KB → base64 1008 KB
  - `src/pdf/cmap.js`의 `OfflineBinaryDataFactory`가 base64를 요청 시점에 Uint8Array로 디코딩한다. 네트워크 요청은 없다.
- `npm audit` 결과 exceljs의 전이 의존성에서 moderate 경고가 나온다. 런타임은 로컬 파일만 처리하고 네트워크를 쓰지 않으므로 P0에서는 그대로 두고, P6에서 실제 사용 범위를 확인한 뒤 교체·완화 여부를 판단한다.

## P6 판단: exceljs 전이 의존성 `npm audit` moderate 7건

- 확인일 2026-12-05, `npm audit --json` 결과 **moderate 7 · high 0 · critical 0**. 모두 직접 의존성 `exceljs@4.4.0`의 전이 의존성이다.
- 경로와 내용
  - `exceljs → archiver@5.3.2 → zip-stream@4.1.1 → archiver-utils@2.1.0 → glob@7.2.3`: `glob` GHSA-c6wh-w8c3-cv3g (절대 `ignore` 패턴이 `root`/`cwd`에 중괄호가 있으면 무시됨).
  - `exceljs → uuid@8.3.2`: GHSA-w5hq-g745-h8pq (v3/v5/v6에서 호출자가 `buf`를 넘길 때 경계 검사 누락). exceljs는 조건부서식 확장 ID 생성에 `uuid.v4()`만 쓴다.
- `npm audit fix`가 제시하는 경로는 `exceljs@3.4.0`으로의 **다운그레이드**(semver major)뿐이라 적용하지 않는다. 4.4.0보다 높은 패치 버전은 아직 없다.
- 이 제품의 영향도
  - 제품은 **단일 HTML · 오프라인**이며, 사용자가 고른 PDF와 회사 양식 xlsx만 브라우저 메모리에서 처리한다. 서버·계정·원격 저장이 없고, `src/api/bldreg.js`(P8, 기본 비활성) 외 네트워크 호출이 없다.
  - 브라우저 번들은 exceljs의 `browser` 진입점(`dist/exceljs.min.js`)을 쓴다. 빌드 산출물(`dist/권리분석.html`)에 `archiver`·`readFileSync` 문자열이 없음을 확인했고, 파일 시스템·glob 탐색 경로를 포함하지 않는다.
  - `glob` 경고는 사용자가 조작한 glob 패턴/루트를 처리할 때의 문제인데, 이 제품은 glob을 호출하지 않는다. `uuid` 경고는 v3/v5/v6 + `buf` 인자 경로인데, exceljs는 v4만 호출한다.
  - 따라서 현재 사용 범위에서는 **실질적 악용 경로가 없다**고 판단한다. 다만 전이 의존성 자체는 남아 있으므로, exceljs가 전이 의존성을 올린 버전을 내면 교체하고, P7에서 ZIP 생성에 `fflate`를 계속 써 exceljs의 archiver 경로를 제품 번들에 포함하지 않는다.

