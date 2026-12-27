import { basicSetup } from 'codemirror'
import { indentWithTab } from '@codemirror/commands'
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

function language(path: string): Extension {
  const ext = path.split('.').pop() ?? ''
  if (/^(ts|tsx|js|jsx|mjs|cjs|mts)$/.test(ext)) return javascript({ typescript: /ts/.test(ext), jsx: ext.endsWith('x') })
  return { css: css(), html: html(), json: json(), md: markdown(), py: python() }[ext] ?? []
}

/** Colours come from the CSS tokens, so the editor follows the system theme without reloading. */
const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--bg)', color: 'var(--ink)', fontSize: '13.5px' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6' },
  '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--muted)', border: 'none' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--hover)' },
  '.cm-cursor': { borderLeftColor: 'var(--ink)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--select) !important' },
  '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--ink)' },
})
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: 'var(--accent)' },
  { tag: [t.string, t.regexp, t.attributeValue], color: 'var(--proven)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--stale)' },
  { tag: [t.comment, t.meta], color: 'var(--muted)', fontStyle: 'italic' },
  { tag: [t.typeName, t.className, t.tagName], color: 'var(--type)' },
  { tag: [t.heading, t.strong], fontWeight: '700' },
])

/** Puts the cursor on a line and brings it to the middle. */
export function goToLine(view: EditorView, line: number) {
  const at = view.state.doc.line(Math.min(line, view.state.doc.lines)).from
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
  view.focus()
}
export function createEditor(parent: HTMLElement, path: string, doc: string, onChange: (text: string) => void, onSave: () => void) {
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              onSave()
              return true
            },
          },
          indentWithTab,
        ]),
        basicSetup,
        language(path),
        theme,
        syntaxHighlighting(highlight),
        EditorView.contentAttributes.of({ 'aria-label': `Editing ${path}. Press Escape then Tab to leave the editor.` }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onChange(u.state.doc.toString())
        }),
      ],
    }),
  })
}
