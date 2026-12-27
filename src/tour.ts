/**
 * @module @pmd-tools/pwa-editor/tour
 *
 * The on/off buttons that go with the tour document. A .pmd file can't run
 * anything, so the buttons are in the editor and rewrite the document's text.
 *
 * Whether a switch is on is read from the text each time, never remembered:
 * that way the buttons stay right when the reader edits the document or
 * presses Recalculate.
 */

import TOUR_PMD from './pmd-protocol-tour.pmd';

export interface TourSwitch {
  readonly kind: 'part' | 'mistake';
  readonly label: string;
  /** What the reader is told after switching it on, and off. */
  readonly onNote: string;
  readonly offNote: string;
  /** Selector, inside the preview, of what to look at. */
  readonly show?: string;
  /** For a mistake: the correct text, and the text with the mistake. */
  readonly swap?: { readonly good: string; readonly bad: string };
  /** For a part: the first line of each block of the tour that belongs to it. */
  readonly blocks?: readonly string[];
}

export const TOUR_SWITCHES: readonly TourSwitch[] = [
  {
    kind: 'part',
    label: 'Picture',
    blocks: ['![What is inside', '%PMD:asset hero-banner'],
    show: '.pmd-preview-root',
    onNote: 'The picture is back. It is stored inside the file.',
    offNote: 'The picture is out of the document, and out of the file.',
  },
  {
    kind: 'part',
    label: 'Table',
    blocks: ['## A table'],
    show: '#order',
    onNote: 'The table is back, with its formulas.',
    offNote: 'The table is out of the document.',
  },
  {
    kind: 'part',
    label: 'Form',
    blocks: ['## A form', '%PMD:form'],
    show: '.pmd-field',
    onNote: 'The form is back, with the answers from the start of the tour.',
    offNote: 'The form is out of the document, and so are its answers.',
  },
  {
    kind: 'part',
    label: 'Style',
    blocks: ['%PMD:style'],
    onNote: 'The document has its own look again.',
    offNote: 'Same words, without the document’s own look.',
  },
  {
    kind: 'mistake',
    label: 'Wrong total',
    swap: { good: '|     < | 113.00 |', bad: '|     < | 131.00 |' },
    show: '#order',
    onNote: 'The total now says 131.00, but its formula gives 113.00. Press Recalculate to fix it.',
    offNote: 'The total is right again.',
  },
  {
    kind: 'mistake',
    label: 'Missing cell',
    swap: { good: '| Ink      |   2 | 30.00 |  60.00 |', bad: '| Ink      |   2 |  60.00 |' },
    show: '.pmd-table-errors',
    onNote: 'The Ink row has lost its price, so the table can’t be checked.',
    offNote: 'The Ink row has its price again.',
  },
  {
    kind: 'mistake',
    label: 'Unclosed :::',
    swap: { good: 'formula in the file.\n:::\n', bad: 'formula in the file.\n' },
    show: '.pmd-body-errors',
    onNote: 'The line of colons that ends the table is gone, so nothing says where the table stops.',
    offNote: 'The table has its closing line again.',
  },
  {
    kind: 'mistake',
    label: 'Repeated field',
    swap: { good: '| Email | :field{name=email}', bad: '| Email | :field{name=full-name}' },
    show: '.pmd-body-errors',
    onNote: 'Two boxes in the form now have the same name, so their answers would collide.',
    offNote: 'Each box in the form has its own name again.',
  },
  {
    kind: 'mistake',
    label: 'Lost picture',
    swap: { good: '(asset:hero-banner)', bad: '(asset:lost-picture)' },
    show: '.pmd-body-errors',
    onNote: 'The document now asks for a picture that isn’t in the file.',
    offNote: 'The document asks for the right picture again.',
  },
  {
    kind: 'mistake',
    label: 'HTML code',
    swap: { good: '**plain text**', bad: '<b>plain text</b>' },
    show: '.pmd-body-errors',
    onNote: 'HTML isn’t allowed in a PMD file, so the editor shows it as text and reports it.',
    offNote: 'The words are bold the Markdown way again.',
  },
];

/** A block runs from its first line to the next heading or section line; a picture is one paragraph. */
function blockEnd(lines: readonly string[], start: number): number {
  if (lines[start]!.startsWith('![')) return start + 2;
  const isEnd = lines[start]!.startsWith('%PMD:') ? /^%PMD:/ : /^(?:## |%PMD:)/;
  let end = start + 1;
  while (end < lines.length && !isEnd.test(lines[end]!)) end += 1;
  return end;
}

/** Every line that starts a block of the tour a part can be put back in front of. */
const ANCHOR_RE = /^(?:# |## |%PMD:)/;

function removeBlock(text: string, first: string): string {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.startsWith(first));
  if (start === -1) return text;
  lines.splice(start, blockEnd(lines, start) - start);
  return lines.join('\n');
}

/** Puts a block of the original tour back in front of the first line that follows it there and is still in `text`. */
function restoreBlock(text: string, first: string): string {
  const tour = TOUR_PMD.split('\n');
  const start = tour.findIndex((line) => line.startsWith(first));
  const end = blockEnd(tour, start);
  const lines = text.split('\n');
  if (lines.some((line) => line.startsWith(first))) return text;
  for (const anchor of tour.slice(end).filter((line) => ANCHOR_RE.test(line))) {
    const at = lines.indexOf(anchor);
    if (at === -1) continue;
    lines.splice(at, 0, ...tour.slice(start, end));
    return lines.join('\n');
  }
  return text;
}

export function isSwitchOn(text: string, item: TourSwitch): boolean {
  if (item.swap) return !text.includes(item.swap.good) && text.includes(item.swap.bad);
  return text.split('\n').some((line) => line.startsWith(item.blocks![0]!));
}

/** The document with the switch flipped, or null if the text it works on isn't there. */
export function toggleSwitch(text: string, item: TourSwitch): string | null {
  const on = isSwitchOn(text, item);
  let next = text;
  if (item.swap) {
    const { good, bad } = item.swap;
    next = on ? text.replace(bad, () => good) : text.replace(good, () => bad);
  } else {
    for (const first of item.blocks!) next = on ? removeBlock(next, first) : restoreBlock(next, first);
  }
  return next === text ? null : next;
}
