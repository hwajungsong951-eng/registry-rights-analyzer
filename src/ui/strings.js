// UI 문구는 이 파일에만 둔다 (AGENTS.md §1-7).
import { TEMPLATE_STRUCTURE_MESSAGE } from '../excel/mapping.js';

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
  bldregBasis: '사용승인일 기준',
  bldregError: '건축물대장 조회 실패(네트워크/키) — D열은 공란으로 두고 계속합니다.',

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
  reportTemplateWarning: '양식 경고',
  reportFailedTitle: '처리 실패',
  reportStaleTitle: '열람일 3개월 초과',
  reportNoRows: '표시할 항목이 없습니다.',
  reportViewBadge: '열람용 기준',
  reportIncomplete: '미완성',
  reportMasking: '이름 마스킹',
  reportDownloadZip: 'ZIP 다운로드',
  reportDownloadDiag: '비식별 진단 JSON',
  reportManualTitle: '수동 보정 (PDF를 다른 시트로 이동)',
  reportManualHint: '시트를 바꾼 뒤 다시 분석하면 그룹이 다시 계산됩니다.',
  reportReanalyze: '다시 분석',
  reportNoZip: '산출할 시트가 없습니다.',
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
};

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
