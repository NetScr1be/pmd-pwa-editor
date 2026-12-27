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
  getBodyProblems,
  parseDocument,
  recalculateBodyText,
  resolveAssets,
  serializeDocument,
  updateBodySection,
  updateFormSection,
  updateMetaSection,
  type PmdDocument,
  type PmdParseError,
  type PmdWarningCode,
} from '@pmd-tools/core';
import { createBodyEditor, scrollToFirstProblem } from './editor.js';
import { renderPwaShadowPreview } from './render/Preview.js';
import TOUR_PMD from './pmd-protocol-tour.pmd';
import { isSwitchOn, TOUR_SWITCHES, toggleSwitch, type TourSwitch } from './tour.js';
import {
  openLocalPmdFile,
  saveOrDownloadPmdFile,
  saveRecoverySnapshot,
  type FileSystemFileHandleLike,
} from './storage/local.js';

type EditorMode = 'author' | 'preview' | 'raw';

const TOUR_HINT = 'Take a part out, or make a mistake on purpose. Press again to undo it.';
const STARTER_FILE_NAME = 'pmd-protocol-tour.pmd';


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
  /** The tour's on/off buttons are for the tour document only. */
  isTour: boolean;
  tourNote: string;
  authLabel: string;
  fileHandle?: FileSystemFileHandleLike;
}

const state: AppState = {
  fileName: STARTER_FILE_NAME,
  rawText: TOUR_PMD,
  parsedDoc: null,
  parseError: null,
  warnings: [],
  mode: 'preview',
  isTour: true,
  tourNote: TOUR_HINT,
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
  refreshTourPanel();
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

function pressTourSwitch(item: TourSwitch): void {
  const next = toggleSwitch(state.rawText, item);
  if (next === null) return;
  const wasOn = isSwitchOn(state.rawText, item);
  applyParsedText(next, state.fileName, state.fileHandle);
  state.tourNote = wasOn ? item.offNote : item.onNote;
  void persistSnapshot();
  const rowScroll = [...document.querySelectorAll('.pmd-tour-row')].map((row) => row.scrollLeft);
  renderKeepingScroll();
  // The buttons were just redrawn: keep the pressed one in place and focused.
  document.querySelectorAll('.pmd-tour-row').forEach((row, i) => {
    row.scrollLeft = rowScroll[i] ?? 0;
  });
  [...document.querySelectorAll<HTMLElement>('.pmd-tour-switch')]
    .find((button) => button.textContent === item.label)
    ?.focus({ preventScroll: true });
  scrollPreviewTo(item);
}

/** Brings the part a switch changed into view, inside the preview only. */
function scrollPreviewTo(item: TourSwitch): void {
  const host = document.querySelector<HTMLElement>('.pmd-preview-host');
  const target = item.show && host?.shadowRoot?.querySelector(item.show);
  if (!host || !target) return;
  host.scrollTop += target.getBoundingClientRect().top - host.getBoundingClientRect().top - 16;
}

/** Redraws the tour's buttons, whose state is read from the document itself. */
function refreshTourPanel(): void {
  const host = document.querySelector<HTMLElement>('.pmd-tour-host');
  if (!host) return;
  host.replaceChildren();
  if (!state.isTour) return;

  const panel = document.createElement('section');
  panel.className = 'pmd-tour';
  panel.setAttribute('aria-label', 'Tour');
  for (const [kind, heading] of [['part', 'Parts'], ['mistake', 'Mistakes']] as const) {
    const row = document.createElement('div');
    row.className = 'pmd-tour-row';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', heading);
    const label = document.createElement('span');
    label.className = 'pmd-tour-heading';
    label.textContent = heading;
    row.appendChild(label);
    for (const item of TOUR_SWITCHES.filter((s) => s.kind === kind)) {
      const on = isSwitchOn(state.rawText, item);
      const button = document.createElement('button');
      button.className = `pmd-tour-switch pmd-tour-${kind}`;
      button.textContent = item.label;
      button.setAttribute('aria-pressed', String(on));
      button.disabled = toggleSwitch(state.rawText, item) === null;
      if (button.disabled) button.title = 'That part of the document is out, or was edited.';
      button.addEventListener('click', () => pressTourSwitch(item));
      row.appendChild(button);
    }
    if (kind === 'mistake') {
      const reset = document.createElement('button');
      reset.className = 'pmd-tour-reset';
      reset.textContent = 'Start over';
      reset.addEventListener('click', () => {
        applyParsedText(TOUR_PMD, STARTER_FILE_NAME);
        state.tourNote = TOUR_HINT;
        void persistSnapshot();
        render();
      });
      row.appendChild(reset);
    }
    panel.appendChild(row);
  }
  const note = document.createElement('p');
  note.className = 'pmd-tour-note';
  note.setAttribute('role', 'status');
  note.textContent = state.tourNote;
  panel.appendChild(note);
  host.appendChild(panel);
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
    state.isTour = false;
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

  root.appendChild(document.createElement('div')).className = 'pmd-tour-host';
  refreshTourPanel();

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
      refreshTourPanel();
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

  const editorHost = document.createElement('div');
  editorHost.className = 'pmd-body-editor';
  const problemList = document.createElement('ul');
  problemList.className = 'pmd-problem-list';
  problemList.setAttribute('aria-label', 'Problems');
  const bodyErrorEl = document.createElement('div');
  bodyErrorEl.className = 'pmd-body-edit-error';
  workspace.append(metaGrid, bodyLabel, editorHost, problemList, bodyErrorEl);

  const resolved = resolveAssets(state.parsedDoc);
  const assets = resolved.ok ? resolved.value : undefined;
  const answers = state.parsedDoc.sections.find((s) => s.kind === 'form')?.parsedData;
  const answerMap = new Map<string, string>(
    answers && typeof answers === 'object' && !Array.isArray(answers)
      ? Object.entries(answers as Readonly<Record<string, string>>)
      : [],
  );
  const findProblems = (text: string) => getBodyProblems(text, assets, answerMap);
  const view = createBodyEditor(editorHost, {
    text: currentBodyText(),
    findProblems,
    onProblems: (problems) => {
      problemList.replaceChildren(
        ...problems.map(({ line, message }) => {
          const li = document.createElement('li');
          li.textContent = line === null ? message : `Line ${line + 1}: ${message}`;
          return li;
        }),
      );
    },
    onChange: (text) => {
      if (!state.parsedDoc) return;
      const res = updateBodySection(state.parsedDoc, text);
      if (res.ok) {
        bodyErrorEl.textContent = '';
        void commitTransition(res.value.document, res.value.warnings);
      } else {
        // Not committed -- the editor still shows what was typed, but it
        // won't be saved or survive a mode switch until this is fixed (same
        // fix as the Obsidian plugin: the rejection used to be silent, so a
        // stray unescaped "%PMD:" line looked like edits randomly reverting).
        bodyErrorEl.textContent = `Not saved: ${res.error.message}`;
      }
    },
  });
  scrollToFirstProblem(view, findProblems(currentBodyText()));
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
  applyParsedText(TOUR_PMD, STARTER_FILE_NAME);

  render();
  logger.info('PWA editor initialized');
}

void bootstrap();
