import type { Color, FocusHandle } from '@react-gpui/core'
import { native, requireNativeComponent } from '@react-gpui/core'
import type { ReactNode, Ref } from 'react'
import { useImperativeHandle, useMemo, useRef } from 'react'
import type { Handler } from './control'
import type { FieldProps } from './text-field'

/**
 * Two places in the text of an `Editor`, counted as JavaScript counts them:
 * `text.slice(start, end)`.
 */
export interface EditorRange {
  end: number
  start: number
}

/** How a part of the text looks. Without a `color` it has the text's. */
export interface EditorHighlight extends EditorRange {
  background?: Color
  color?: Color
  fontStyle?: 'normal' | 'italic' | 'oblique'
  /** From 100 to 900. */
  fontWeight?: number
}

/** Something to say of a part of the text, which has a wavy line under it. */
export interface EditorDiagnostic extends EditorRange {
  /** The line's. */
  color: Color
  message: string
}

/** What is selected, and where the caret is. With nothing selected `start` is `end`. */
export interface EditorSelection extends EditorRange {
  /** Where in its line the caret is, from 1. */
  column: number
  /** The line the caret is in, from 1. */
  line: number
}

/** What a search has found. */
export interface EditorMatches {
  count: number
  /** Which of them is the current one, from 1, or 0 when there is none. */
  current: number
  /** Where the current one ends. */
  end?: number
  /** Where the current one starts. */
  start?: number
}

export interface EditorSearchOptions {
  /**
   * Tells `a` from `A`. Without it only the letters from A to Z are the same as their small ones.
   * @default false
   */
  matchCase?: boolean
  /** @default false */
  wholeWord?: boolean
}

export interface EditorChangeEvent {
  type: 'change'
  /** All of the text, after the change. */
  value: string
}

export interface EditorSelectionEvent {
  type: 'selectionChange'
  value: EditorSelection
}

export interface EditorDiagnosticEvent {
  type: 'diagnosticHover'
  /** The one the mouse is on now, or `null` when it has left. */
  value: EditorDiagnostic | null
}

/**
 * What a `ref` on an `Editor` gives you. What it does is done with the next frame, after what the
 * same render gave the editor, and the promises resolve then.
 */
export interface EditorHandle extends FocusHandle {
  /** What is selected, and where the caret is. */
  getSelection: () => Promise<EditorSelection>
  /**
   * Puts the caret in a line and scrolls to it. Both count from 1, and what is past the end is
   * the end. It does not take the keyboard: call `focus()` for that.
   */
  goToLine: (line: number, column?: number) => Promise<EditorSelection>
  /** Puts `text` in the place of the current match, and goes to the next one. */
  replace: (text: string) => Promise<EditorMatches>
  /** Puts `text` in the place of every match, as one edit, and resolves to how many there were. */
  replaceAll: (text: string) => Promise<number>
  /**
   * Marks each place that has these words, and makes the first of them from the top of what is in
   * view the current one. An empty `query` ends the search.
   */
  search: (
    query: string,
    options?: EditorSearchOptions
  ) => Promise<EditorMatches>
  /** Goes to the next match and scrolls to it, and from the last one to the first. */
  searchNext: () => Promise<EditorMatches>
  /** Goes to the match before, and from the first one to the last. */
  searchPrevious: () => Promise<EditorMatches>
  /**
   * Selects from `start` to `end`, where the caret is, and scrolls to it. Without an `end` it only
   * puts the caret there.
   */
  setSelection: (range: {
    end?: number
    start: number
  }) => Promise<EditorSelection>
}

export interface EditorProps extends Omit<FieldProps, 'onChange' | 'ref'> {
  /** What is behind the line the caret is in, and its number. Without one it is not marked. */
  activeLineColor?: Color
  /** The number of the line the caret is in. Without one it is the text's colour. */
  activeLineNumberColor?: Color
  /**
   * What to draw a wavy line under, by places in the `value` given with them. They move along with
   * what is typed until there is another array.
   */
  diagnostics?: readonly EditorDiagnostic[]
  /**
   * Folds a block at a press beside its first line. A block is what is further in than the line
   * before it, whatever the language.
   * @default false
   */
  folding?: boolean
  /** What is behind the numbers of the lines. */
  gutterColor?: Color
  /**
   * Has Tab write a tab and not spaces.
   * @default false
   */
  hardTabs?: boolean
  /**
   * How parts of the text look, by their places in the `value` given with them. They move along
   * with what is typed until there is another array. Where two overlap the later one is on top.
   */
  highlights?: readonly EditorHighlight[]
  /** Without one it is the text's, at half its opacity. */
  lineNumberColor?: Color
  /**
   * Numbers the lines.
   * @default false
   */
  lineNumbers?: boolean
  /** After every edit, with all of the new text as `event.value`. */
  onChange?: Handler<EditorChangeEvent>
  /**
   * When the mouse comes to a diagnostic, and with `null` when it leaves it. Show its `message`
   * then, as in a `tooltip`.
   */
  onDiagnosticHover?: Handler<EditorDiagnosticEvent>
  /** Each time the caret moves or something else is selected. After an edit, `onChange` is first. */
  onSelectionChange?: Handler<EditorSelectionEvent>
  ref?: Ref<EditorHandle>
  /**
   * How many rows tall it is, unless its style gives it a `height` or has it grow.
   * @default 10
   */
  rows?: number
  /**
   * Wraps a line that is too long. Without it the text scrolls sideways.
   * @default false
   */
  softWrap?: boolean
  /**
   * How many columns wide a tab is, and how many spaces Tab writes.
   * @default 2
   */
  tabSize?: number
}

const Native = requireNativeComponent<
  Omit<
    EditorProps,
    'diagnostics' | 'highlights' | 'onDiagnosticHover' | 'ref'
  > & {
    children: ReactNode
    onDiagnosticHover?: Handler<{
      type: 'diagnosticHover'
      value: number | null
    }>
    ref: Ref<FocusHandle>
  }
>('ui.editor')
const NativeRanges = requireNativeComponent<{
  made: number
  ranges?: readonly EditorRange[]
}>('ui.editor-ranges')

/** JSON has no Infinity, which is how the end is asked for. Rust stops at the end. */
const place = (at?: number) => at && Math.min(at, 1e9)

let made = 0

/**
 * An element of its own, so that they are sent when they are new and not with each change of the
 * text. Rust knows new ones by their number.
 */
function Ranges({ ranges }: { ranges?: readonly EditorRange[] }) {
  const sent = useMemo(() => {
    made += 1

    return {
      made,
      ranges,
    }
  }, [ranges])

  return <NativeRanges {...sent} />
}

/**
 * A text field for code. Tab indents in it, and after Escape goes to the next field, as Shift-Tab
 * then goes to the one before.
 */
export function Editor({
  diagnostics,
  highlights,
  onDiagnosticHover,
  ref,
  ...props
}: EditorProps) {
  const field = useRef<FocusHandle>(null)

  useImperativeHandle(ref, () => {
    const { blur, focus, id, scrollIntoView } = field.current as FocusHandle
    const ask = <Answer,>(method: string, payload?: object) =>
      native('ui').callAsync<Answer>(`editor.${method}`, {
        id,
        ...payload,
      })

    return {
      blur,
      focus,
      getSelection: () => ask('selection'),
      goToLine: (line, column) =>
        ask('goToLine', {
          line: place(line),
          column: place(column),
        }),
      id,
      replace: (text) =>
        ask('replace', {
          text,
        }),
      replaceAll: (text) =>
        ask('replaceAll', {
          text,
        }),
      scrollIntoView,
      search: (text, options) =>
        ask('search', {
          ...options,
          text,
        }),
      searchNext: () => ask('next'),
      searchPrevious: () => ask('previous'),
      setSelection: ({ start, end }) =>
        ask('select', {
          start: place(start),
          end: place(end),
        }),
    }
  }, [])

  return (
    <Native
      {...props}
      onDiagnosticHover={
        onDiagnosticHover &&
        ((event, app) =>
          onDiagnosticHover(
            {
              type: event.type,
              value: diagnostics?.[event.value ?? -1] ?? null,
            },
            app
          ))
      }
      ref={field}
    >
      <Ranges ranges={highlights} />
      <Ranges ranges={diagnostics} />
    </Native>
  )
}
