// P7: 처리 결과 리포트 화면. 이름은 기본 마스킹하고 토글로 해제한다.
import { maskText, maskTitle } from './mask.js';
import { strings, messageForCode } from './strings.js';

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'className') node.className = value;
    else if (key === 'textContent') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (value != null) node.setAttribute(key, value);
  }
  for (const child of children) node.append(child);
  return node;
}

function table(headers, rows) {
  const head = el('tr', {}, headers.map((header) => el('th', { textContent: header })));
  const body = rows.map((row) =>
    el('tr', {}, row.map((cell) => el('td', { textContent: cell == null ? '' : String(cell) }))),
  );
  return el('table', { className: 'report-table' }, [el('thead', {}, [head]), el('tbody', {}, body)]);
}

function section(title) {
  return el('h3', { className: 'report-heading', textContent: title });
}

function collectNames(report) {
  const names = new Set();
  for (const sheet of report.sheets || []) {
    for (const part of String(sheet.title || '').split('·')) if (part) names.add(part);
  }
  return [...names];
}

/** 상세 메시지가 없으면 코드별 고정 문구(strings.js)로 채운다. */
function fileMessages(file) {
  const explicit = (file.messages || []).filter(Boolean);
  if (explicit.length) return explicit;
  return (file.codes || []).map((code) => messageForCode(code)).filter(Boolean);
}

export function downloadBlob(blob, filename) {
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * @param {HTMLElement} container
 * @param {object} report runBatch 결과 리포트
 * @param {object} [options]
 * @param {boolean} [options.masked=true]
 * @param {Blob|null} [options.zipBlob]
 * @param {Blob|null} [options.reportBlob]
 * @param {string} [options.reportFileName]
 * @param {Object<string,string>} [options.assignments]
 * @param {number} [options.timingMs]
 * @param {Function} [options.onMaskChange]
 * @param {Function} [options.onAssignmentsChange]
 * @param {Function} [options.onReanalyze]
 * @param {Function} [options.onDownloadZip]
 * @param {Function} [options.onDownloadReport]
 * @param {Function} [options.onDownloadDiag]
 */
export function renderReport(container, report, options = {}) {
  container.replaceChildren();
  if (!report) {
    container.append(el('div', { className: 'status', textContent: strings.batchIdle }));
    return;
  }

  const masked = options.masked !== false;
  const names = [...new Set([...(report.maskNames || []), ...collectNames(report)])];
  const assignments = options.assignments || {};

  container.append(
    el('div', { className: 'report-title-row' }, [
      el('h2', { className: 'report-title', textContent: strings.reportTitle }),
      el('label', { className: 'mask-toggle' }, [
        el('input', {
          type: 'checkbox',
          checked: masked ? 'checked' : null,
          onchange: (event) => options.onMaskChange && options.onMaskChange(event.target.checked),
        }),
        ` ${strings.reportMasking}`,
      ]),
    ]),
  );

  if (report.cancelled) {
    container.append(el('div', { className: 'status error', textContent: strings.batchCancelled }));
    return;
  }

  if (report.template && report.template.error) {
    container.append(
      el('div', { className: 'report-error' }, [
        el('strong', { textContent: `${strings.reportTemplateErrorTitle}: ` }),
        report.template.error.message,
      ]),
    );
    if (options.onDownloadDiag) {
      container.append(
        el('button', { type: 'button', textContent: strings.reportDownloadDiag, onclick: options.onDownloadDiag }),
      );
    }
    return;
  }

  const summaryParts = [strings.batchDone(report.sheets.length, report.failed.length)];
  if (options.timingMs != null) summaryParts.push(`${(options.timingMs / 1000).toFixed(1)}초`);
  container.append(el('div', { className: 'status ok', textContent: summaryParts.join(' · ') }));
  if (report.sheets.length === 0) {
    container.append(el('div', { className: 'report-error', textContent: strings.reportNoSheets }));
  }

  if (report.viewBadge) container.append(el('span', { className: 'badge accent', textContent: strings.reportViewBadge }));
  if (report.incomplete) container.append(el('span', { className: 'badge warn', textContent: strings.reportIncomplete }));
  if (report.bldreg && report.bldreg.enabled) {
    container.append(el('span', { className: 'badge accent', textContent: strings.bldregBasis }));
  }
  if (report.bldreg && report.bldreg.categories) {
    const order = [
      'off',
      'key_missing',
      'auth',
      'daily_limit',
      'per_second',
      'no_result',
      'network',
      'parse',
      'address',
    ];
    for (const category of order) {
      const count = report.bldreg.categories[category];
      if (!count) continue;
      const label = strings.bldregCategoryLabels[category] || category;
      container.append(
        el('div', {
          className: category === 'off' ? 'status' : 'report-error',
          textContent: strings.bldregCategoryLine(label, count),
        }),
      );
    }
  }
  if (report.bldreg && report.bldreg.queries && report.bldreg.queries.length) {
    container.append(el('div', { className: 'status', textContent: strings.bldregQueriesTitle }));
    for (const query of report.bldreg.queries) {
      container.append(el('div', { className: 'status', textContent: strings.bldregQueryLine(query) }));
    }
  }
  if (report.landPrice && report.landPrice.enabled) {
    container.append(
      el('span', {
        className: 'badge accent',
        textContent: strings.landPriceBasis(report.landPrice.year),
      }),
    );
  }
  if (report.landUse && report.landUse.enabled) {
    container.append(el('span', { className: 'badge accent', textContent: strings.landUseBasis }));
    container.append(el('div', { className: 'status', textContent: strings.landUseBasisNote }));
  }
  const fitToWidthSheets = (report.sheets || []).filter(
    (sheet) => sheet.printFit && sheet.printFit.mode === 'fitToWidth',
  );
  if (fitToWidthSheets.length) {
    container.append(
      el('div', {
        className: 'status',
        textContent: strings.reportPrintFit(
          fitToWidthSheets.map((sheet) => (masked ? maskTitle(sheet.title) : sheet.title)),
        ),
      }),
    );
  }

  // P7 보완: 실패한 PDF 목록과 코드를 표 맨 위에 따로 보여 준다.
  if (report.failed.length) {
    container.append(
      el('div', { className: 'report-failed-top' }, [
        el('strong', { textContent: `${strings.reportFailedTitle}: ` }),
        report.failed
          .map((row) => `PDF${String(row.no).padStart(3, '0')} [${row.code}]`)
          .join(', '),
      ]),
    );
  }
  if (
    report.bldreg &&
    report.bldreg.keyError &&
    !(report.bldreg.categories && Object.values(report.bldreg.categories).some(Boolean))
  ) {
    container.append(el('div', { className: 'report-error' }, [strings.bldregError]));
  }
  if (report.landPrice && report.landPrice.keyError) {
    container.append(el('div', { className: 'report-error' }, [strings.landPriceError]));
  }
  if (report.landUse && report.landUse.keyError) {
    const kind = report.landUse.keyError.errorKind;
    const message =
      kind === 'daily_limit'
        ? strings.landUseDailyLimit
        : kind === 'domain'
          ? strings.landUseDomainError
          : kind === 'auth'
            ? strings.landUseKeyError
            : strings.landUseError;
    container.append(el('div', { className: 'report-error' }, [message]));
  } else if (report.landUse && report.landUse.errors) {
    const errors = report.landUse.errors;
    if (errors.daily_limit) {
      container.append(el('div', { className: 'report-error' }, [strings.landUseDailyLimit]));
    } else if (errors.domain) {
      container.append(el('div', { className: 'report-error' }, [strings.landUseDomainError]));
    } else if (errors.network) {
      container.append(el('div', { className: 'report-error' }, [strings.landUseError]));
    }
  }
  if (report.duplicates && report.duplicates.length) {
    container.append(
      el('div', { className: 'report-failed-top' }, [
        el('strong', { textContent: `${strings.reportDuplicatesTitle}: ` }),
        report.duplicates
          .map((row) => `PDF${String(row.no).padStart(3, '0')} [${row.code}]`)
          .join(', '),
      ]),
    );
  }

  if (report.template && report.template.warnings && report.template.warnings.length) {
    container.append(section(strings.reportTemplateWarning));
    container.append(
      el(
        'ul',
        { className: 'report-list' },
        report.template.warnings.map((warning) => el('li', { textContent: warning.message })),
      ),
    );
  }

  container.append(section(strings.reportFilesTitle));
  if (!report.fileList.length) {
    container.append(el('div', { className: 'status', textContent: strings.reportNoRows }));
  } else {
    container.append(
      table(
        [strings.tableNo, strings.tableType, strings.tableGrade, strings.tableCodes, strings.tableMessages],
        report.fileList.map((file) => {
          const messages = fileMessages(file);
          return [
            String(file.no).padStart(3, '0'),
            file.type || '-',
            file.grade || '-',
            (file.codes || []).join(', '),
            masked ? maskText(messages.join(' / '), names) : messages.join(' / '),
          ];
        }),
      ),
    );
  }

  container.append(section(strings.reportSheetsTitle));
  if (!report.sheets.length) {
    container.append(el('div', { className: 'status', textContent: strings.reportNoRows }));
  } else {
    container.append(
      table(
        [
          strings.tableNo,
          strings.tableOwner,
          strings.tablePdfCount,
          strings.tableMortgageCount,
          strings.tableRowCount,
          strings.tableWarnings,
        ],
        report.sheets.map((sheet) => [
          String(sheet.no).padStart(3, '0'),
          masked ? maskTitle(sheet.title) : sheet.title,
          sheet.fileCount,
          sheet.mortgageCount,
          sheet.rowCount,
          (sheet.warnings || []).join(', '),
        ]),
      ),
    );
  }

  // P10: 토지 필지별 요약(용도지역 포함). 공시지가는 원/㎡.
  if (report.parcels && report.parcels.length) {
    container.append(section(strings.reportParcelsTitle));
    container.append(
      table(
        [
          strings.tableNo,
          strings.tableAddress,
          strings.tableCategory,
          strings.tableLandPrice,
          strings.tableLandUse,
        ],
        report.parcels.map((row) => [
          row.no == null ? '-' : `PDF${String(row.no).padStart(3, '0')}`,
          row.address || '-',
          row.category || '-',
          row.landPrice == null
            ? '-'
            : `${Number(row.landPrice).toLocaleString('ko-KR')}원/㎡`,
          row.landUse || '-',
        ]),
      ),
    );
  }

  if (report.stale.length) {
    container.append(section(strings.reportStaleTitle));
    container.append(
      el(
        'ul',
        { className: 'report-list' },
        report.stale.map((row) =>
          el('li', { textContent: `PDF${String(row.no).padStart(3, '0')} — ${row.message}` }),
        ),
      ),
    );
  }

  if (report.failed.length) {
    container.append(section(strings.reportFailedTitle));
    container.append(
      el(
        'ul',
        { className: 'report-list' },
        report.failed.map((row) =>
          el('li', {
            textContent: `PDF${String(row.no).padStart(3, '0')} [${row.code}] ${row.reason}`,
          }),
        ),
      ),
    );
  }

  if (report.manualChanges && report.manualChanges.length) {
    container.append(section(`${strings.reportManualTitle} — 변경 기록`));
    container.append(
      el(
        'ul',
        { className: 'report-list' },
        report.manualChanges.map((change) => {
          const file = report.fileList.find((item) => item.file === change.file);
          const label = file ? `PDF${String(file.no).padStart(3, '0')}` : 'PDF';
          const to = masked ? maskTitle(change.to) : change.to;
          return el('li', { textContent: `${label} → ${to}` });
        }),
      ),
    );
  }

  const actions = el('div', { className: 'report-actions' });
  if (options.zipBlob && options.onDownloadZip) {
    actions.append(
      el('button', { type: 'button', className: 'primary', textContent: strings.reportDownloadZip, onclick: options.onDownloadZip }),
    );
  }
  if (options.reportBlob && options.onDownloadReport) {
    actions.append(
      el('button', { type: 'button', className: 'primary', textContent: strings.reportDownloadReport, onclick: options.onDownloadReport }),
    );
  }
  if (options.onDownloadDiag) {
    actions.append(
      el('button', { type: 'button', textContent: strings.reportDownloadDiag, onclick: options.onDownloadDiag }),
    );
  }
  if (actions.childNodes.length) container.append(actions);
  if (options.zipBlob && options.onDownloadZip) {
    container.append(el('div', { className: 'status', textContent: strings.reportZipHint }));
  }

  // 수동 보정: PDF별로 이동할 시트를 고른 뒤 다시 분석한다.
  const movable = report.fileList.filter((file) => !file.failed);
  if (movable.length && report.sheets.length) {
    container.append(section(strings.reportManualTitle));
    container.append(el('div', { className: 'status', textContent: strings.reportManualHint }));
    const titles = report.sheets.map((sheet) => sheet.title);
    for (const file of movable) {
      const current = (report.sheets.find((sheet) => sheet.files.includes(file.file)) || {}).title;
      const select = el(
        'select',
        {
          onchange: (event) => {
            const next = { ...assignments };
            if (!event.target.value || event.target.value === current) delete next[file.file];
            else next[file.file] = event.target.value;
            if (options.onAssignmentsChange) options.onAssignmentsChange(next);
          },
        },
        titles.map((title) =>
          el('option', {
            value: title,
            textContent: masked ? maskTitle(title) : title,
            selected: (assignments[file.file] || current) === title ? 'selected' : null,
          }),
        ),
      );
      container.append(
        el('label', { className: 'manual-row' }, [
          `PDF${String(file.no).padStart(3, '0')} · ${file.type || '-'} `,
          select,
        ]),
      );
    }
    container.append(
      el('button', {
        type: 'button',
        className: 'primary',
        textContent: strings.reportReanalyze,
        disabled: Object.keys(assignments).length ? null : 'disabled',
        onclick: () => options.onReanalyze && options.onReanalyze(),
      }),
    );
  }
}
