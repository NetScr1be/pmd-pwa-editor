/**
 * @module @pmd-tools/pwa-editor/render/Preview
 *
 * Shared Shadow DOM (`attachShadow({ mode: 'open' })`) Basic Layout Preview adapter
 * for `@pmd-tools/pwa-editor`.
 */

import {
  buildShadowPreviewContent,
  extractFontFaceDescriptors,
  type PmdDocument,
  type PmdWarningCode,
} from '@pmd-tools/core';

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

  shadow.innerHTML = html;
  return shadow;
}
