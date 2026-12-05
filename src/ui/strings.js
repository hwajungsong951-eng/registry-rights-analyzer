// UI 문구는 이 파일에만 둔다 (AGENTS.md §1-7).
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
  errorPrefix: '오류: ',
};
