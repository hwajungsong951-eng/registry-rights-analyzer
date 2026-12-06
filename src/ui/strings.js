// UI 문구는 이 파일에만 둔다 (AGENTS.md §1-7).
import { TEMPLATE_STRUCTURE_MESSAGE } from '../excel/mapping.js';
import { BLDREG_CATEGORY_LABELS } from '../api/bldreg.js';
import { LAND_USE_BASIS } from '../api/landuse.js';
import { MAX_PDF } from '../limits.js';

export const strings = {
  appTitle: '등기부 권리분석',
  pdfSectionTitle: '1. 등기부 PDF (읽기 확인)',
  pdfChoose: 'PDF 선택',
  pdfIdle: 'PDF를 선택하세요.',
  pdfLoading: 'PDF를 읽는 중…',
  pdfLoaded: (pages) => `PDF를 읽었습니다. (${pages}쪽) — 첫 쪽 텍스트`,
  pdfEmpty: '첫 쪽에서 텍스트를 찾지 못했습니다.',
  xlsxSectionTitle: '2. 엑셀 양식 (시트 확인)',
  xlsxChoose: '양식 선택 (선택하지 않으면 기본 양식 사용)',
  xlsxLoading: '양식을 읽는 중…',
  xlsxDefaultLoaded: '기본 양식',
  xlsxUserLoaded: '선택한 양식',
  xlsxSheets: (names) => `시트: ${names.join(', ')}`,
  xlsxNoSheets: '시트를 찾지 못했습니다.',
  xlsxUseDefault: '기본 양식 사용',
  errorPrefix: '오류: ',

  // P8 건축년도(선택)
  bldregSectionTitle: '건축년도 (선택, 기본 호출 안 함)',
  bldregEnable: '건축물대장 API로 D열 건축년도를 채운다',
  bldregKeyLabel: '인증키 (메모리에만 보관하고 저장하지 않습니다)',
  bldregHint: '기본은 호출하지 않습니다. 켜면 지번이 공공 API 서버로 전송됩니다.',
  bldregConfirm: '이 지번이 공공 API 서버로 전송됩니다. 계속할까요?',
  bldregKeyRequired: '건축물대장 API를 쓰려면 인증키를 입력하세요.',
  bldregSkipped: '건축년도 API를 호출하지 않고 계속합니다.',
  bldregBasis: '사용승인일(연·월) 기준',
  bldregError: '건축물대장 조회 실패(네트워크/키) — D열은 공란으로 두고 계속합니다.',
  bldregCategoryLabels: BLDREG_CATEGORY_LABELS,
  bldregCategoryLine: (label, count) => `건축물대장: ${label} ${count}건 — D열은 공란입니다.`,
  bldregQueriesTitle: '건축물대장 결과 없음·매칭 실패 — 실제 조회값',
  bldregQueryLine: (query) =>
    `sigunguCd=${query.sigunguCd} bjdongCd=${query.bjdongCd} platGbCd=${query.platGbCd} bun=${query.bun} ji=${query.ji} ` +
    `totalCount=${query.totalCount == null ? 0 : query.totalCount} received=${query.received == null ? 0 : query.received} / ${query.address}`,

  // 토지 공시지가(vworld, 선택)
  landPriceSectionTitle: '토지 공시지가 (선택, 기본 호출 안 함)',
  landPriceEnable: '토지 G열 공시지가를 채운다 (원/㎡, 최신 기준)',
  landPriceKeyLabel: 'vworld 인증키 (메모리에만 보관하고 저장하지 않습니다)',
  landPriceDomainLabel: 'vworld 등록 도메인',
  landPriceHint: '기본은 호출하지 않습니다. 켜면 토지 지번이 vworld 서버로 전송됩니다. 건물·집합건물은 제외합니다.',
  landPriceConfirm: '토지 지번이 vworld 서버로 전송됩니다. 계속할까요?',
  landPriceKeyRequired: '공시지가 API를 쓰려면 vworld 인증키를 입력하세요.',
  landPriceSkipped: '공시지가 API를 호출하지 않고 계속합니다.',
  landPriceBasis: (year) => `공시지가 ${year || '최신'} 기준`,
  landPriceError: '공시지가 조회 실패(vworld 키/네트워크) — G열은 공란으로 두고 계속합니다.',

  // P10 토지 용도지역(vworld, 공시지가와 같은 키)
  landUseSectionTitle: '토지 용도지역 (선택, 기본 켬)',
  landUseEnable: '용도지역 조회 (토지 행, 기본 켬)',
  landUseHint:
    'vworld 키가 켜져 있을 때만 조회합니다. 국토계획법상 용도지역만 표시하고 그 밖의 용도지구·구역은 제외합니다.',
  landUseBasis: '용도지역',
  landUseError: '용도지역 조회 실패 — 해당 칸은 `확인 필요`로 두고 계속합니다.',
  landUseDailyLimit: '용도지역 조회 일일 한도 초과 — 남은 토지는 `확인 필요`로 두었습니다.',
  landUseDomainError:
    '용도지역 조회 도메인/CORS 오류 — vworld에 등록한 도메인과 현재 접속 주소를 확인하세요.',
  landUseKeyError: '용도지역 조회 인증키 오류 — vworld 키를 확인하세요.',
  landUseBasisNote: LAND_USE_BASIS,

  // 인증키 모드(공통)
  apiModeOff: '사용 안 함',
  apiModeBuiltin: '내장 키 사용',
  apiModeManual: '직접 입력',
  apiBuiltinActive: '내장 키 사용 중 (키 값은 표시하지 않습니다)',
  apiBuiltinAvailable: '내장 키 사용 가능',
  apiBuiltinUnavailable: '내장 키 없음 — .env.local 에 키를 넣고 다시 빌드해야 선택할 수 있습니다.',
  apiKeyMemoryOnly: '직접 입력한 키는 메모리에만 두고 새로고침하면 사라집니다.',
  apiTestTitle: 'API 연결 시험',
  apiTestButton: 'API 연결 시험',
  apiTestRunning: '연결 시험 중…',
  apiTestConfirm: '테스트 주소 1건이 공공 API 서버로 전송됩니다. 계속할까요?',
  apiTestNote: '키 값과 응답 원문은 표시하지 않습니다.',
  apiTestOk: '성공',
  apiTestFail: '실패',
  apiTestOff: '사용 안 함',
  apiTestLine: (name, status, label) => `${name}: ${status}${label ? ` · ${label}` : ''}`,

  // P7 일괄 처리·리포트
  batchSectionTitle: '3. 일괄 처리 (PDF 여러 개 → 시트별 xlsx ZIP)',
  batchChoose: '등기부 PDF 선택 (여러 개)',
  batchStart: '분석 시작',
  batchCancel: '취소',
  batchProgress: (done, total) => `처리 중… ${done}/${total}`,
  batchDone: (sheets, failed) => `처리 완료: 시트 ${sheets}개, 실패 ${failed}개`,
  batchCancelled: '처리를 취소했습니다.',
  batchIdle: 'PDF를 선택하고 분석을 시작하세요.',
  reportTitle: '처리 결과 리포트',
  reportFilesTitle: 'PDF별',
  reportSheetsTitle: '시트별',
  reportParcelsTitle: '필지별 요약',
  reportTemplateWarning: '양식 경고',
  reportFailedTitle: '처리 실패',
  reportDuplicatesTitle: '중복 업로드',
  reportStaleTitle: '열람일 3개월 초과',
  reportNoRows: '표시할 항목이 없습니다.',
  reportViewBadge: '열람용 기준',
  reportIncomplete: '미완성',
  reportMasking: '이름 마스킹',
  reportDownloadZip: 'ZIP 다운로드',
  reportDownloadDiag: '비식별 진단 JSON',
  reportPrintFit: (sheets) =>
    `인쇄: 70%로 A4 가로 한 페이지에 들어가지 않아 너비 1페이지 맞춤으로 전환했습니다 (${sheets.join(', ')}).`,
  reportZipHint:
    '압축을 푼 xlsx가 Excel 보호 보기로 열리면 상단의 [편집 사용]을 누르세요. ZIP 속성에서 [차단 해제]를 체크한 뒤 풀면 매번 뜨지 않습니다.',
  reportManualTitle: '수동 보정 (PDF를 다른 시트로 이동)',
  reportManualHint: '시트를 바꾼 뒤 다시 분석하면 그룹이 다시 계산됩니다.',
  reportReanalyze: '다시 분석',
  reportNoZip: '산출할 시트가 없습니다.',
  reportNoSheets: '작성된 시트가 없습니다. 리포트를 확인하세요.',
  reportDownloadReport: '리포트만 내려받기',
  reportTemplateErrorTitle: '양식 오류 (E07)',
  templateStructureMismatch: TEMPLATE_STRUCTURE_MESSAGE,
  templateInputFormula: '양식의 입력 칸에 수식이 있어 시작할 수 없습니다.',
  tableNo: '번호',
  tableType: '구분',
  tableGrade: '등급',
  tableCodes: '코드',
  tableMessages: '메시지',
  tableOwner: '소유자',
  tablePdfCount: 'PDF 수',
  tableMortgageCount: '근저당 열',
  tableRowCount: '행 수',
  tableWarnings: '경고',
  tableFile: 'PDF',
  tableAddress: '소재지',
  tableCategory: '지목',
  tableLandPrice: '공시지가',
  tableLandUse: '용도지역',
};

/** P10: 첨부 가능한 PDF 수를 넘겼을 때의 고정 문구. */
export function pdfLimitExceeded(count) {
  return `PDF는 최대 ${MAX_PDF}개까지 첨부할 수 있습니다(현재 ${count}개)`;
}

/** TemplateError(E07)를 화면/리포트용 문구로 바꾼다. */
export function templateErrorMessage(error) {
  const problems = (error && error.problems) || [];
  const cells = [
    ...new Set(
      ((error && error.cells) || problems.map((problem) => problem.cell)).filter(Boolean),
    ),
  ];
  const structural =
    problems.length === 0 || problems.some((problem) => problem.kind === 'header' || problem.kind === 'sheet');
  if (structural) return strings.templateStructureMismatch;
  const base = strings.templateInputFormula;
  return cells.length ? `${base} (칸: ${cells.join(', ')})` : base;
}

/** 실패 사유는 자유 텍스트(예외 원문)를 쓰지 않고 코드별 고정 문구만 쓴다. */
export const failureReasons = {
  E01: '텍스트 레이어 없음(스캔·이미지 PDF)',
  E02: '지원하지 않는 증명서(일부사항증명서 등)',
  E03: '부동산 구분 판별 실패',
  E04: '필수 구역(표제부) 미검출',
  E05: '열 경계 결정 실패',
  E06: '말소 연결 실패',
  E07: '양식 매핑 오류',
  E08: '소유자 그룹핑 불가',
  E09: '양식 용량 초과',
  E99: '예상 밖 내부 오류',
};

/** P9: 코드별 고정 문구. 화면·리포트가 코드를 사람이 읽는 문구로 바꿀 때 쓴다. */
export const warningMessages = {
  W01: '순위번호–접수일 불일치',
  W02: '면적 합계 불일치',
  W03: '말소선 검출과 말소 등기 연결 불일치',
  W04: '현재 유효사항 발급본(이력 불완전)',
  W05: '고유번호/소재지 불일치',
  W06: '공동담보 중복 가능',
  W07: '공동담보 대상 미제출 부동산',
  W08: '같은 층 면적 줄 2개 이상',
  W09: '양식 칸에 대응 정보 없음',
  W10: '근저당 설정일 상이',
  W11: '같은 그룹 내 소유자 불일치',
  W12: '말소선 미검출(이미지·흑백 가능)',
  W13: '생성기가 Print-To-PDF',
  W14: '열람일이 실행일 기준 3개월 초과',
  W15: '소유자 판정 모호',
  W16: '근저당 최고액 변경 반영',
  W17: '일부이전 부기 존재',
  W18: '비평가 지목 포함',
  W19: '요약면 대조 차이',
  W20: '근저당 열 과다',
  W21: '공유 지분 물건/관련 시트',
  W22: '근저당 전부이전 반영',
  W23: '법정동 코드 매칭 실패',
  W24: '근저당 채무자 변경 부기 존재',
  W25: '회전 페이지 포함 — 판독 확인 필요',
  W26: '곡선 경로 포함 — 판독 확인 필요',
  W27: '중복 업로드',
};

export const codeMessages = { ...failureReasons, ...warningMessages };

export function messageForCode(code) {
  return codeMessages[code] || '';
}
