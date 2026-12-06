// P7: 여러 PDF + 양식 1개 → 파일별 격리 처리 → 시트별 xlsx → ZIP + 리포트 + 비식별 진단.
// 순수 계산(파싱·의미·그룹)과 어댑터(pdf.js·ExcelJS·ZIP)를 여기서 조립한다.
import ExcelJS from 'exceljs';
import { strToU8, zipSync } from 'fflate';
import defaultMapping from '../../cell_mapping.json' with { type: 'json' };
import { pdfToPageModel, pdfToRasterMasks } from '../pdf/adapter.js';
import { buildZones } from '../pdf/layout.js';
import { parseDoc } from '../parse/doc.js';
import { buildStrikeContext } from '../domain/strike.js';
import { analyzeDoc } from '../domain/semantic.js';
import { applyManualAssignments, groupFiles } from '../domain/grouping.js';
import { AUTH_ERROR_MESSAGE, BLDREG_CATEGORY_LABELS, resolveBuildingYears } from '../api/bldreg.js';
import { keyMode } from '../api/key.js';
import { LAND_PRICE_ERROR_MESSAGE, resolveLandPrices } from '../api/landprice.js';
import { LAND_USE_ERROR_MESSAGE, LAND_USE_NOTE, landUseKey, resolveLandUses } from '../api/landuse.js';
import { MAX_PDF } from '../limits.js';
import { validateTemplate } from '../excel/mapping.js';
import { TemplateError, writeWorkbook } from '../excel/writer.js';
import { buildDiagnostics } from '../ui/diag.js';
import { failureReasons, pdfLimitExceeded, templateErrorMessage } from '../ui/strings.js';
import { maskName, maskText, maskTitle } from '../ui/mask.js';

const ENTRY_ZERO = { title: 0, gap: 0, eul: 0, lists: 0, summary1: 0, summary2: 0 };
const STRIKE_ZERO = { total: 0, full: 0, partial: 0, none: 0 };
// 시트가 0개일 때는 ZIP 대신 이 텍스트 리포트 하나만 내려준다.
const REPORT_FILE_NAME = '처리결과_리포트.txt';

const pad3 = (value) => String(value).padStart(3, '0');
const compact = (text) => String(text == null ? '' : text).replace(/\s+/g, '');

function basename(name) {
  return String(name || '')
    .split(/[\\/]/)
    .pop();
}

const keyOf = (name) => basename(name).replace(/\.pdf$/i, '');

function fileName(entry, index) {
  const raw = entry && entry.name ? String(entry.name) : `PDF${index + 1}.pdf`;
  return basename(raw) || `PDF${index + 1}.pdf`;
}

async function toBytes(input) {
  if (input == null) return new Uint8Array();
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof input.arrayBuffer === 'function') return new Uint8Array(await input.arrayBuffer());
  if (input.data != null) return toBytes(input.data);
  if (input.buffer) return new Uint8Array(input.buffer, input.byteOffset || 0, input.byteLength || input.buffer.byteLength);
  return new Uint8Array(input);
}

async function fileBytes(entry) {
  if (entry && entry.data != null) return toBytes(entry.data);
  return toBytes(entry);
}

/** 파일 내용 SHA-256. crypto.subtle 이 없으면 null(이름 기준으로만 중복 판정). */
async function fileDigest(bytes) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const isPrintToPdf = (producer) => compact(producer).toLowerCase().includes('printtopdf');

const A4_WIDTH = 595.276;
const A4_HEIGHT = 841.89;
const ORIGINAL_INFO_FIELDS = ['Producer', 'Creator', 'Title', 'Author'];

/**
 * 인터넷등기소 원본 PDF 판별(P7 보완):
 * ① Info 사전의 Producer·Creator·Title·Author 가 모두 없음
 * ② PDF 버전 1.4
 * ③ 첫 쪽 크기 A4(595.276×841.89pt)
 */
export function isOriginalRegistryPdf(model) {
  if (!model || !Array.isArray(model.pages) || model.pages.length === 0) return false;
  const info = model.info || {};
  if (ORIGINAL_INFO_FIELDS.some((key) => String(info[key] || '').trim())) return false;
  if (String(model.producer || '').trim()) return false;
  if (String(model.pdfVersion || '') !== '1.4') return false;
  const width = Number(model.pages[0].w);
  const height = Number(model.pages[0].h);
  return (
    (Math.abs(width - A4_WIDTH) <= 1 && Math.abs(height - A4_HEIGHT) <= 1) ||
    (Math.abs(width - A4_HEIGHT) <= 1 && Math.abs(height - A4_WIDTH) <= 1)
  );
}

/** P1·P2에서 넘긴 회전·곡선 TODO를 처리하지 못한 PDF에 붙일 경고 코드. */
export function pageFeatureWarnings(model) {
  const pages = (model && model.pages) || [];
  const codes = [];
  if (pages.some((page) => Number(page.rotation || 0) % 360 !== 0)) codes.push('W25');
  if (pages.some((page) => Boolean(page.curves))) codes.push('W26');
  return codes;
}

export function isViewingCopy(model) {
  const text = compact(
    (model && model.pages ? model.pages : [])
      .flatMap((page) => page.words || [])
      .map((word) => word.text || '')
      .join(''),
  );
  return text.includes('열람용');
}

function sectionCounts(parsed) {
  const sections = (parsed && parsed.sections) || {};
  let title = 0;
  let lists = 0;
  for (const [key, rows] of Object.entries(sections)) {
    if (key.startsWith('표제부|')) title += (rows || []).length;
    if (key.startsWith('공동담보목록|')) lists += (rows || []).length;
  }
  return {
    title,
    gap: ((sections['갑구'] || []).length),
    eul: ((sections['을구'] || []).length),
    lists,
    summary1: ((sections['요약|1'] || []).length),
    summary2: ((sections['요약|2'] || []).length),
  };
}

function strikeCounts(doc) {
  const counts = { ...STRIKE_ZERO };
  for (const row of (doc && doc.strike_audit) || []) {
    const struck = Boolean(row[2]);
    const partial = Boolean(row[4]);
    counts.total += 1;
    if (partial) counts.partial += 1;
    else if (struck) counts.full += 1;
    else counts.none += 1;
  }
  return counts;
}

function summaryDiff(doc) {
  const errors = (doc && doc.errors) || [];
  const warnings = (doc && doc.warnings) || [];
  const kinds = [...new Set([...errors, ...(warnings.includes('W19') ? ['W19'] : [])])].sort();
  return { count: errors.length + (warnings.includes('W19') ? 1 : 0), kinds };
}

function appendRemark(remark, note) {
  const text = String(remark == null ? '' : remark);
  if (!note || text.includes(note)) return text;
  return [text, note].filter(Boolean).join('; ');
}

function emptySummary() {
  return { total: 0, OK: 0, OK_WITH_WARNINGS: 0, NEEDS_REVIEW: 0, FAILED: 0, sheets: 0, failed: 0 };
}

function summarize(files, sheets, failed) {
  const summary = emptySummary();
  summary.total = files.length;
  summary.failed = failed.length;
  summary.sheets = sheets.length;
  for (const file of files) {
    if (summary[file.grade] != null) summary[file.grade] += 1;
  }
  return summary;
}

async function validateWorkbook(templateBytes, mapping, source) {
  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(templateBytes);
    const worksheet = workbook.getWorksheet(mapping.template?.sheet || '양식');
    const validation = validateTemplate(worksheet, mapping);
    const cells = [...new Set(validation.problems.map((problem) => problem.cell).filter(Boolean))];
    return {
      source,
      ok: validation.ok,
      warnings: validation.warnings || [],
      error: validation.ok
        ? null
        : {
            code: 'E07',
            message: templateErrorMessage({ problems: validation.problems, cells }),
            cells,
            problems: validation.problems,
          },
    };
  } catch (error) {
    const problems = [{ code: 'E07', kind: 'sheet', message: '양식을 읽을 수 없습니다.' }];
    return {
      source,
      ok: false,
      warnings: [],
      error: {
        code: 'E07',
        message: templateErrorMessage({ problems, cells: [] }),
        cells: [],
        problems,
      },
    };
  }
}

function collectMaskNames(docs, sheets) {
  const names = new Set();
  for (const doc of docs) {
    for (const owner of (doc && doc.owner_auto) || []) {
      if (owner.current_name) names.add(owner.current_name);
      if (owner.name) names.add(owner.name);
    }
    for (const mortgage of (doc && doc.mortgages_valid) || []) {
      if (mortgage.creditor) names.add(mortgage.creditor);
      if (mortgage.debtor) names.add(mortgage.debtor);
      if (mortgage.debtor_current) names.add(mortgage.debtor_current);
      for (const history of mortgage.creditor_history || []) {
        if (typeof history === 'string') names.add(history);
        else if (history && history.creditor) names.add(history.creditor);
      }
    }
  }
  for (const sheet of sheets) {
    for (const part of String(sheet.title || '').split('·')) if (part) names.add(part);
  }
  return [...names].sort((a, b) => b.length - a.length);
}

function csvCell(value) {
  const text = String(value == null ? '' : value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function buildResultCsv(report, names) {
  const rows = [
    ['표', '번호', '이름', '구분', '등급', '코드', '메시지', 'PDF수', '근저당열', '행수', '경고'],
  ];
  for (const file of report.fileList) {
    rows.push([
      'PDF',
      pad3(file.no),
      '',
      file.type || '-',
      file.grade || '-',
      (file.codes || []).join('|'),
      maskText((file.messages || []).join(' / '), names),
      '',
      '',
      '',
      '',
    ]);
  }
  for (const failure of (report.bldreg && report.bldreg.failures) || []) {
    const queryText = (failure.queries || [])
      .map(
        (query) =>
          `sigunguCd=${query.sigunguCd} bjdongCd=${query.bjdongCd} ` +
          `platGbCd=${query.platGbCd} bun=${query.bun} ji=${query.ji} ` +
          `totalCount=${query.totalCount == null ? 0 : query.totalCount} ` +
          `received=${query.received == null ? 0 : query.received}`,
      )
      .join(' / ');
    rows.push([
      '건축물대장',
      '',
      failure.file || '',
      failure.label || failure.category || '-',
      '',
      failure.category || '-',
      [failure.reason, queryText, failure.address].filter(Boolean).join(' | '),
      '',
      '',
      '',
      '',
    ]);
  }
  for (const sheet of report.sheets) {
    rows.push([
      '시트',
      pad3(sheet.no),
      maskTitle(sheet.title),
      '',
      '',
      '',
      '',
      sheet.fileCount,
      sheet.mortgageCount,
      sheet.rowCount,
      (sheet.warnings || []).join('|'),
    ]);
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

function buildErrorReport(report) {
  const lines = [
    '등기부 권리분석 오류 리포트',
    `실행일: ${report.run_date || ''}`,
    `PDF ${report.fileList.length}개 중 실패 ${report.failed.length}개`,
    '',
  ];
  if (report.template.error) {
    lines.push(`[양식 E07] ${report.template.error.message}`, '');
  }
  if (report.bldreg && report.bldreg.categories && Object.keys(report.bldreg.categories).length) {
    lines.push('[건축물대장]');
    for (const [category, count] of Object.entries(report.bldreg.categories)) {
      if (!count) continue;
      lines.push(`- ${BLDREG_CATEGORY_LABELS[category] || category}: ${count}건`);
    }
    lines.push('');
  }
  if (report.bldreg && report.bldreg.queries && report.bldreg.queries.length) {
    lines.push('[건축물대장 결과 없음·매칭 실패 조회값]');
    for (const query of report.bldreg.queries) {
      lines.push(
        `- ${query.address} | sigunguCd=${query.sigunguCd} bjdongCd=${query.bjdongCd} ` +
          `platGbCd=${query.platGbCd} bun=${query.bun} ji=${query.ji} ` +
          `totalCount=${query.totalCount == null ? 0 : query.totalCount} ` +
          `received=${query.received == null ? 0 : query.received}`,
      );
    }
    lines.push('');
  }
  if (report.failed.length === 0) {
    lines.push('실패한 PDF가 없습니다.');
  } else {
    for (const failure of report.failed) {
      lines.push(`[${failure.code}] PDF${pad3(failure.no)} — ${failure.reason}`);
    }
  }
  lines.push('');
  return lines.join('\r\n');
}

/** 시트를 하나도 만들지 못했을 때 ZIP 대신 내려줄 단일 텍스트 리포트. */
function buildReportText(report, names) {
  return [buildResultCsv(report, names), buildErrorReport(report)].join('\r\n');
}

function failureReason(code) {
  return failureReasons[code] || failureReasons.E99;
}

function failedResult(no, name, code, stats) {
  const record = {
    no,
    file: name,
    type: null,
    grade: 'FAILED',
    codes: [code],
    messages: [failureReason(code)],
    failed: true,
    reason: failureReason(code),
  };
  return {
    record,
    diagnostics: {
      no,
      type: null,
      grade: 'FAILED',
      failed: true,
      pages: stats.pages,
      zones: stats.zones,
      columnBounds: stats.columnBounds,
      entries: stats.entries,
      strikes: stats.strikes,
      warnings: [code],
      errors: [code],
      summaryDiff: { count: 0, kinds: [] },
    },
  };
}

async function processFile(entry, index, context, prepared = {}) {
  const name = prepared.name || fileName(entry, index);
  const key = keyOf(name);
  const no = index + 1;
  const stats = {
    pages: 0,
    zones: 0,
    columnBounds: 0,
    entries: { ...ENTRY_ZERO },
    strikes: { ...STRIKE_ZERO },
  };
  try {
    let bytes = prepared.bytes !== undefined ? prepared.bytes : await fileBytes(entry);
    const model = await context.readPdf(bytes, { name });
    if (!model || !Array.isArray(model.pages)) throw new Error('PageModel 이 없습니다.');
    model.file = name;
    stats.pages = model.pages.length;
    stats.viewing = isViewingCopy(model);

    const zones = buildZones(model);
    stats.zones = zones.length;
    stats.columnBounds = zones.reduce((sum, zone) => sum + ((zone.bounds && zone.bounds.length) || 0), 0);

    const parsed = parseDoc(model, zones);
    if (!parsed || parsed.status !== 'OK') {
      return { ...failedResult(no, key, (parsed && parsed.code) || 'E99', stats), viewing: stats.viewing };
    }
    stats.entries = sectionCounts(parsed);

    // 래스터 재렌더 조건(P7 보완):
    // ① Print-To-PDF ② 벡터 말소선 0 + 말소등기 연결 1건 이상(W12 조건)
    // ③ 인터넷등기소 원본 형식(빈 Info·PDF 1.4·A4)으로 식별되지 않음
    const vectorDoc = analyzeDoc(parsed, buildStrikeContext(model, {}));
    const vectorStrikes = strikeCounts(vectorDoc);
    const linkedCount = (vectorDoc.strike_audit || []).filter((row) => row[3]).length;
    const needsRaster =
      isPrintToPdf(model.producer) ||
      !isOriginalRegistryPdf(model) ||
      (vectorStrikes.full + vectorStrikes.partial === 0 && linkedCount >= 1);

    let doc = vectorDoc;
    if (needsRaster) {
      try {
        const masks = await context.readRasterMasks(bytes, { name });
        if (masks && Object.keys(masks).length) doc = analyzeDoc(parsed, buildStrikeContext(model, masks));
      } catch (error) {
        doc = vectorDoc;
      }
    }
    // PDF 바이트는 파싱·래스터가 끝난 뒤 바로 놓아준다(다음 파일과 동시에 들고 있지 않게).
    bytes = null;
    doc.file = name;
    for (const code of pageFeatureWarnings(model)) {
      if (!doc.warnings.includes(code)) doc.warnings.push(code);
    }
    doc.warnings.sort();
    if (doc.grade === 'OK' && doc.warnings.length) doc.grade = 'OK_WITH_WARNINGS';
    stats.strikes = strikeCounts(doc);
    stats.warnings = doc.warnings || [];
    stats.errors = doc.errors || [];
    stats.summaryDiff = summaryDiff(doc);

    return {
      record: {
        no,
        file: key,
        type: doc.type || (parsed.meta && parsed.meta.type) || null,
        grade: doc.grade,
        codes: doc.warnings || [],
        messages: [],
        failed: false,
        reason: null,
      },
      doc,
      viewing: stats.viewing,
      diagnostics: {
        no,
        type: doc.type || (parsed.meta && parsed.meta.type) || null,
        grade: doc.grade,
        failed: false,
        pages: stats.pages,
        zones: stats.zones,
        columnBounds: stats.columnBounds,
        entries: stats.entries,
        strikes: stats.strikes,
        warnings: stats.warnings,
        errors: stats.errors,
        summaryDiff: stats.summaryDiff,
      },
    };
  } catch (error) {
    return { ...failedResult(no, key, 'E99', stats), viewing: Boolean(stats.viewing) };
  }
}

function assignmentChanges(baseSheets, assignments) {
  const changes = [];
  for (const [rawFile, to] of Object.entries(assignments || {})) {
    if (!to) continue;
    const fromKey = keyOf(rawFile);
    const from = (baseSheets.find((sheet) => sheet.files.includes(fromKey)) || {}).title ?? null;
    if (from !== to) changes.push({ file: fromKey, from, to });
  }
  return changes;
}

/**
 * 여러 PDF + 양식 1개 → ZIP(Blob) + 리포트.
 * @param {Array<File|{name:string,data:Uint8Array|ArrayBuffer}|{name:string,arrayBuffer:()=>Promise<ArrayBuffer>}>} files
 * @param {object} options
 * @param {Uint8Array|ArrayBuffer|File} options.template 회사 양식(없으면 호출자가 번들 양식을 넘긴다)
 * @param {object} [options.mapping] cell_mapping.json
 * @param {string} [options.runDate] 실행일(없으면 PC 날짜)
 * @param {number} [options.warnMonths=3] 열람일 경고 개월
 * @param {Object<string,string>} [options.assignments] 수동 보정 { 파일: 시트 제목 }
 * @param {Function} [options.createCanvas] 래스터 렌더용 canvas 팩토리(테스트)
 * @param {any} [options.BinaryDataFactory] pdf.js 오프라인 글꼴 팩토리
 * @param {Function} [options.readPdf] 테스트용 PDF 어댑터 주입
 * @param {AbortSignal} [options.signal] 취소
 * @param {Function} [options.onProgress] ({done,total,no,file}) => void
 * @returns {Promise<{zipBlob:Blob|null, reportBlob:Blob|null, reportFileName:string,
 *   report:object, timingMs:number}>}
 */
export async function runBatch(files, options = {}) {
  const started = Date.now();
  const list = Array.isArray(files) ? files : [];
  if (list.length > MAX_PDF) {
    throw new Error(pdfLimitExceeded(list.length));
  }
  const mapping = options.mapping || defaultMapping;
  const runDate = options.runDate || defaultRunDate();
  const warnMonths = options.warnMonths == null ? 3 : options.warnMonths;
  const assignments = options.assignments && typeof options.assignments === 'object' ? options.assignments : {};
  const templateBytes = await toBytes(options.template);
  const template = await validateWorkbook(templateBytes, mapping, options.templateSource || 'user');

  const empty = () => ({
    run_date: runDate,
    cancelled: false,
    template,
    files: {},
    fileList: [],
    sheets: [],
    failed: [],
    duplicates: [],
    stale: [],
    viewBadge: false,
    manualChanges: [],
    incomplete: false,
    bldreg: { enabled: false },
    landPrice: { enabled: false },
    landUse: { enabled: false },
    parcels: [],
    diagnostics: buildDiagnostics([], { runDate }),
    summary: emptySummary(),
  });

  if (!template.ok) {
    return {
      zipBlob: null,
      reportBlob: null,
      reportFileName: REPORT_FILE_NAME,
      report: empty(),
      timingMs: Date.now() - started,
    };
  }

  const context = {
    readPdf: options.readPdf || ((bytes) => pdfToPageModel(bytes, { BinaryDataFactory: options.BinaryDataFactory })),
    readRasterMasks:
      options.readRasterMasks ||
      ((bytes) => pdfToRasterMasks(bytes, { createCanvas: options.createCanvas, BinaryDataFactory: options.BinaryDataFactory })),
  };

  const processed = [];
  let cancelled = false;
  const seen = new Map();
  const usedKeys = new Set();
  const keyCounts = new Map();
  const queue = [];
  const duplicates = [];
  // 1단계: 파일을 하나씩 읽어 SHA-256 으로 중복만 판정하고 바이트는 보관하지 않는다.
  // (최대 80개 PDF 의 ArrayBuffer 를 동시에 들고 있지 않게 한다.)
  for (let index = 0; index < list.length; index += 1) {
    const originalName = fileName(list[index], index);
    let bytes = await fileBytes(list[index]);
    // P9 보완: 파일명이 아니라 내용 SHA-256 으로 중복을 판정한다.
    const digest = await fileDigest(bytes);
    bytes = null;
    const dedupeKey = digest ? `sha256:${digest}` : `name:${keyOf(originalName)}`;
    if (seen.has(dedupeKey)) {
      duplicates.push({
        no: index + 1,
        file: keyOf(originalName),
        firstNo: seen.get(dedupeKey),
        code: 'W27',
        message: '중복 업로드',
      });
      continue;
    }
    seen.set(dedupeKey, index + 1);

    // 이름은 같지만 내용이 다른 파일은 결과 키가 겹치지 않도록 `~2`를 붙인다.
    let name = originalName;
    let key = keyOf(name);
    if (usedKeys.has(key)) {
      const base = key;
      let suffix = (keyCounts.get(base) || 1) + 1;
      let candidate = `${base}~${suffix}`;
      while (usedKeys.has(candidate)) {
        suffix += 1;
        candidate = `${base}~${suffix}`;
      }
      keyCounts.set(base, suffix);
      key = candidate;
      name = /\.pdf$/i.test(originalName)
        ? originalName.replace(/\.pdf$/i, `~${suffix}.pdf`)
        : `${originalName}~${suffix}`;
    }
    usedKeys.add(key);
    queue.push({ entry: list[index], index, name });
  }

  // 2단계: PDF 파싱은 최대 2개만 동시에. 각 파일은 처리 직후 바이트 참조를 버린다.
  let next = 0;
  let done = 0;
  let stopped = false;
  const worker = async () => {
    while (!stopped) {
      if (options.signal && options.signal.aborted) {
        cancelled = true;
        stopped = true;
        break;
      }
      const position = next;
      next += 1;
      if (position >= queue.length) break;
      const { entry, index, name } = queue[position];
      let bytes = await fileBytes(entry);
      const result = await processFile(entry, index, context, { name, bytes });
      bytes = null;
      // 취소가 들어오면 이미 시작한 파일의 결과도 리포트에 넣지 않는다.
      if (options.signal && options.signal.aborted) {
        cancelled = true;
        stopped = true;
        break;
      }
      processed.push(result);
      done += 1;
      if (typeof options.onProgress === 'function') {
        options.onProgress({ done, total: queue.length, no: result.record.no, file: result.record.file });
      }
      // 큰 파일 여러 개를 처리할 때 화면이 멈추지 않도록 매 파일 뒤 이벤트 루프에 양보한다.
      if (done < queue.length) await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  await Promise.all([worker(), worker()]);
  processed.sort((a, b) => a.record.no - b.record.no);

  const docs = processed.map((item) =>
    item.doc || { file: item.record.file, status: 'FAILED', code: (item.record.codes || ['E99'])[0] },
  );

  const buildingDocs = docs.filter((doc) => doc && (doc.type === '건물' || doc.type === '집합건물'));
  let bldregInfo = buildingDocs.length
    ? { enabled: false, mode: 'off', categories: { off: buildingDocs.length } }
    : { enabled: false, mode: 'off', categories: {} };
  let buildingYears = null;
  let buildingByAddress = null;
  const bldregMode = keyMode(options.bldreg);
  if (bldregMode !== 'off') {
    try {
      const resolution = await resolveBuildingYears(docs, options.bldreg);
      buildingYears = new Map();
      buildingByAddress = new Map();
      const targetList =
        Array.isArray(resolution.targets) && resolution.targets.length
          ? resolution.targets
          : [...resolution.results].map(([file, info]) => ({ id: file, file, address: info.address || null, info }));
      for (const target of targetList) {
        const fileKey = keyOf(target.file);
        const current = buildingYears.get(fileKey);
        // 같은 PDF 에 여러 동이 있으면 파일 대표값은 성공한 첫 결과를 쓴다.
        if (!current || (!current.year && target.info.year)) buildingYears.set(fileKey, target.info);
        if (target.address) buildingByAddress.set(`${fileKey}|${target.address}`, target.info);
      }
      for (const [file, info] of buildingYears) {
        if (info.warning !== 'W23') continue;
        const doc = docs.find((candidate) => candidate && keyOf(candidate.file) === file);
        if (doc && Array.isArray(doc.warnings) && !doc.warnings.includes('W23')) doc.warnings.push('W23');
      }
      const values = targetList.map((target) => target.info);
      const categories = {};
      const queries = [];
      const failures = [];
      const seenQueries = new Set();
      for (const target of targetList) {
        const info = target.info;
        const file = keyOf(target.file);
        if (info.category) categories[info.category] = (categories[info.category] || 0) + 1;
        const attempts = info.queries && info.queries.length ? info.queries : info.query ? [info.query] : [];
        if (info.category === 'no_result' || info.fallback === 'main') {
          for (const query of attempts) {
            const key = `${file}|${query.sigunguCd}|${query.bjdongCd}|${query.platGbCd}|${query.bun}|${query.ji}`;
            if (seenQueries.has(key)) continue;
            seenQueries.add(key);
            queries.push({ file, ...query });
          }
        }
        if (!info.year) {
          failures.push({
            file,
            address: info.address || target.address || null,
            category: info.category || null,
            label: info.category ? BLDREG_CATEGORY_LABELS[info.category] || info.category : null,
            reason: info.reason || info.error || null,
            queries: attempts,
          });
        }
      }
      bldregInfo = {
        enabled: true,
        mode: resolution.mode || bldregMode,
        basis: options.bldreg.source || options.bldreg.buildYearSource || 'useAprDay',
        requests: resolution.requests,
        called: resolution.called,
        matched: values.filter((info) => info.year).length,
        failed: values.filter((info) => !info.year).length,
        categories,
        queries,
        failures,
        keyError: resolution.keyError
          ? {
              message: resolution.keyError.error || AUTH_ERROR_MESSAGE,
              kind: resolution.keyError.category || 'auth',
            }
          : null,
      };
    } catch {
      bldregInfo = {
        enabled: true,
        mode: bldregMode,
        requests: 0,
        called: 0,
        matched: 0,
        failed: buildingDocs.length,
        categories: { network: buildingDocs.length },
        queries: [],
        failures: [],
        keyError: { message: AUTH_ERROR_MESSAGE, kind: 'network' },
      };
    }
  }

  let landPriceInfo = { enabled: false };
  let landPrices = null;
  const landMode = keyMode(options.landPrice);
  if (landMode !== 'off') {
    try {
      const resolution = await resolveLandPrices(docs, { ...options.landPrice, runDate });
      landPrices = new Map();
      for (const [file, info] of resolution.results) landPrices.set(keyOf(file), info);
      landPriceInfo = {
        enabled: true,
        mode: resolution.mode || landMode,
        considered: resolution.considered,
        requests: resolution.requests,
        called: resolution.called,
        matched: resolution.matched,
        failed: resolution.failed,
        year: resolution.year,
        keyError: resolution.keyError
          ? { message: resolution.keyError.error || LAND_PRICE_ERROR_MESSAGE }
          : null,
      };
    } catch {
      landPriceInfo = {
        enabled: true,
        mode: landMode,
        considered: 0,
        requests: 0,
        called: 0,
        matched: 0,
        failed: 0,
        year: null,
        keyError: { message: LAND_PRICE_ERROR_MESSAGE },
      };
    }
  }

  const base = groupFiles(docs, { runDate, warnMonths });
  let grouped = base;
  const changes = assignmentChanges(base.sheets, assignments);
  if (Object.keys(assignments).length) {
    const groups = applyManualAssignments(base.sheets, assignments);
    grouped = groupFiles(docs, { runDate, warnMonths, groups });
  }

  // D열(건축년도)과 비고는 그룹이 만들어진 뒤 건물 행에 붙인다.
  if (buildingYears) {
    for (const sheet of grouped.sheets) {
      for (const row of sheet.building || []) {
        const fileKey = keyOf(row.src);
        const info =
          (buildingByAddress && buildingByAddress.get(`${fileKey}|${row.address}`)) ||
          buildingYears.get(fileKey);
        if (!info) continue;
        if (info.yearMonth) row.builtYearMonth = info.yearMonth;
        else if (info.year) row.builtYear = Number(info.year);
        if (info.note && row.first) row.remark = appendRemark(row.remark, info.note);
        if (info.remark && row.first) row.remark = appendRemark(row.remark, info.remark);
      }
    }
  }

  // G열(공시지가)은 토지 행에만 붙인다. 건물·집합건물은 대상이 아니다.
  if (landPrices) {
    for (const sheet of grouped.sheets) {
      for (const row of sheet.land || []) {
        const info = landPrices.get(keyOf(row.src));
        if (!info) continue;
        if (info.price != null) {
          row.landPrice = info.price;
          row.landPriceYear = info.year;
        }
        if (info.note) row.remark = appendRemark(row.remark, info.note);
      }
    }
  }

  // P10: 용도지역은 토지 행에만 붙인다. 비고(R)는 건드리지 않고 새 열에 쓴다.
  let landUseInfo = { enabled: false };
  const landUseMode = keyMode(options.landUse);
  if (landUseMode !== 'off') {
    const landRows = [];
    for (const sheet of grouped.sheets) {
      for (const row of sheet.land || []) {
        landRows.push({ file: row.src, address: row.address });
      }
    }
    try {
      const resolution = await resolveLandUses(landRows, { ...options.landUse, runDate });
      const results = resolution.results;
      for (const sheet of grouped.sheets) {
        for (const row of sheet.land || []) {
          const info = results.get(landUseKey(row.src, row.address));
          if (!info) continue;
          row.landUse = info.text || LAND_USE_NOTE;
          row.landUseErrorKind = info.errorKind || null;
          row.landUseNote = info.note || null;
        }
      }
      landUseInfo = {
        enabled: true,
        mode: resolution.mode || landUseMode,
        considered: resolution.considered,
        requests: resolution.requests,
        called: resolution.called,
        matched: resolution.matched,
        failed: resolution.failed,
        errors: resolution.errors || {},
        basis: resolution.basis,
        keyError: resolution.keyError
          ? {
              message: resolution.keyError.error || LAND_USE_ERROR_MESSAGE,
              errorKind: resolution.keyError.errorKind || 'auth',
            }
          : null,
      };
    } catch {
      for (const sheet of grouped.sheets) {
        for (const row of sheet.land || []) row.landUse = LAND_USE_NOTE;
      }
      landUseInfo = {
        enabled: true,
        mode: landUseMode,
        considered: landRows.length,
        requests: 0,
        called: 0,
        matched: 0,
        failed: landRows.length,
        errors: { network: landRows.length },
        basis: undefined,
        keyError: { message: LAND_USE_ERROR_MESSAGE, errorKind: 'network' },
      };
    }
  }

  const report = empty();
  report.cancelled = cancelled;
  report.incomplete = processed.some((item) => item.record.failed);
  report.manualChanges = changes;
  report.duplicates = duplicates;
  report.bldreg = bldregInfo;
  report.landPrice = landPriceInfo;
  report.landUse = landUseInfo;

  for (const item of processed) {
    const key = keyOf(item.record.file);
    const group = grouped.report.files[key];
    report.files[key] = {
      no: item.record.no,
      file: item.record.file,
      type: item.record.type,
      grade: group ? group.grade : item.record.grade,
      codes: group ? group.codes : item.record.codes,
      messages: item.record.failed ? [item.record.reason] : group ? group.messages : item.record.messages,
      failed: item.record.failed,
      reason: item.record.reason,
    };
  }
  report.fileList = processed.map((item) => report.files[keyOf(item.record.file)]);
  report.parcels = [];
  for (const sheet of grouped.sheets) {
    for (const row of sheet.land || []) {
      const file = report.files[keyOf(row.src)];
      report.parcels.push({
        no: file ? file.no : null,
        file: keyOf(row.src),
        address: row.address || '',
        category: row.category || '',
        landPrice: row.landPrice == null ? null : row.landPrice,
        landPriceYear: row.landPriceYear == null ? null : row.landPriceYear,
        landUse: row.landUse || '',
      });
    }
  }
  report.failed = processed
    .filter((item) => item.record.failed)
    .map((item) => ({
      no: item.record.no,
      file: item.record.file,
      code: (item.record.codes || ['E99'])[0],
      reason: item.record.reason || failureReason('E99'),
    }));
  report.viewBadge = processed.some((item) => item.viewing);
  report.diagnostics = buildDiagnostics(
    processed.map((item) => item.diagnostics),
    { runDate },
  );

  for (const item of processed) {
    const key = keyOf(item.record.file);
    const codes = report.files[key].codes || [];
    if (!codes.includes('W14')) continue;
    const message = (report.files[key].messages || []).find((text) => text.includes('3개월 초과')) || '';
    const viewDate = item.doc && (item.doc.view_dates || []).at(-1);
    report.stale.push({ no: item.record.no, file: item.record.file, viewDate: viewDate || null, message });
  }

  const names = collectMaskNames(docs, grouped.sheets);
  report.maskNames = names;
  const xlsxEntries = {};
  if (!cancelled && options.signal?.aborted !== true) {
    for (let index = 0; index < grouped.sheets.length; index += 1) {
      const sheet = grouped.sheets[index];
      const no = index + 1;
      let buffer = null;
      let writeError = null;
      try {
        buffer = await writeWorkbook(templateBytes, sheet, mapping);
      } catch (error) {
        writeError =
          error instanceof TemplateError || (error && error.code === 'E07')
            ? { code: 'E07', message: templateErrorMessage(error) }
            : { code: 'E99', message: '시트 xlsx 생성 실패' };
      }
      const xlsxName = buffer ? `차주${pad3(no)}_권리분석.xlsx` : null;
      if (buffer) xlsxEntries[xlsxName] = new Uint8Array(buffer);
      report.sheets.push({
        no,
        title: sheet.title,
        files: sheet.files,
        related: sheet.related,
        warnings: sheet.warnings,
        fileCount: sheet.files.length,
        mortgageCount: Math.max(mapping.mortgageColumns?.defaultCount ?? 3, (sheet.mortgages || []).length),
        rowCount: (sheet.land || []).length + (sheet.building || []).length,
        incomplete: Boolean(report.incomplete),
        writeError,
        xlsxName,
        printFit: buffer && buffer.printFit ? buffer.printFit : null,
      });
    }
  }

  report.summary = summarize(report.fileList, report.sheets, report.failed);

  let zipBlob = null;
  let reportBlob = null;
  if (!cancelled) {
    if (report.sheets.length > 0) {
      const entries = { ...xlsxEntries };
      entries['처리결과_리포트.csv'] = strToU8(buildResultCsv(report, names));
      entries['오류_리포트.txt'] = strToU8(buildErrorReport(report));
      const zipped = zipSync(entries, { level: 6 });
      zipBlob = new Blob([zipped], { type: 'application/zip' });
    } else {
      // 시트가 하나도 없으면 빈 ZIP 을 만들지 않고 리포트 텍스트만 따로 준다.
      reportBlob = new Blob([buildReportText(report, names)], {
        type: 'text/plain;charset=utf-8',
      });
    }
  }

  return { zipBlob, reportBlob, reportFileName: REPORT_FILE_NAME, report, timingMs: Date.now() - started };
}

function defaultRunDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
