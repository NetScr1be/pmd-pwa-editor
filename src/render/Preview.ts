/**
 * @module @pmd-tools/pwa-editor/render/Preview
 *
 * Shared Shadow DOM (`attachShadow({ mode: 'open' })`) Basic Layout Preview adapter
 * for `@pmd-tools/pwa-editor`.
 */

import {
  buildShadowPreviewContent,
  escapeHtml,
  extractFontFaceDescriptors,
  type PmdDocument,
  type PmdSection,
  type PmdWarningCode,
  type ResolvedAsset,
} from '@pmd-tools/core';

const CONTAINER_INSPECTOR_CSS = [
  '.pmd-file-sections { box-sizing: border-box; max-width: 74ch; margin: 24px auto 8px auto; padding: 0 24px; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }',
  '.pmd-file-sections > summary { display: inline-block; list-style: none; padding: 6px 12px; border: 1px solid #cbd5e1; border-radius: 6px; background: #ffffff; color: #0f172a; font-size: 14px; cursor: pointer; }',
  '.pmd-file-sections > summary::-webkit-details-marker { display: none; }',
  '.pmd-file-sections[open] .pmd-show-label, .pmd-file-sections:not([open]) .pmd-hide-label { display: none; }',
  '.pmd-container-showcase { max-width: 74ch; margin: 12px 0 0 0; padding: 18px 20px; border-radius: 10px; border: 1px solid #cbd5e1; background: linear-gradient(180deg, #f8fafc 0%, #f1f5f9 100%); font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; box-sizing: border-box; }',
  '.pmd-showcase-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; padding-bottom: 8px; border-bottom: 1px solid #cbd5e1; }',
  '.pmd-showcase-title { margin: 0; font-size: 0.92rem; font-weight: 700; letter-spacing: 0.02em; text-transform: uppercase; color: #1e3a8a; }',
  '.pmd-showcase-count { font-size: 0.78rem; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: #dbeafe; color: #1d4ed8; }',
  '.pmd-showcase-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }',
  '.pmd-section-card { background: #ffffff; border: 1px solid #dbe2ea; border-radius: 8px; padding: 10px 12px; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04); }',
  '.pmd-section-card-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 6px; }',
  '.pmd-section-tag { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.78rem; font-weight: 700; color: #1d4ed8; }',
  '.pmd-section-badge { font-size: 0.7rem; font-weight: 600; padding: 1px 6px; border-radius: 4px; background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; }',
  '.pmd-section-badge-opaque { background: #fef3c7; color: #92400e; border-color: #fcd34d; }',
  '.pmd-section-payload { margin: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.74rem; line-height: 1.4; color: #334155; background: #f8fafc; padding: 6px 8px; border-radius: 5px; overflow-x: auto; white-space: pre-wrap; word-break: break-word; }',
  '.pmd-asset-preview { display: flex; align-items: center; justify-content: center; padding: 8px; margin-bottom: 6px; border-radius: 6px; background: #f8fafc; border: 1px dashed #cbd5e1; }',
  '.pmd-asset-preview img { max-height: 64px; max-width: 100%; }',
].join('\n');

function extractSectionPayload(section: PmdSection): string {
  const newlineIdx = section.rawSlice.indexOf('\n');
  if (newlineIdx === -1) {
    return '';
  }
  return section.rawSlice.slice(newlineIdx + 1).trim();
}

function renderSectionCards(
  documentNode: PmdDocument,
  assets: ReadonlyMap<string, ResolvedAsset>,
): string {
  const inspectable = documentNode.sections.filter(
    (s) => s.kind !== 'meta' && s.kind !== 'body',
  );
  if (inspectable.length === 0) {
    return '';
  }

  const cards = inspectable
    .map((section) => {
      const headerLabel = section.qualifier
        ? `%PMD:${section.kind} ${section.qualifier}`
        : `%PMD:${section.kind}`;
      const badgeClass = section.isOpaqueAlpha
        ? 'pmd-section-badge pmd-section-badge-opaque'
        : 'pmd-section-badge';
      // Explicit per-kind labels -- not a catch-all fallback, which silently
      // mislabeled any newly-non-opaque kind as "Scoped CSS" (real bug: this
      // happened to `form` the moment it stopped being opaque, since the old
      // fallback assumed "not opaque and not asset" could only ever be style).
      const badgeText = section.isOpaqueAlpha
        ? 'Preserved (Opaque Alpha)'
        : section.kind === 'asset'
          ? 'Embedded Asset'
          : section.kind === 'style'
            ? 'Scoped CSS'
            : section.kind === 'form'
              ? 'Interactive Form'
              : section.kind;

      let assetVisual = '';
      if (section.kind === 'asset' && section.assetHeader) {
        const resolved = assets.get(section.assetHeader.id);
        if (resolved && section.assetHeader.mediaType.startsWith('image/')) {
          assetVisual = `<div class="pmd-asset-preview"><img src="${escapeHtml(resolved.dataUrl)}" alt="${escapeHtml(section.assetHeader.id)}" /></div>`;
        }
      }

      const rawPayload = extractSectionPayload(section);
      const truncated =
        rawPayload.length > 220 ? `${rawPayload.slice(0, 220)}…` : rawPayload;

      return [
        '<article class="pmd-section-card">',
        `<div class="pmd-section-card-head"><span class="pmd-section-tag">${escapeHtml(headerLabel)}</span><span class="${badgeClass}">${escapeHtml(badgeText)}</span></div>`,
        assetVisual,
        `<pre class="pmd-section-payload">${escapeHtml(truncated)}</pre>`,
        '</article>',
      ].join('');
    })
    .join('');

  return [
    `<style>${CONTAINER_INSPECTOR_CSS}</style>`,
    '<details class="pmd-file-sections">',
    '<summary><span class="pmd-show-label">Show file sections</span><span class="pmd-hide-label">Hide file sections</span></summary>',
    '<section class="pmd-container-showcase" aria-label="PMD Container Sections">',
    `<div class="pmd-showcase-header"><h3 class="pmd-showcase-title">PMD Container Sections</h3><span class="pmd-showcase-count">${documentNode.sections.length} Sections + Magic/End</span></div>`,
    `<div class="pmd-showcase-grid">${cards}</div>`,
    '</section>',
    '</details>',
  ].join('');
}

/**
 * Renders a `PmdDocument` inside an isolated Shadow DOM root on `hostElement`.
 *
 * @Purpose Isolates preview typography and styles from PWA shell CSS while rendering embedded assets/fonts.
 * @Invariants Delegates HTML/CSS sanitization to `@pmd-tools/core`; never executes inline scripts.
 * @Parameters `hostElement` Container DOM node; `document` Parsed `PmdDocument`; `warnings` Active warnings.
 * @FailureModes Reports asset decode errors inside the Shadow DOM without throwing.
 */
export function renderPwaShadowPreview(
  hostElement: HTMLElement,
  documentNode: PmdDocument,
  warnings: readonly PmdWarningCode[],
  onFieldChange?: (name: string, value: string) => void,
): ShadowRoot {
  const shadow = hostElement.shadowRoot ?? hostElement.attachShadow({ mode: 'open' });
  const { html, styleCss, assets } = buildShadowPreviewContent(documentNode, warnings);

  if (styleCss && typeof FontFace !== 'undefined') {
    for (const descriptor of extractFontFaceDescriptors(styleCss, assets)) {
      try {
        const face = new FontFace(descriptor.family, descriptor.sourceCssUrl, {
          weight: descriptor.weight,
          style: descriptor.style,
        });
        void face.load().then((loaded) => {
          document.fonts?.add(loaded);
        });
      } catch {
        // Ignore unsupported font descriptors in Alpha visual styling.
      }
    }
  }

  const parsed = new DOMParser().parseFromString(html + renderSectionCards(documentNode, assets), "text/html");
  // The parser moves the leading <style> tags into <head>. Without them the
  // preview has no styles at all, and errors aren't red.
  shadow.replaceChildren(...Array.from(parsed.head.childNodes), ...Array.from(parsed.body.childNodes));

  // Wire up the real `<input>`/checkbox/radio elements `buildShadowPreviewContent`
  // renders for `:field`/`:check`/`:choice` (same fix as the Obsidian plugin:
  // those inputs reflected the current %PMD:form answers and were visually
  // editable, but nothing captured a change back into the document, so
  // anything typed was lost the moment the file was reopened).
  if (onFieldChange) {
    shadow.querySelectorAll<HTMLInputElement>('.pmd-field').forEach((el) => {
      const name = el.dataset.pmdFieldName;
      if (!name) return;
      if (el.type === 'text') {
        el.addEventListener('input', () => onFieldChange(name, el.value));
      } else if (el.type === 'checkbox') {
        el.addEventListener('change', () => onFieldChange(name, el.checked ? 'yes' : 'no'));
      } else if (el.type === 'radio') {
        el.addEventListener('change', () => {
          if (el.checked && el.dataset.pmdFieldValue) {
            onFieldChange(name, el.dataset.pmdFieldValue);
          }
        });
      }
    });
  }

  return shadow;
}
