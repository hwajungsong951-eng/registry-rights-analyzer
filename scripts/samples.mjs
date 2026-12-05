// P7 추가 지시: 정답 5개 + 스트레스_01 산출 xlsx 를 out/samples 에 저장한다.
// 사람이 실제 엑셀로 열어 수식 재계산·인쇄 미리보기를 확인하는 용도다.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeWorkbook } from '../src/excel/writer.js';
import { audit } from '../src/excel/audit.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const SAMPLE_NAMES = ['정답_01', '정답_02', '정답_03', '정답_04', '정답_05', '스트레스_01'];

/**
 * 골든 그룹 6개를 xlsx 로 만든다.
 * @param {string} [outDir] 기본 out/samples
 * @returns {Promise<string[]>} 만든 파일 경로(정답_01..05, 스트레스_01 순서)
 */
export async function buildSamples(outDir = path.join(root, 'out', 'samples')) {
  const template = await fs.readFile(path.join(root, 'template_blank.xlsx'));
  const mapping = JSON.parse(await fs.readFile(path.join(root, 'cell_mapping.json'), 'utf8'));
  const expected = JSON.parse(
    await fs.readFile(path.join(root, 'fixtures', 'groups', 'expected_groups.json'), 'utf8'),
  );
  const stress = JSON.parse(
    await fs.readFile(path.join(root, 'fixtures', 'groups', 'stress_groups.json'), 'utf8'),
  );
  const groups = [...expected, ...stress];
  if (groups.length !== SAMPLE_NAMES.length) {
    throw new Error(`샘플 그룹 수가 다릅니다: ${groups.length} != ${SAMPLE_NAMES.length}`);
  }

  await fs.mkdir(outDir, { recursive: true });
  const files = [];
  for (let index = 0; index < groups.length; index += 1) {
    const name = SAMPLE_NAMES[index];
    const buffer = await writeWorkbook(template, groups[index], mapping);
    const report = await audit(buffer, template, mapping, groups[index]);
    if (!report.ok) {
      console.warn(
        `[경고] ${name} 감사 실패: 오류셀 ${report.errorCells.length}, 캐시 ${report.cachedFormulaCells.length}, 수식 ${report.formulaCount}/${report.expectedFormulaCount}`,
      );
    }
    const file = path.join(outDir, `${name}.xlsx`);
    await fs.writeFile(file, buffer);
    files.push(file);
  }
  return files;
}

const isMain =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const files = await buildSamples();
  console.log(`샘플 xlsx ${files.length}개를 만들었습니다.`);
  for (const file of files) console.log(`  ${path.relative(root, file)}`);
}
