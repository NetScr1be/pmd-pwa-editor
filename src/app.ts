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
  getBodyFormulaMismatches,
  parseDocument,
  recalculateBodyText,
  serializeDocument,
  updateBodySection,
  updateFormSection,
  updateMetaSection,
  type PmdDocument,
  type PmdParseError,
  type PmdWarningCode,
} from '@pmd-tools/core';
import { renderPwaShadowPreview } from './render/Preview.js';
import {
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
  "![Portable Markdown 0.1 Container Architecture](asset:hero-banner)",
  "",
  "![PMD 0.1 Verified](asset:badge-pmd)",
  "",
  "# Portable Markdown (`PMD 0.1`) in Action {.hero-heading}",
  "",
  "**PMD-Tools** bundles ==metadata, Markdown prose, scoped CSS, embedded assets, layout snapshots, forms, comments, and signatures== inside a single offline-first `.pmd` file with **byte-for-byte round-trip preservation**.",
  "",
  "> **Try the Three Editor Modes Above:**",
  "> - **Author:** Edit metadata fields (`title`, `date`, `lang`, `subject`) and Markdown body prose.",
  "> - **Basic Preview:** View isolated Shadow DOM styling, inline `asset:<id>` vector graphics, and preserved section cards below.",
  "> - **Raw Container:** Inspect the exact `.pmd` multipart envelope and verify untouched byte-for-byte preservation.",
  "",
  "---",
  "",
  "## Complete PMD 0.1 Protocol Anatomy",
  "",
  "| Order | Section Directive | Purpose & Behavior in PMD 0.1 |",
  "| :--- | :--- | :--- |",
  "| 0 | `%PMD-0.1` | **Magic Header:** Identifies the file as a UTF-8, LF-only Portable Markdown 0.1 container (no BOM or CRLF allowed). |",
  "| 1 | `%PMD:meta` | **Document Metadata:** Ordered `key: value` header entries (`title`, `date`, `lang`, `subject`, or custom keys) synchronized with the top bar. |",
  "| 2 | `%PMD:body` | **Markdown Content:** Primary CommonMark/GFM prose with `{.class}` attributes, `==highlights==`, `asset:<id>` embeds, and `\\%PMD:` escaping. |",
  "| 3 | `%PMD:style` | **Scoped Stylesheet:** CSS rules applied exclusively inside the Shadow DOM preview without leaking to the host app. |",
  "| 4 | `%PMD:asset <id> <mime> <enc>` | **Embedded Assets:** Self-contained `utf8` or `base64` payloads (like the SVG banner & badge above) referenced via `asset:<id>`. |",
  "| 5 | `%PMD:layout` | **Precomputed Layout:** Opaque pagination snapshot preserved byte-for-byte; editing `meta` or `body` triggers a `Stale Layout` badge. |",
  "| 6 | `%PMD:form` | **Interactive Form Schema:** Structured field definitions and responses carried inside the document and preserved untouched in Alpha. |",
  "| 7 | `%PMD:comments` | **Embedded Annotations:** Threaded review notes and anchor ranges stored alongside the document without external sidecar files. |",
  "| 8 | `%PMD:signature` | **Cryptographic Signature:** Integrity and authorship attestation block verified prior to closing the container. |",
  "| 9 | `%PMD:end` | **End Marker:** Mandatory terminal boundary followed by a single LF newline; no bytes may appear after `%PMD:end`. |",
  "",
  "---",
  "",
  "## Directive Escaping & Round-Trip Checks",
  "",
  "Lines starting with `%PMD:` inside fenced code blocks or prose are escaped with a leading backslash (`\\%PMD:`) so they never split container sections:",
  "",
  "```text",
  "\\%PMD-0.1",
  "\\%PMD:meta",
  "title: Escaped Directive Example",
  "\\%PMD:end",
  "```",
  "",
  "- [x] Parsed all 9 canonical PMD 0.1 container sections",
  "- [x] Rendered embedded `utf8` SVG assets (`hero-banner` & `badge-pmd`) via `asset:<id>`",
  "- [ ] Edit any word in **Author** mode to see the `Stale Layout` pill trigger automatically",
  "%PMD:style",
  ".pmd-preview-root {",
  "  font-family: system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif;",
  "  line-height: 1.65;",
  "  color: #1e293b;",
  "}",
  ".pmd-meta-card {",
  "  background: linear-gradient(135deg, #eff6ff 0%, #f8fafc 100%);",
  "  border: 1px solid #bfdbfe;",
  "  border-left: 5px solid #2563eb;",
  "  box-shadow: 0 4px 12px rgba(37, 99, 235, 0.08);",
  "}",
  ".hero-heading {",
  "  font-size: 1.65rem;",
  "  color: #0f172a;",
  "  border-bottom: 2px solid #2563eb;",
  "  padding-bottom: 0.35em;",
  "}",
  "h2 {",
  "  color: #1e3a8a;",
  "  border-bottom: 1px solid #dbeafe;",
  "  padding-bottom: 0.3em;",
  "}",
  "blockquote {",
  "  border-left: 4px solid #2563eb;",
  "  background: linear-gradient(90deg, #eff6ff 0%, #f8fafc 100%);",
  "  padding: 0.8rem 1.1rem;",
  "  margin: 1.1rem 0;",
  "  border-radius: 0 8px 8px 0;",
  "  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.04);",
  "}",
  "table {",
  "  border-collapse: collapse;",
  "  width: 100%;",
  "  margin: 1rem 0;",
  "  font-size: 0.92rem;",
  "  border-radius: 8px;",
  "  overflow: hidden;",
  "}",
  "th {",
  "  background: #1e3a8a;",
  "  color: #ffffff;",
  "  font-weight: 600;",
  "}",
  "th, td {",
  "  border: 1px solid #cbd5e1;",
  "  padding: 0.55rem 0.8rem;",
  "  text-align: left;",
  "}",
  "tr:nth-child(even) td {",
  "  background: #f8fafc;",
  "}",
  "mark {",
  "  background: #fef08a;",
  "  color: #713f12;",
  "  padding: 1px 5px;",
  "  border-radius: 4px;",
  "}",
  "%PMD:asset hero-banner image/svg+xml utf8",
  "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"760\" height=\"148\" viewBox=\"0 0 760 148\"><defs><linearGradient id=\"bg\" x1=\"0%\" y1=\"0%\" x2=\"100%\" y2=\"100%\"><stop offset=\"0%\" stop-color=\"#0f172a\"/><stop offset=\"55%\" stop-color=\"#1e3a8a\"/><stop offset=\"100%\" stop-color=\"#2563eb\"/></linearGradient></defs><rect width=\"760\" height=\"148\" rx=\"12\" fill=\"url(#bg)\"/><text x=\"28\" y=\"42\" font-family=\"sans-serif\" font-size=\"18\" font-weight=\"bold\" fill=\"#ffffff\">PORTABLE MARKDOWN (PMD 0.1) CONTAINER</text><text x=\"28\" y=\"64\" font-family=\"sans-serif\" font-size=\"12\" fill=\"#bfdbfe\">Single-file UTF-8/LF envelope with scoped CSS, embedded assets, and byte-for-byte preservation</text><g font-family=\"monospace\" font-size=\"11\" font-weight=\"bold\"><rect x=\"28\" y=\"84\" width=\"74\" height=\"24\" rx=\"5\" fill=\"#3b82f6\"/><text x=\"65\" y=\"100\" fill=\"#fff\" text-anchor=\"middle\">:meta</text><rect x=\"110\" y=\"84\" width=\"74\" height=\"24\" rx=\"5\" fill=\"#3b82f6\"/><text x=\"147\" y=\"100\" fill=\"#fff\" text-anchor=\"middle\">:body</text><rect x=\"192\" y=\"84\" width=\"80\" height=\"24\" rx=\"5\" fill=\"#0ea5e9\"/><text x=\"232\" y=\"100\" fill=\"#fff\" text-anchor=\"middle\">:style</text><rect x=\"280\" y=\"84\" width=\"80\" height=\"24\" rx=\"5\" fill=\"#10b981\"/><text x=\"320\" y=\"100\" fill=\"#fff\" text-anchor=\"middle\">:asset</text><rect x=\"368\" y=\"84\" width=\"86\" height=\"24\" rx=\"5\" fill=\"#f59e0b\"/><text x=\"411\" y=\"100\" fill=\"#0f172a\" text-anchor=\"middle\">:layout</text><rect x=\"462\" y=\"84\" width=\"74\" height=\"24\" rx=\"5\" fill=\"#f59e0b\"/><text x=\"499\" y=\"100\" fill=\"#0f172a\" text-anchor=\"middle\">:form</text><rect x=\"544\" y=\"84\" width=\"94\" height=\"24\" rx=\"5\" fill=\"#f59e0b\"/><text x=\"591\" y=\"100\" fill=\"#0f172a\" text-anchor=\"middle\">:comments</text><rect x=\"646\" y=\"84\" width=\"92\" height=\"24\" rx=\"5\" fill=\"#f59e0b\"/><text x=\"692\" y=\"100\" fill=\"#0f172a\" text-anchor=\"middle\">:signature</text></g><text x=\"28\" y=\"130\" font-family=\"sans-serif\" font-size=\"11\" fill=\"#93c5fd\">Blue/Green: Active in Shadow DOM Preview  |  Amber: Preserved Byte-for-Byte in Alpha</text></svg>",
  "%PMD:asset badge-pmd image/svg+xml utf8",
  "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"168\" height=\"28\" viewBox=\"0 0 168 28\"><rect width=\"168\" height=\"28\" rx=\"6\" fill=\"#059669\"/><text x=\"84\" y=\"18\" font-family=\"sans-serif\" font-size=\"12\" font-weight=\"bold\" fill=\"#ffffff\" text-anchor=\"middle\">✓ ALL 9 SECTIONS LIVE</text></svg>",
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

// __PWA_VERSION__ is injected at build time from package.json (build.mjs)
// rather than hardcoded here, so this never goes stale across real releases
// the way the Obsidian plugin's own hardcoded version string did.
declare const __PWA_VERSION__: string;
const logger = createLogger('pwa-editor', `v${__PWA_VERSION__}`);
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
  // Update state synchronously, before the `await` below, so a mode switch
  // that happens in the gap always reads the edited document (same race the
  // Obsidian plugin had: switching Author -> Preview -> Author right after
  // typing could render from the pre-edit document if this was delayed
  // until after `serializeDocument` resolved).
  state.parsedDoc = nextDoc;
  state.warnings = nextWarnings;
  renderPills();

  const serialized = await serializeDocument(nextDoc);
  if (!serialized.ok) {
    logger.error(`Serialization failed: ${serialized.error.code}`);
    return;
  }
  state.rawText = serialized.value;
  await persistSnapshot();
}

/**
 * Writes one `:field`/`:check`/`:choice` edit from Basic Preview into
 * `%PMD:form` (SPEC.md section 2.3: "Filling in a form changes the form
 * section and nothing else"), merging it with whatever answers are already
 * there rather than replacing the whole section.
 */
function commitFieldChange(name: string, value: string): void {
  if (!state.parsedDoc) return;
  const formSection = state.parsedDoc.sections.find((s) => s.kind === 'form');
  const rawAnswers = formSection?.parsedData;
  const currentAnswers: Record<string, string> =
    rawAnswers && typeof rawAnswers === 'object' && !Array.isArray(rawAnswers)
      ? { ...(rawAnswers as Readonly<Record<string, string>>) }
      : {};
  currentAnswers[name] = value;

  const res = updateFormSection(state.parsedDoc, currentAnswers);
  if (res.ok) {
    void commitTransition(res.value.document, res.value.warnings);
  } else {
    logger.error(`Form field commit rejected: ${res.error.code}`);
  }
}

function currentBodyText(): string {
  const body = state.parsedDoc?.sections.find((s) => s.kind === 'body')?.parsedData;
  return typeof body === 'string' ? body : '';
}

/**
 * The offer to recalculate out-of-date table values, or null when pressing it
 * would change nothing. A circular formula still gets the button: pressing it
 * explains the problem. No count is given, because fixing one value can put
 * the ones that depend on it out of date.
 */
function buildRecalculateBanner(): HTMLElement | null {
  const bodyText = currentBodyText();
  if (getBodyFormulaMismatches(bodyText).length === 0) return null;
  const recalculated = recalculateBodyText(bodyText);
  if (recalculated.ok && recalculated.value === bodyText) return null;

  const banner = document.createElement('div');
  banner.className = 'pmd-recalculate-banner';
  banner.setAttribute('role', 'status');
  const message = document.createElement('span');
  message.textContent = 'Some calculated values in this document are out of date.';
  const button = document.createElement('button');
  button.className = 'is-primary';
  button.textContent = 'Recalculate';
  button.addEventListener('click', () => {
    if (!recalculated.ok) {
      message.textContent = "These formulas refer to each other, so they can't be calculated. Nothing was changed.";
      return;
    }
    if (!state.parsedDoc) return;
    const res = updateBodySection(state.parsedDoc, recalculated.value);
    if (!res.ok) {
      logger.error(`Recalculate commit rejected: ${res.error.code}`);
      return;
    }
    void commitTransition(res.value.document, res.value.warnings);
    renderKeepingScroll();
  });
  banner.append(message, button);
  return banner;
}

/** Draws the page again without sending the reader back to the top of the preview. */
function renderKeepingScroll(): void {
  const scrollTop = document.querySelector('.pmd-preview-host')?.scrollTop ?? 0;
  render();
  const host = document.querySelector('.pmd-preview-host');
  if (host) host.scrollTop = scrollTop;
}

/**
 * Updates the diagnostic banner, the mode tabs' disabled state, and the
 * Export button's disabled state in place, without a full `render()` (same
 * fix as the Obsidian plugin: Raw Container's live re-parse on every
 * keystroke updated `state.parseError` correctly, but these only being
 * drawn once per full `render()` left a stale banner/disabled controls even
 * after the document became valid again).
 */
function refreshDiagnosticChrome(): void {
  const bannerHost = document.querySelector<HTMLElement>('.pmd-diagnostic-banner-host');
  if (bannerHost) {
    bannerHost.replaceChildren();
    if (state.parseError) {
      const banner = document.createElement('div');
      banner.className = 'pmd-diagnostic-banner';
      const lineStr = state.parseError.line ? ` (line ${state.parseError.line})` : '';
      const title = document.createElement('strong');
      title.textContent = `Read-Only Diagnostic Mode — ${state.parseError.code}${lineStr}`;
      const msg = document.createElement('p');
      msg.textContent = state.parseError.message;
      banner.append(title, msg);
      bannerHost.appendChild(banner);
    }
  }
  document.querySelectorAll<HTMLButtonElement>('.pmd-pwa-modes button').forEach((btn) => {
    btn.disabled = state.parseError !== null && btn.dataset.modeId !== 'raw';
  });
  const exportBtn = document.querySelector<HTMLButtonElement>('[data-role="export"]');
  if (exportBtn) {
    exportBtn.disabled = state.parseError !== null;
  }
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
  exportBtn.dataset.role = 'export';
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
    btn.dataset.modeId = item.id;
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

  root.appendChild(document.createElement('div')).className = 'pmd-diagnostic-banner-host';
  refreshDiagnosticChrome();

  const workspace = document.createElement('main');
  workspace.className = 'pmd-workspace';
  root.appendChild(workspace);

  if (!state.parsedDoc || state.mode === 'raw') {
    // A real editable view, not a read-only dump (same fix as the Obsidian
    // plugin's Raw Container: pasting a complete container copied from
    // SPEC.md needs somewhere to actually load it).
    const wrap = document.createElement('div');
    wrap.className = 'pmd-raw-pane';
    const textarea = document.createElement('textarea');
    textarea.className = 'pmd-raw-view';
    textarea.setAttribute('aria-label', 'Raw Portable Markdown container');
    textarea.value = state.rawText;
    const errorEl = document.createElement('div');
    errorEl.className = 'pmd-body-edit-error';
    if (state.parseError) {
      const lineLabel = state.parseError.line ? ` (line ${state.parseError.line})` : '';
      errorEl.textContent = `${state.parseError.code}${lineLabel}: ${state.parseError.message}`;
    }
    textarea.addEventListener('input', () => {
      const normalized = textarea.value.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
      state.rawText = normalized;
      const parsed = parseDocument(normalized);
      if (parsed.ok) {
        state.parsedDoc = parsed.value;
        state.parseError = null;
        state.warnings = [];
        errorEl.textContent = '';
        void persistSnapshot();
      } else {
        state.parsedDoc = null;
        state.parseError = parsed.error;
        const lineLabel = parsed.error.line ? ` (line ${parsed.error.line})` : '';
        errorEl.textContent = `${parsed.error.code}${lineLabel}: ${parsed.error.message}`;
      }
      renderPills();
      refreshDiagnosticChrome();
    });
    wrap.append(textarea, errorEl);
    workspace.appendChild(wrap);
    return;
  }

  if (state.mode === 'preview') {
    const recalculateBanner = buildRecalculateBanner();
    if (recalculateBanner) workspace.appendChild(recalculateBanner);
    const host = document.createElement('div');
    host.className = 'pmd-preview-host';
    renderPwaShadowPreview(host, state.parsedDoc, state.warnings, commitFieldChange);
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

  const bodyLabel = document.createElement('label');
  bodyLabel.className = 'pmd-body-label';
  bodyLabel.textContent =
    'Body (%PMD:body content only -- raw container markers are not written here; see Raw Container)';

  const bodySection = state.parsedDoc.sections.find((s) => s.kind === 'body');
  const textarea = document.createElement('textarea');
  textarea.className = 'pmd-body-editor';
  textarea.setAttribute('aria-label', 'Portable Markdown body');
  textarea.value = typeof bodySection?.parsedData === 'string' ? bodySection.parsedData : '';
  const bodyErrorEl = document.createElement('div');
  bodyErrorEl.className = 'pmd-body-edit-error';
  textarea.addEventListener('input', () => {
    if (!state.parsedDoc) return;
    const normalized = textarea.value.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
    const res = updateBodySection(state.parsedDoc, normalized);
    if (res.ok) {
      bodyErrorEl.textContent = '';
      void commitTransition(res.value.document, res.value.warnings);
    } else {
      // Not committed -- the textarea still shows what was typed, but it
      // won't be saved or survive a mode switch until this is fixed (same
      // fix as the Obsidian plugin: the rejection used to be silent, so a
      // stray unescaped "%PMD:" line looked like edits randomly reverting).
      bodyErrorEl.textContent = `Not saved: ${res.error.message}`;
    }
  });

  workspace.append(metaGrid, bodyLabel, textarea, bodyErrorEl);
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

  // Every reload opens on the tour doc, full stop -- a saved IndexedDB
  // snapshot used to win here automatically, which meant a plain reload
  // silently kept restoring whatever you'd typed in a previous visit
  // instead of starting over (confirmed: a hard refresh doesn't clear
  // IndexedDB, so it never actually "started fresh" the way a reload
  // normally implies). This is the public demo/outreach entry point --
  // a surprising "why am I seeing my old test content" is worse here
  // than losing unsaved edits on an unintentional reload.
  applyParsedText(STARTER_PMD, STARTER_FILE_NAME);

  render();
  logger.info('PWA editor initialized');
}

void bootstrap();
