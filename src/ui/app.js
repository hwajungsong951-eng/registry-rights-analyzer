// DOM 어댑터 겸 최소 화면 (P0/P1)
import templateBase64 from '../../template_blank.xlsx';
import { strings } from './strings.js';
import { readPdfFirstPage, ensurePdfWorker } from '../pdf/adapter.js';
import { pdfWorkerSource } from '../pdf/worker-source.js';
import { offlineBinaryDataFactoryClass } from '../pdf/offline-assets.js';
import { readWorkbook, getSheetNames } from '../excel/reader.js';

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

function renderPdfResult(linesEl, statusEl, pages, lines) {
  statusEl.textContent = strings.pdfLoaded(pages);
  statusEl.classList.remove('error');
  linesEl.hidden = false;
  linesEl.textContent = lines.length ? lines.join('\n') : strings.pdfEmpty;
}

async function handlePdfFile(file, statusEl, linesEl) {
  if (!file) return;
  statusEl.textContent = strings.pdfLoading;
  statusEl.classList.remove('error');
  linesEl.hidden = true;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    const { pages, firstPageLines } = await readPdfFirstPage(data, {
      BinaryDataFactory: offlineBinaryDataFactoryClass,
    });
    renderPdfResult(linesEl, statusEl, pages, firstPageLines);
  } catch (error) {
    linesEl.hidden = true;
    showError(statusEl, error);
  }
}

async function handleXlsxFile(file, container) {
  if (!file) return;
  container.textContent = strings.xlsxLoading;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    const workbook = await readWorkbook(data);
    renderSheetNames(container, getSheetNames(workbook), strings.xlsxUserLoaded);
  } catch (error) {
    container.replaceChildren();
    const el = document.createElement('div');
    el.className = 'status error';
    container.append(el);
    showError(el, error);
  }
}

async function loadDefaultTemplate(container) {
  try {
    const workbook = await readWorkbook(base64ToBytes(templateBase64));
    renderSheetNames(container, getSheetNames(workbook), strings.xlsxDefaultLoaded);
  } catch (error) {
    container.replaceChildren();
    const el = document.createElement('div');
    el.className = 'status error';
    container.append(el);
    showError(el, error);
  }
}

export function initApp(doc = document) {
  ensurePdfWorker(pdfWorkerSource);
  const pdfInput = doc.getElementById('pdf-input');
  const pdfStatus = doc.getElementById('pdf-status');
  const pdfOutput = doc.getElementById('pdf-output');
  const xlsxInput = doc.getElementById('xlsx-input');
  const xlsxStatus = doc.getElementById('xlsx-status');
  const xlsxOutput = doc.getElementById('xlsx-output');

  if (pdfInput) {
    pdfInput.addEventListener('change', () => {
      handlePdfFile(pdfInput.files && pdfInput.files[0], pdfStatus, pdfOutput);
    });
  }
  if (xlsxInput) {
    xlsxInput.addEventListener('change', () => {
      handleXlsxFile(xlsxInput.files && xlsxInput.files[0], xlsxOutput);
    });
  }
  if (xlsxStatus) xlsxStatus.hidden = true;
  if (xlsxOutput) loadDefaultTemplate(xlsxOutput);
}
