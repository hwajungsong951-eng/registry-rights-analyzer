// ExcelJS 어댑터 (P0: 시트 이름 확인용 최소 구현)
import ExcelJS from 'exceljs';

export async function readWorkbook(data) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  return wb;
}

export function getSheetNames(workbook) {
  return workbook.worksheets.map((ws) => ws.name);
}
