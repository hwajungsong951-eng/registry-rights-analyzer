// 단어 → 줄 그룹. P2 항목 텍스트는 줄(top 허용오차) 단위로 묶고 x0 순으로 이어 붙인다.
import { pyRound } from '../pdf/layout.js';

/**
 * @typedef {{top:number,bottom:number,x0:number,x1:number,text:string,words:object[]}} WordLine
 */

/**
 * pdfplumber extract_words 결과처럼 줄마다 단어를 공백으로 이어 붙인다.
 * 줄 키는 top/2.5 반올림(은행가 반올림)으로, 참조 구현과 같은 묶음을 만든다.
 * @param {object[]} words
 * @param {string} [separator]
 * @returns {WordLine[]}
 */
export function buildWordLines(words, separator = ' ') {
  const rows = new Map();
  for (const word of words || []) {
    const key = pyRound(word.top / 2.5);
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push(word);
  }
  return [...rows.keys()]
    .sort((a, b) => a - b)
    .map((key) => {
      const lineWords = rows.get(key).slice().sort((a, b) => a.x0 - b.x0 || a.top - b.top);
      return {
        top: Math.min(...lineWords.map((w) => w.top)),
        bottom: Math.max(...lineWords.map((w) => w.bottom)),
        x0: lineWords[0].x0,
        x1: lineWords[lineWords.length - 1].x1,
        text: lineWords
          .map((w) => w.text)
          .join(separator)
          .replace(/^\s+|\s+$/g, ''),
        words: lineWords,
      };
    });
}
