// 테스트용 최소 PDF. 실제 등기부 PDF가 쓰는 moveText(Td) 경로를 재현한다.
// 좌표는 PDF 사용자 공간(원점 왼쪽 아래, y 위쪽)이다.

function escapeText(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * @param {Array<{text:string,x:number,y:number,size?:number}>} lines
 * @returns {Uint8Array}
 */
export function makeMoveTextPdf(lines) {
  const first = lines[0];
  const size = first.size || 12;
  const body = ['BT', `/F1 ${size} Tf`, `${first.x} ${first.y} Td`, `(${escapeText(first.text)}) Tj`];
  let previousY = first.y;
  for (const line of lines.slice(1)) {
    body.push(`0 ${line.y - previousY} Td`, `(${escapeText(line.text)}) Tj`);
    previousY = line.y;
  }
  body.push('ET');
  const stream = body.join('\n');
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595.276 841.89]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>',
    `<</Length ${Buffer.byteLength(stream, 'latin1')}>>\nstream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefStart = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}
