/**
 * @module @pmd-tools/pwa-editor/app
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
} from '@pmd-tools/core';
import { renderPwaShadowPreview } from './render/Preview.js';
import {
  loadRecoverySnapshot,
  openLocalPmdFile,
  saveOrDownloadPmdFile,
  saveRecoverySnapshot,
  type FileSystemFileHandleLike,
} from './storage/local.js';

type EditorMode = 'author' | 'preview' | 'raw';

const STARTER_FILE_NAME = 'pmd-protocol-tour.pmd';

const STARTER_PMD = [
  "%PMD-0.1",
  "%PMD:meta",
  "title: PMD-Tools — Portable Markdown 0.1 Protocol Tour",
  "date: 2026-12-14",
  "lang: en",
  "subject: Self-contained Portable Markdown container specification and live test document",
  "%PMD:body",
  "# Welcome to PMD-Tools (Portable Markdown 0.1)",
  "",
  "**PMD-Tools** is an offline-first editor and viewer for **Portable Markdown (`.pmd`)** — a single-file, UTF-8/LF container format that bundles structured metadata, Markdown prose, scoped CSS styles, embedded assets, layout snapshots, forms, comments, and cryptographic signatures with **byte-for-byte round-trip preservation**.",
  "",
  "> **Try the Editor Modes Above:**",
  "> - **Author:** Edit metadata fields (`title`, `date`, `lang`, `subject`) and Markdown body prose.",
  "> - **Basic Preview:** View sanitized HTML + `%PMD:style` rendered inside an isolated Shadow DOM.",
  "> - **Raw Container:** Inspect the exact `.pmd` multipart envelope and see untouched sections preserved byte-for-byte.",
  "",
  "---",
  "",
  "## Complete PMD 0.1 Protocol Anatomy",
  "",
  "Every section below is live inside this very document (switch to **Raw Container** to inspect them):",
  "",
  "| Order | Section Directive | Purpose & Behavior in PMD 0.1 |",
  "| :--- | :--- | :--- |",
  "| 0 | `%PMD-0.1` | **Magic Header:** Identifies the file as a UTF-8, LF-only Portable Markdown 0.1 container (no BOM or CRLF allowed). |",
  "| 1 | `%PMD:meta` | **Document Metadata:** Ordered `key: value` header entries (`title`, `date`, `lang`, `subject`, or custom keys) synchronized with the top bar. |",
  "| 2 | `%PMD:body` | **Markdown Content:** Primary CommonMark/GFM prose. Any literal line starting with `%PMD:` inside body text is escaped as `\\%PMD:`. |",
  "| 3 | `%PMD:style` | **Scoped Stylesheet:** CSS rules applied exclusively inside the Shadow DOM preview (`@font-face` and layout rules without leaking to the host app). |",
  "| 4 | `%PMD:asset <id> <mime> <enc>` | **Embedded Assets:** Self-contained `utf8` or `base64` payloads (such as inline SVGs, images, or fonts) referenced by `asset:<id>`. |",
  "| 5 | `%PMD:layout` | **Precomputed Layout:** Opaque pagination/geometry snapshot preserved byte-for-byte; editing `meta` or `body` triggers a `Stale Layout` badge. |",
  "| 6 | `%PMD:form` | **Interactive Form Schema:** Structured field definitions and responses carried inside the document and preserved untouched in Alpha. |",
  "| 7 | `%PMD:comments` | **Embedded Annotations:** Threaded review notes and anchor ranges stored alongside the document without external sidecar files. |",
  "| 8 | `%PMD:signature` | **Cryptographic Signature:** Integrity and authorship attestation block verified prior to closing the container. |",
  "| 9 | `%PMD:end` | **End Marker:** Mandatory terminal boundary followed by a single LF newline; no bytes may appear after `%PMD:end`. |",
  "",
  "---",
  "",
  "## Markdown & Escaping Verification",
  "",
  "1. **Inline Formatting:** Supports **bold**, *italic*, ~~strikethrough~~, `inline_code()`, and links like [NetScr1be/PMD-Tools](https://github.com/NetScr1be/PMD-Tools).",
  "2. **Directive Escaping:** Lines beginning with `%PMD:` inside fenced code blocks or prose are escaped with a leading backslash so they never split container sections:",
  "",
  "```text",
  "\\%PMD-0.1",
  "\\%PMD:meta",
  "title: Escaped Directive Example",
  "\\%PMD:end",
  "```",
  "",
  "- [x] Parsed all 9 canonical PMD 0.1 container sections",
  "- [x] Preserved opaque Alpha sections (`layout`, `form`, `comments`, `signature`) byte-for-byte",
  "- [ ] Edit a word in **Author** mode and watch the `Stale Layout` pill appear automatically",
  "%PMD:style",
  ":host {",
  "  font-family: system-ui, -apple-system, sans-serif;",
  "  line-height: 1.65;",
  "  color: #1e293b;",
  "}",
  "h1, h2 {",
  "  color: #0f172a;",
  "  border-bottom: 1px solid #e2e8f0;",
  "  padding-bottom: 0.3em;",
  "}",
  "blockquote {",
  "  border-left: 4px solid #2563eb;",
  "  background: #eff6ff;",
  "  padding: 0.65rem 1rem;",
  "  margin: 1rem 0;",
  "  border-radius: 0 6px 6px 0;",
  "}",
  "table {",
  "  border-collapse: collapse;",
  "  width: 100%;",
  "  margin: 1rem 0;",
  "  font-size: 0.92rem;",
  "}",
  "th, td {",
  "  border: 1px solid #cbd5e1;",
  "  padding: 0.5rem 0.75rem;",
  "  text-align: left;",
  "}",
  "th {",
  "  background: #f8fafc;",
  "}",
  "%PMD:asset badge-pmd image/svg+xml utf8",
  "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"140\" height=\"28\" viewBox=\"0 0 140 28\"><rect width=\"140\" height=\"28\" rx=\"6\" fill=\"#2563eb\"/><text x=\"70\" y=\"18\" font-family=\"sans-serif\" font-size=\"12\" font-weight=\"bold\" fill=\"#ffffff\" text-anchor=\"middle\">PMD 0.1 VERIFIED</text></svg>",
  "%PMD:layout",
  "{\"engine\":\"pmd-layout-0.1\",\"pageSize\":\"A4\",\"pages\":1,\"checksum\":\"preserved-opaque-sample\"}",
  "%PMD:form",
  "{\"schemaVersion\":\"0.1\",\"fields\":[{\"id\":\"reviewer_ack\",\"type\":\"boolean\",\"label\":\"Protocol verified\",\"value\":true}]}",
  "%PMD:comments",
  "[{\"id\":\"c-01\",\"author\":\"system\",\"body\":\"Opaque sections remain untouched byte-for-byte during Author edits.\"}]",
  "%PMD:signature",
  "alg=ed25519; keyId=alpha-demo; sig=PRESERVED_OPAQUE_ALPHA_SIGNATURE_PLACEHOLDER",
  "%PMD:end",
  "",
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
  fileName: STARTER_FILE_NAME,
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
  brand.textContent = `PMD-Tools — ${state.fileName}`;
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
    applyParsedText(STARTER_PMD, STARTER_FILE_NAME);
  }

  render();
  logger.info('PWA editor initialized');
}

void bootstrap();
