// DOM 어댑터: 양식 선택 · PDF 여러 개 일괄 처리 · 리포트/다운로드 (P7)
import templateBase64 from '../../template_blank.xlsx';
import { pdfLimitExceeded, strings } from './strings.js';
import { MAX_PDF } from '../limits.js';
import { ensurePdfWorker } from '../pdf/adapter.js';
import { pdfWorkerSource } from '../pdf/worker-source.js';
import { offlineBinaryDataFactoryClass } from '../pdf/offline-assets.js';
import { getSheetNames, readWorkbook } from '../excel/reader.js';
import { runBatch } from '../batch/pipeline.js';
import { hasBuiltinKey as bldregHasBuiltin } from '../api/bldreg.js';
import { runConnectionTest } from '../api/connection-test.js';
import { defaultApiMode } from '../api/key.js';
import { hasBuiltinKey as landPriceHasBuiltin } from '../api/landprice.js';
import { downloadBlob, renderReport } from './report.js';

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function showError(el, error) {
  el.hidden = false;
  el.classList.add('error');
  el.textContent = strings.errorPrefix + (error && error.message ? error.message : String(error));
}

function formatFileSize(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}

function renderSheetNames(container, names, sourceLabel) {
  container.replaceChildren();
  const label = document.createElement('div');
  label.className = 'status ok';
  label.textContent = `${sourceLabel} — ${strings.xlsxSheets(names)}`;
  container.append(label);
  for (const name of names) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = name;
    container.append(badge);
  }
}

export function initApp(doc = document) {
  ensurePdfWorker(pdfWorkerSource);

  const pdfInput = doc.getElementById('pdf-input');
  const pdfStatus = doc.getElementById('pdf-status');
  const pdfList = doc.getElementById('pdf-list');
  const pdfDrop = doc.getElementById('pdf-drop');
  const xlsxInput = doc.getElementById('xlsx-input');
  const xlsxDefaultButton = doc.getElementById('xlsx-default');
  const xlsxStatus = doc.getElementById('xlsx-status');
  const xlsxOutput = doc.getElementById('xlsx-output');
  const bldregBuiltinStatus = doc.getElementById('bldreg-builtin-status');
  const bldregKeyRow = doc.getElementById('bldreg-key-row');
  const bldregKeyInput = doc.getElementById('bldreg-key');
  const bldregRadioInputs = [...doc.querySelectorAll('input[name="bldreg-mode"]')];
  const landPriceBuiltinStatus = doc.getElementById('landprice-builtin-status');
  const landPriceKeyRow = doc.getElementById('landprice-key-row');
  const landPriceKeyInput = doc.getElementById('landprice-key');
  const landPriceRadioInputs = [...doc.querySelectorAll('input[name="landprice-mode"]')];
  const landPriceDomainInput = doc.getElementById('landprice-domain');
  const warnMonthsInput = doc.getElementById('warn-months');
  const coOwnerSelect = doc.getElementById('coowner-assign');
  const maskDefaultInput = doc.getElementById('mask-default');
  const landUseEnabledInput = doc.getElementById('landuse-enabled');
  const startButton = doc.getElementById('batch-start');
  const cancelButton = doc.getElementById('batch-cancel');
  const batchStatus = doc.getElementById('batch-status');
  const reportOutput = doc.getElementById('batch-report');
  const apiTestButton = doc.getElementById('api-test');
  const apiTestStatus = doc.getElementById('api-test-status');
  const apiTestResult = doc.getElementById('api-test-result');

  const defaultTemplate = base64ToBytes(templateBase64);
  const state = {
    templateBytes: defaultTemplate,
    templateSource: 'default',
    files: [],
    report: null,
    zipBlob: null,
    reportBlob: null,
    reportFileName: '처리결과_리포트.txt',
    timingMs: null,
    assignments: {},
    masked: true,
    controller: null,
    running: false,
    bldregMode: defaultApiMode(bldregHasBuiltin),
    serviceKey: '',
    landPriceMode: defaultApiMode(landPriceHasBuiltin),
    landUseEnabled: true,
    vworldKey: '',
    vworldDomain: 'localhost',
    warnMonths: 3,
    coOwnerAssign: 'set',
  };

  // PDF 첨부는 한 곳에서만 받는다. 80개를 넘기면 목록에 넣지 않고 고정 문구로 거절한다.
  const setFiles = (files) => {
    const list = [...(files || [])];
    if (list.length > MAX_PDF) {
      state.files = [];
      if (pdfStatus) {
        pdfStatus.classList.add('error');
        pdfStatus.textContent = pdfLimitExceeded(list.length);
      }
      renderPdfList();
      return;
    }
    state.files = list;
    if (pdfStatus) {
      pdfStatus.classList.remove('error');
      pdfStatus.textContent = list.length ? `${list.length}개 PDF 선택됨` : strings.pdfIdle;
    }
    renderPdfList();
  };

  // 선택·드롭한 PDF 이름을 그대로 보여 준다. 여러 개일 때 무엇을 넣었는지 확인용.
  const renderPdfList = () => {
    if (!pdfList) return;
    pdfList.replaceChildren();
    if (!state.files.length) {
      pdfList.hidden = true;
      return;
    }
    pdfList.hidden = false;
    state.files.forEach((selected, index) => {
      const row = document.createElement('div');
      row.className = 'file-item';
      row.textContent = `${index + 1}. ${selected.name}`;
      const size = document.createElement('span');
      size.className = 'file-size';
      size.textContent = ` · ${formatFileSize(selected.size)}`;
      row.append(size);
      pdfList.append(row);
    });
  };

  const render = () => {
    renderReport(reportOutput, state.report, {
      masked: state.masked,
      zipBlob: state.zipBlob,
      reportBlob: state.reportBlob,
      reportFileName: state.reportFileName,
      assignments: state.assignments,
      timingMs: state.timingMs,
      onMaskChange: (masked) => {
        state.masked = masked;
        if (maskDefaultInput) maskDefaultInput.checked = masked;
        render();
      },
      onAssignmentsChange: (assignments) => {
        state.assignments = assignments;
        render();
      },
      onReanalyze: () => startBatch(),
      onDownloadZip: () => downloadBlob(state.zipBlob, '권리분석_결과.zip'),
      onDownloadReport: () => downloadBlob(state.reportBlob, state.reportFileName),
      onDownloadDiag: () =>
        downloadBlob(
          new Blob([JSON.stringify(state.report && state.report.diagnostics, null, 2)], {
            type: 'application/json',
          }),
          '진단_비식별.json',
        ),
    });
  };

  const setRunning = (running) => {
    state.running = running;
    if (startButton) startButton.disabled = running ? true : false;
    if (cancelButton) cancelButton.disabled = running ? false : true;
  };

  const startBatch = async () => {
    if (state.running) return;
    if (!state.files.length) {
      if (batchStatus) batchStatus.textContent = strings.batchIdle;
      return;
    }
    let bldreg = { mode: state.bldregMode, manualKey: state.serviceKey };
    if (bldreg.mode !== 'off') {
      if (bldreg.mode === 'manual' && !state.serviceKey.trim()) {
        if (batchStatus) {
          batchStatus.classList.add('error');
          batchStatus.textContent = strings.bldregKeyRequired;
        }
        return;
      }
      if (!window.confirm(strings.bldregConfirm)) {
        if (batchStatus) batchStatus.textContent = strings.bldregSkipped;
        bldreg = { mode: 'off' };
      }
    }
    let landPrice = {
      mode: state.landPriceMode,
      manualKey: state.vworldKey,
      domain: state.vworldDomain.trim() || 'localhost',
    };
    if (landPrice.mode !== 'off') {
      if (landPrice.mode === 'manual' && !state.vworldKey.trim()) {
        if (batchStatus) {
          batchStatus.classList.add('error');
          batchStatus.textContent = strings.landPriceKeyRequired;
        }
        return;
      }
      if (!window.confirm(strings.landPriceConfirm)) {
        if (batchStatus) batchStatus.textContent = strings.landPriceSkipped;
        landPrice = { mode: 'off' };
      }
    }
    // 용도지역은 공시지가와 같은 vworld 키를 쓴다. 키가 꺼져 있으면 조회하지 않는다.
    const landUse =
      state.landUseEnabled && landPrice.mode !== 'off'
        ? { mode: landPrice.mode, manualKey: state.vworldKey, domain: landPrice.domain }
        : { mode: 'off' };
    state.controller = new AbortController();
    state.zipBlob = null;
    state.reportBlob = null;
    setRunning(true);
    if (batchStatus) batchStatus.textContent = strings.batchProgress(0, state.files.length);
    try {
      const result = await runBatch(state.files, {
        template: state.templateBytes,
        templateSource: state.templateSource,
        signal: state.controller.signal,
        assignments: state.assignments,
        bldreg,
        landPrice,
        landUse,
        warnMonths: state.warnMonths,
        coOwnerAssign: state.coOwnerAssign,
        BinaryDataFactory: offlineBinaryDataFactoryClass,
        onProgress: ({ done, total }) => {
          if (batchStatus) batchStatus.textContent = strings.batchProgress(done, total);
        },
      });
      state.report = result.report;
      state.zipBlob = result.zipBlob;
      state.reportBlob = result.reportBlob || null;
      if (result.reportFileName) state.reportFileName = result.reportFileName;
      state.timingMs = result.timingMs;
      if (batchStatus) {
        batchStatus.textContent = result.report.cancelled
          ? strings.batchCancelled
          : result.report.sheets.length === 0 && !(result.report.template && result.report.template.error)
            ? strings.reportNoSheets
            : strings.batchDone(result.report.sheets.length, result.report.failed.length);
      }
      render();
    } catch (error) {
      state.report = null;
      state.zipBlob = null;
      state.reportBlob = null;
      if (batchStatus) showError(batchStatus, error);
    } finally {
      state.controller = null;
      setRunning(false);
    }
  };

  const runApiTest = async () => {
    if (!apiTestButton || apiTestButton.disabled) return;
    const bldreg = { mode: state.bldregMode, manualKey: state.serviceKey };
    const landPrice = {
      mode: state.landPriceMode,
      manualKey: state.vworldKey,
      domain: state.vworldDomain.trim() || 'localhost',
    };
    // 용도지역은 공시지가와 같은 vworld 키를 쓴다.
    const landUse =
      state.landUseEnabled && landPrice.mode !== 'off'
        ? { mode: landPrice.mode, manualKey: state.vworldKey, domain: landPrice.domain }
        : { mode: 'off' };
    if ((bldreg.mode !== 'off' || landPrice.mode !== 'off') && !window.confirm(strings.apiTestConfirm)) {
      return;
    }
    apiTestButton.disabled = true;
    if (apiTestStatus) {
      apiTestStatus.classList.remove('error');
      apiTestStatus.textContent = strings.apiTestRunning;
    }
    if (apiTestResult) apiTestResult.replaceChildren();
    try {
      const { results } = await runConnectionTest({ bldreg, landPrice, landUse });
      if (apiTestResult) {
        for (const item of results) {
          const status =
            item.ok === true ? strings.apiTestOk : item.ok === false ? strings.apiTestFail : strings.apiTestOff;
          const label =
            item.ok === false ? strings.bldregCategoryLabels[item.category] || item.category : '';
          const row = doc.createElement('div');
          row.className = item.ok === true ? 'status ok' : item.ok === false ? 'report-error' : 'status';
          row.textContent = strings.apiTestLine(item.name, status, label);
          apiTestResult.append(row);
        }
      }
      if (apiTestStatus) apiTestStatus.textContent = strings.apiTestNote;
    } catch (error) {
      if (apiTestStatus) showError(apiTestStatus, error);
    } finally {
      apiTestButton.disabled = false;
    }
  };

  if (apiTestButton) apiTestButton.addEventListener('click', runApiTest);

  if (pdfInput) {
    pdfInput.addEventListener('change', () => {
      setFiles(pdfInput.files);
    });
  }

  if (pdfDrop) {
    pdfDrop.addEventListener('dragover', (event) => {
      event.preventDefault();
      pdfDrop.classList.add('over');
    });
    pdfDrop.addEventListener('dragleave', () => pdfDrop.classList.remove('over'));
    pdfDrop.addEventListener('drop', (event) => {
      event.preventDefault();
      pdfDrop.classList.remove('over');
      setFiles(event.dataTransfer && event.dataTransfer.files);
    });
  }

  if (xlsxInput) {
    xlsxInput.addEventListener('change', async () => {
      const file = xlsxInput.files && xlsxInput.files[0];
      if (!file) return;
      if (xlsxStatus) xlsxStatus.textContent = strings.xlsxLoading;
      try {
        const data = new Uint8Array(await file.arrayBuffer());
        const workbook = await readWorkbook(data);
        state.templateBytes = data;
        state.templateSource = 'user';
        renderSheetNames(xlsxOutput, getSheetNames(workbook), strings.xlsxUserLoaded);
      } catch (error) {
        state.templateBytes = defaultTemplate;
        state.templateSource = 'default';
        if (xlsxOutput) {
          xlsxOutput.replaceChildren();
          const status = document.createElement('div');
          status.className = 'status error';
          xlsxOutput.append(status);
          showError(status, error);
        }
      }
    });
  }

  const initApiMode = ({ radios, builtinStatus, keyRow, mode, hasBuiltin, onMode }) => {
    if (!radios.length) return;
    const builtinRadio = radios.find((input) => input.value === 'builtin');
    if (builtinRadio) builtinRadio.disabled = !hasBuiltin;
    for (const input of radios) input.checked = input.value === mode;
    radios.forEach((input) => input.addEventListener('change', () => onMode(input.value)));
    const show = (value) => {
      if (keyRow) keyRow.hidden = value !== 'manual';
      if (builtinStatus) {
        builtinStatus.textContent = hasBuiltin
          ? value === 'builtin'
            ? strings.apiBuiltinActive
            : strings.apiBuiltinAvailable
          : strings.apiBuiltinUnavailable;
      }
    };
    const sync = () => {
      const checked = radios.find((input) => input.checked);
      show(checked ? checked.value : 'off');
    };
    radios.forEach((input) =>
      input.addEventListener('change', () => {
        const checked = radios.find((item) => item.checked);
        show(checked ? checked.value : 'off');
      }),
    );
    sync();
  };

  initApiMode({
    radios: bldregRadioInputs,
    builtinStatus: bldregBuiltinStatus,
    keyRow: bldregKeyRow,
    mode: state.bldregMode,
    hasBuiltin: bldregHasBuiltin,
    onMode: (mode) => {
      state.bldregMode = mode;
    },
  });
  if (bldregKeyInput) {
    bldregKeyInput.addEventListener('input', () => {
      state.serviceKey = bldregKeyInput.value;
    });
  }

  initApiMode({
    radios: landPriceRadioInputs,
    builtinStatus: landPriceBuiltinStatus,
    keyRow: landPriceKeyRow,
    mode: state.landPriceMode,
    hasBuiltin: landPriceHasBuiltin,
    onMode: (mode) => {
      state.landPriceMode = mode;
    },
  });
  if (landPriceKeyInput) {
    landPriceKeyInput.addEventListener('input', () => {
      state.vworldKey = landPriceKeyInput.value;
    });
  }
  if (landPriceDomainInput) {
    landPriceDomainInput.addEventListener('input', () => {
      state.vworldDomain = landPriceDomainInput.value;
    });
    state.vworldDomain = landPriceDomainInput.value || 'localhost';
  }

  if (warnMonthsInput) {
    const sync = () => {
      const value = Number(warnMonthsInput.value);
      state.warnMonths = Number.isFinite(value) && value >= 0 ? value : 3;
    };
    warnMonthsInput.addEventListener('input', sync);
    sync();
  }
  if (coOwnerSelect) {
    const sync = () => {
      state.coOwnerAssign = coOwnerSelect.value === 'debtor' ? 'debtor' : 'set';
    };
    coOwnerSelect.addEventListener('change', sync);
    sync();
  }
  if (maskDefaultInput) {
    state.masked = Boolean(maskDefaultInput.checked);
    maskDefaultInput.addEventListener('change', () => {
      state.masked = Boolean(maskDefaultInput.checked);
      render();
    });
  }
  if (landUseEnabledInput) {
    state.landUseEnabled = Boolean(landUseEnabledInput.checked);
    landUseEnabledInput.addEventListener('change', () => {
      state.landUseEnabled = Boolean(landUseEnabledInput.checked);
    });
  }

  if (xlsxStatus) xlsxStatus.hidden = true;
  if (startButton) startButton.addEventListener('click', () => startBatch());
  if (cancelButton) {
    cancelButton.disabled = true;
    cancelButton.addEventListener('click', () => {
      if (state.controller) state.controller.abort();
    });
  }

  const renderDefaultTemplate = async () => {
    if (!xlsxOutput) return;
    try {
      const workbook = await readWorkbook(defaultTemplate);
      if (state.templateSource !== 'default') return;
      renderSheetNames(xlsxOutput, getSheetNames(workbook), strings.xlsxDefaultLoaded);
    } catch (error) {
      if (state.templateSource !== 'default') return;
      xlsxOutput.replaceChildren();
      const status = document.createElement('div');
      status.className = 'status error';
      xlsxOutput.append(status);
      showError(status, error);
    }
  };

  if (xlsxDefaultButton) {
    xlsxDefaultButton.addEventListener('click', () => {
      state.templateBytes = defaultTemplate;
      state.templateSource = 'default';
      if (xlsxInput) xlsxInput.value = '';
      renderDefaultTemplate();
      render();
    });
  }

  // 기본 양식의 시트를 먼저 보여 준다.
  renderDefaultTemplate();
  render();
}
