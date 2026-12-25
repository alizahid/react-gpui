// The editor's own: what it keeps from being sent again, and what its ref asks.

import assert from 'node:assert/strict'

import type { EditorHandle } from '../src/index'
import {
  asked,
  dispatch,
  find,
  heard,
  nodes,
  props,
  render,
  send,
  settle,
  tell,
  ui,
  useState,
} from './host'

let ref: EditorHandle | null = null
let show: (highlights: readonly object[]) => void
let type: (value: string) => void

const keyword = { color: '#c4b5fd', end: 5, start: 0 } as const
const unused = {
  color: '#facc15',
  end: 7,
  message: 'nobody reads it',
  start: 6,
} as const

function Code() {
  const [value, setValue] = useState('const a')
  const [highlights, setHighlights] = useState<readonly (typeof keyword)[]>([
    keyword,
  ])

  show = setHighlights as typeof show
  type = setValue

  return (
    <ui.Editor
      aria-label="code"
      diagnostics={[unused]}
      highlights={highlights}
      lineNumbers
      onChange={(event, app) => {
        tell(event, app)
        setValue(event.value)
      }}
      onDiagnosticHover={tell}
      onSelectionChange={tell}
      ref={(is) => {
        ref = is
      }}
      value={value}
    />
  )
}

render(<Code />)
await settle()

const ranges = () => {
  const { children } = find('code') as { children: number[] }

  assert.deepEqual(
    children.map((id) => nodes.get(id)?.kind),
    ['ui.editor-ranges', 'ui.editor-ranges']
  )

  return children.map(
    (id) => nodes.get(id)?.props as { made: number; ranges: object[] }
  )
}

// They are nodes of their own, and the editor's props have only the text.
const [first] = ranges()

assert.deepEqual(first?.ranges, [keyword])
assert.equal(props('code')?.value, 'const a')
assert.equal(props('code')?.highlights, undefined)
assert.equal(props('code')?.diagnostics, undefined)

// The same array is the same one, whatever the text is, and another one has another number.
type('const b')
await settle()
assert.equal(props('code')?.value, 'const b')
assert.equal(ranges()[0]?.made, first?.made)
show([])
await settle()
assert.deepEqual(ranges()[0]?.ranges, [])
assert.notEqual(ranges()[0]?.made, first?.made)

// Rust tells which one the mouse is on, and the app gets the one it gave.
heard()
await send('code', 'diagnosticHover', { value: 0 })
await send('code', 'diagnosticHover', { value: null })
await send('code', 'change', { value: 'c' })
assert.deepEqual(heard(), [
  { type: 'diagnosticHover', value: unused },
  { type: 'diagnosticHover', value: null },
  { type: 'change', value: 'c' },
])

/** What Rust is asked, and what the promise is then. */
const answers = async (promise: Promise<unknown> | undefined) => {
  const [call] = asked.splice(0)

  assert.ok(call)
  dispatch('native', { id: call.id, value: 'done' })
  assert.equal(await promise, 'done')

  const { id, ...payload } = call.payload as { id: number }

  assert.equal(id, find('code')?.id)

  return [call.method, payload]
}

const handle = ref as EditorHandle | null

assert.equal(handle?.id, find('code')?.id)
assert.deepEqual(await answers(handle?.getSelection()), [
  'editor.selection',
  {},
])
assert.deepEqual(await answers(handle?.goToLine(4)), [
  'editor.goToLine',
  { line: 4 },
])
// JSON would make null of it.
assert.deepEqual(
  await answers(
    handle?.setSelection({ end: Number.POSITIVE_INFINITY, start: 0 })
  ),
  ['editor.select', { end: 1e9, start: 0 }]
)
assert.deepEqual(await answers(handle?.search('a', { matchCase: true })), [
  'editor.search',
  { matchCase: true, text: 'a' },
])
assert.deepEqual(await answers(handle?.searchNext()), ['editor.next', {}])
assert.deepEqual(await answers(handle?.searchPrevious()), [
  'editor.previous',
  {},
])
assert.deepEqual(await answers(handle?.replace('b')), [
  'editor.replace',
  { text: 'b' },
])
assert.deepEqual(await answers(handle?.replaceAll('b')), [
  'editor.replaceAll',
  { text: 'b' },
])
