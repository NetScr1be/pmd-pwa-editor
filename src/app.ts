/**
 * @module @pdm-tools/pwa-editor/app
 *
 * Offline-first Portable Markdown PWA Editor (`REQ-PWA-01`).
 * Initializes `AuthSlot` with `NoOpAuthProvider`, registers `./sw.js`,
 * and provides Author / Basic Preview / Raw Container / Diagnostic modes.
 */

import {
  createAlphaAuthSlot,
  createLogger,
  parseDocument,
  serializeDocument,
  updateBodySection,
  updateMetaSection,
  type PmdDocument,
  type PmdParseError,
  type PmdWarningCode,
} from '@pdm-tools/core';
import { renderPwaShadowPreview } from './render/Preview.js';
import {
  loadRecoverySnapshot,
  openLocalPmdFile,
  saveOrDownloadPmdFile,
  saveRecoverySnapshot,
  type FileSystemFileHandleLike,
} from './storage/local.js';

type EditorMode = 'author' | 'preview' | 'raw';

const STARTER_PMD = [
  '%PMD-0.1',
  '%PMD:meta',
  'title: Untitled Portable Markdown',
  'lang: en',
  '%PMD:body',
  '# Untitled Portable Markdown',
  '',
  'Edit this `.pmd` document offline. Any untouched sections remain preserved byte-for-byte.',
  '%PMD:end',
  '',
].join('\n');

const logger = createLogger('pwa-editor', 'v0.1.0-alpha');
const authSlot = createAlphaAuthSlot();

interface AppState {
  fileName: string;
  rawText: string;
  parsedDoc: PmdDocument | null;
  parseError: PmdParseError | null;
  warnings: readonly PmdWarningCode[];
  mode: EditorMode;
  authLabel: string;
  fileHandle?: FileSystemFileHandleLike;
}

const state: AppState = {
  fileName: 'document.pmd',
  rawText: STARTER_PMD,
  parsedDoc: null,
  parseError: null,
  warnings: [],
  mode: 'author',
  authLabel: 'Alpha Local (NoOpAuth)',
};

function applyParsedText(rawText: string, fileName: string, handle?: FileSystemFileHandleLike): void {
  state.fileName = fileName;
  state.rawText = rawText;
  state.fileHandle = handle;
  state.warnings = [];

  const parsed = parseDocument(rawText);
  if (parsed.ok) {
    state.parsedDoc = parsed.value;
    state.parseError = null;
  } else {
    state.parsedDoc = null;
    state.parseError = parsed.error;
    state.mode = 'raw';
    logger.warn(`Read-Only Diagnostic Mode triggered: ${parsed.error.code}`);
  }
}

async function persistSnapshot(): Promise<void> {
  await saveRecoverySnapshot({
    fileName: state.fileName,
    content: state.rawText,
    updatedAt: new Date().toISOString(),
  });
}

async function commitTransition(nextDoc: PmdDocument, nextWarnings: readonly PmdWarningCode[]): Promise<void> {
  const serialized = await serializeDocument(nextDoc);
  if (!serialized.ok) {
    logger.error(`Serialization failed: ${serialized.error.code}`);
    return;
  }
  state.parsedDoc = nextDoc;
  state.warnings = nextWarnings;
  state.rawText = serialized.value;
  await persistSnapshot();
  renderPills();
}

function renderPills(): void {
  const pillsEl = document.querySelector<HTMLElement>('.pmd-pwa-pills');
  if (!pillsEl) return;
  pillsEl.replaceChildren();

  const authPill = document.createElement('span');
  authPill.className = 'pmd-pill';
  authPill.textContent = state.authLabel;
  pillsEl.appendChild(authPill);

  if (state.parsedDoc?.sections.some((s) => s.isOpaqueAlpha)) {
    const preserved = document.createElement('span');
    preserved.className = 'pmd-pill';
    preserved.textContent = 'Preserved (Read-Only in Alpha)';
    pillsEl.appendChild(preserved);
  }
  if (state.warnings.includes('STALE_LAYOUT_UNRECOMPUTED')) {
    const stale = document.createElement('span');
    stale.className = 'pmd-pill pmd-pill-warn';
    stale.textContent = 'Stale Layout';
    pillsEl.appendChild(stale);
  }
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;
  root.replaceChildren();

  const hiddenInput = document.createElement('input');
  hiddenInput.type = 'file';
  hiddenInput.accept = '.pmd,text/plain';
  hiddenInput.className = 'pmd-hidden-input';
  root.appendChild(hiddenInput);

  const header = document.createElement('header');
  header.className = 'pmd-pwa-header';

  const brand = document.createElement('div');
  brand.className = 'pmd-pwa-brand';
  brand.textContent = `PDM-Tools — ${state.fileName}`;
  header.appendChild(brand);

  const actions = document.createElement('div');
  actions.className = 'pmd-pwa-actions';

  const openBtn = document.createElement('button');
  openBtn.textContent = 'Open .pmd';
  openBtn.addEventListener('click', async () => {
    const file = await openLocalPmdFile(hiddenInput);
    if (!file) return;
    applyParsedText(file.content, file.fileName, file.handle);
    await persistSnapshot();
    render();
  });

  const exportBtn = document.createElement('button');
  exportBtn.textContent = 'Export .pmd';
  exportBtn.className = 'is-primary';
  exportBtn.disabled = state.parseError !== null;
  exportBtn.addEventListener('click', async () => {
    if (state.parseError) return;
    await saveOrDownloadPmdFile(state.fileName, state.rawText, state.fileHandle);
    logger.info(`Exported ${state.fileName}`);
  });

  actions.append(openBtn, exportBtn);

  const modes = document.createElement('div');
  modes.className = 'pmd-pwa-modes';
  const modeItems: Array<{ id: EditorMode; label: string }> = [
    { id: 'author', label: 'Author' },
    { id: 'preview', label: 'Basic Preview' },
    { id: 'raw', label: 'Raw Container' },
  ];
  for (const item of modeItems) {
    const btn = document.createElement('button');
    btn.textContent = item.label;
    btn.className = state.mode === item.id ? 'is-active' : '';
    btn.disabled = state.parseError !== null && item.id !== 'raw';
    btn.addEventListener('click', () => {
      state.mode = item.id;
      render();
    });
    modes.appendChild(btn);
  }

  const pills = document.createElement('div');
  pills.className = 'pmd-pwa-pills';
  header.append(actions, modes, pills);
  root.appendChild(header);
  renderPills();

  if (state.parseError) {
    const banner = document.createElement('div');
    banner.className = 'pmd-diagnostic-banner';
    const lineStr = state.parseError.line ? ` (line ${state.parseError.line})` : '';
    const title = document.createElement('strong');
    title.textContent = `Read-Only Diagnostic Mode — ${state.parseError.code}${lineStr}`;
    const msg = document.createElement('p');
    msg.textContent = state.parseError.message;
    banner.append(title, msg);
    root.appendChild(banner);
  }

  const workspace = document.createElement('main');
  workspace.className = 'pmd-workspace';
  root.appendChild(workspace);

  if (!state.parsedDoc || state.mode === 'raw') {
    const pre = document.createElement('pre');
    pre.className = 'pmd-raw-view';
    pre.textContent = state.rawText;
    workspace.appendChild(pre);
    return;
  }

  if (state.mode === 'preview') {
    const host = document.createElement('div');
    host.className = 'pmd-preview-host';
    renderPwaShadowPreview(host, state.parsedDoc, state.warnings);
    workspace.appendChild(host);
    return;
  }

  // Author Mode
  const metaGrid = document.createElement('div');
  metaGrid.className = 'pmd-meta-grid';
  const metaEntries = state.parsedDoc.sections.find((s) => s.kind === 'meta')?.metaEntries ?? [];
  for (const key of ['title', 'date', 'lang', 'subject']) {
    const wrap = document.createElement('div');
    wrap.className = 'pmd-meta-field';
    const label = document.createElement('label');
    label.textContent = key;
    const input = document.createElement('input');
    input.type = 'text';
    input.value = metaEntries.find((e) => e.key === key)?.value ?? '';
    input.addEventListener('change', () => {
      if (!state.parsedDoc) return;
      const currentMeta = state.parsedDoc.sections.find((s) => s.kind === 'meta')?.metaEntries ?? [];
      const trimmed = input.value.trim();
      const filtered = currentMeta.filter((e) => e.key !== key);
      const nextEntries = trimmed.length > 0 ? [...filtered, { key, value: trimmed }] : filtered;
      const res = updateMetaSection(state.parsedDoc, nextEntries);
      if (res.ok) {
        void commitTransition(res.value.document, res.value.warnings);
      }
    });
    wrap.append(label, input);
    metaGrid.appendChild(wrap);
  }

  const bodySection = state.parsedDoc.sections.find((s) => s.kind === 'body');
  const textarea = document.createElement('textarea');
  textarea.className = 'pmd-body-editor';
  textarea.setAttribute('aria-label', 'Portable Markdown body');
  textarea.value = typeof bodySection?.parsedData === 'string' ? bodySection.parsedData : '';
  textarea.addEventListener('input', () => {
    if (!state.parsedDoc) return;
    const normalized = textarea.value.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
    const res = updateBodySection(state.parsedDoc, normalized);
    if (res.ok) {
      void commitTransition(res.value.document, res.value.warnings);
    }
  });

  workspace.append(metaGrid, textarea);
}

async function bootstrap(): Promise<void> {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('./sw.js');
    } catch (err) {
      logger.warn(`Service worker registration failed: ${String(err)}`);
    }
  }

  const identity = await authSlot.identityProvider.getIdentity();
  state.authLabel = identity.authenticated ? 'Authenticated' : `Alpha Local (${identity.mode})`;

  const snapshot = await loadRecoverySnapshot();
  if (snapshot) {
    applyParsedText(snapshot.content, snapshot.fileName);
  } else {
    applyParsedText(STARTER_PMD, 'document.pmd');
  }

  render();
  logger.info('PWA editor initialized');
}

void bootstrap();
