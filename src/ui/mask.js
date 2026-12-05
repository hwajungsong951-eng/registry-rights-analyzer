// 화면·리포트용 이름 마스킹. 기본은 첫 글자만 남기고 `*` 로 가린다(예: 가**).
export function maskName(name) {
  const text = String(name || '');
  if (!text) return '';
  return `${text[0]}${'*'.repeat(Math.max(1, text.length - 1))}`;
}

/** `가상일·가상사` 같은 시트 제목은 구성원별로 가린다. */
export function maskTitle(title) {
  return String(title || '')
    .split('·')
    .map(maskName)
    .join('·');
}

/** 알려진 이름 목록을 문구에서 찾아 마스킹한다(긴 이름부터). */
export function maskText(text, names) {
  let output = String(text == null ? '' : text);
  for (const name of [...(names || [])].sort((a, b) => b.length - a.length)) {
    if (!name) continue;
    output = output.split(name).join(maskName(name));
  }
  return output;
}
