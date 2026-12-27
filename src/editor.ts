/**
 * @module @pmd-tools/pwa-editor/editor
 *
 * The Author box: a CodeMirror editor, because a plain text box can't
 * underline part of its text. The Obsidian plugin has its own version
 * (cmEditor.ts), tied to Obsidian's theme and its copy of CodeMirror.
 */

import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorState, StateField, type Text } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, hoverTooltip, keymap, lineNumbers } from '@codemirror/view';
import type { BodyProblem } from '@pmd-tools/core';

interface Problems {
  readonly list: readonly BodyProblem[];
  readonly underlines: DecorationSet;
}

export interface BodyEditorOptions {
  readonly text: string;
  readonly onChange: (text: string) => void;
  readonly findProblems: (text: string) => readonly BodyProblem[];
  /** Told what is wrong at the start and after each edit, for screens with no pointer to rest on a line. */
  readonly onProblems: (problems: readonly BodyProblem[]) => void;
}

function underline(doc: Text, problems: readonly BodyProblem[]): DecorationSet {
  const messagesByLine = new Map<number, string[]>();
  for (const { line, message } of problems) {
    if (line === null || line >= doc.lines) continue;
    messagesByLine.set(line, [...(messagesByLine.get(line) ?? []), message]);
  }
  const marks = [...messagesByLine].flatMap(([index, messages]) => {
    const { from, to, text } = doc.line(index + 1);
    const start = from + text.length - text.trimStart().length;
    if (start >= to) return []; // CodeMirror rejects an empty mark.
    return [Decoration.mark({ class: 'pmd-invalid-line', message: messages.join('\n') }).range(start, to)];
  });
  return Decoration.set(marks, true);
}

export function createBodyEditor(parent: HTMLElement, options: BodyEditorOptions): EditorView {
  const check = (doc: Text): Problems => {
    const list = options.findProblems(doc.toString());
    return { list, underlines: underline(doc, list) };
  };
  const problems = StateField.define<Problems>({
    create: (state) => check(state.doc),
    update: (value, tr) => (tr.docChanged ? check(tr.state.doc) : value),
    provide: (self) => EditorView.decorations.from(self, (value) => value.underlines),
  });
  const explain = hoverTooltip(
    (view, pos) => {
      let found: { from: number; to: number; message: string } | null = null;
      view.state.field(problems).underlines.between(pos, pos, (from, to, mark) => {
        found ??= { from, to, message: (mark.spec as { message: string }).message };
      });
      if (!found) return null;
      const { from, to, message } = found as { from: number; to: number; message: string };
      return {
        pos: from,
        end: to,
        above: true,
        create: () => {
          const dom = document.createElement('div');
          dom.className = 'pmd-problem-tooltip';
          dom.textContent = message;
          return { dom };
        },
      };
    },
    { hoverTime: 200, hideOnChange: true },
  );

  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: options.text,
      extensions: [
        lineNumbers(),
        history(),
        // Tab is left alone, so it still moves to the next control on the page.
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': 'Portable Markdown body' }),
        problems,
        explain,
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          options.onChange(update.state.doc.toString());
          options.onProblems(update.state.field(problems).list);
        }),
      ],
    }),
  });
  options.onProblems(view.state.field(problems).list);
  return view;
}

/** Brings the first line with a problem, if any, to the middle of the editor. */
export function scrollToFirstProblem(view: EditorView, problems: readonly BodyProblem[]): void {
  const lines = problems.flatMap(({ line }) => (line === null || line >= view.state.doc.lines ? [] : [line]));
  if (lines.length === 0) return;
  const pos = view.state.doc.line(Math.min(...lines) + 1).from;
  view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
}
