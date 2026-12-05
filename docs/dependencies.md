# 의존성과 라이선스 (AGENTS.md §1-6)

| 패키지 | 버전 | 용도 | 라이선스 | 상용 사용 |
|---|---|---|---|---|
| pdfjs-dist | 6.5.438 | 등기부 PDF 텍스트·좌표·선분 해석 (P1~) | Apache-2.0 | 가능 |
| exceljs | 4.4.0 | 회사 양식 xlsx 읽기·쓰기 (P0, P6) | MIT | 가능 |
| fflate | 0.8.3 | 결과 ZIP 생성 (P7) | MIT | 가능 |
| esbuild | 0.28.2 | 단일 HTML 번들 (개발 전용) | MIT | 가능 |

- 브라우저 런타임에는 pdfjs-dist·exceljs·fflate만 포함된다. esbuild는 빌드 도구이며 산출물에 들어가지 않는다.
- `npm audit` 결과 exceljs의 전이 의존성에서 moderate 경고가 나온다. 런타임은 로컬 파일만 처리하고 네트워크를 쓰지 않으므로 P0에서는 그대로 두고, P6에서 실제 사용 범위를 확인한 뒤 교체·완화 여부를 판단한다.
