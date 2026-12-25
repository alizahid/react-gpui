// What a document is sent as, what its links do, and what a ref of a selection asks for.

import assert from 'node:assert/strict'
import { createRef } from 'react'
import type { SelectionAreaHandle } from '../src/index'
import {
  find,
  heard,
  nodes,
  opened,
  props,
  render,
  send,
  settle,
  tell,
  ui,
  useState,
} from './host'

let grow: (value: string) => void = () => undefined
const area = createRef<SelectionAreaHandle>()

function Answer() {
  const [value, setValue] = useState('One')

  grow = setValue

  return (
    <ui.SelectionArea aria-label="area" ref={area}>
      <ui.Markdown
        aria-label="markdown"
        heading1Style={{ fontSize: 24 }}
        linkStyle={[{ color: '#ff0000' }, false]}
        onTaskToggle={tell}
        style={{ gap: 8 }}
        value={value}
      />
      <ui.Html aria-label="html" onLinkClick={tell} value="<b>One</b>" />
      <ui.SelectableText aria-label="text">One</ui.SelectableText>
    </ui.SelectionArea>
  )
}

render(<Answer />)
await settle()

const inside = (label: string) =>
  find(label)?.children.map((id) => {
    const { kind, props: given } = nodes.get(id) ?? {}

    return kind === 'raw' ? kind : given?.part
  })

// The text comes first, and is not a prop. Each style is on a part of its own.
assert.deepEqual(inside('markdown'), ['raw', 'heading1', 'link'])
assert.deepEqual(inside('html'), ['raw'])
assert.deepEqual(inside('text'), ['raw'])
assert.equal(props('markdown')?.value, undefined)
assert.equal(props('markdown')?.linkStyle, undefined)
assert.notEqual(props('markdown')?.style, undefined)

// More text is only that: nothing else is sent again.
const before = props('markdown')

grow('One two')
await settle()
assert.equal(props('markdown'), before)

// A link that nobody follows opens if it goes to the web or is an address, and no program does.
opened.splice(0)

const links = ['https://a.b', 'MAILTO:a@b.c', 'file:///bin/sh', 'a.md', '#one']

for (const href of links) {
  // biome-ignore lint/performance/noAwaitInLoops: one after the other
  await send('markdown', 'linkClick', { href })
}

assert.deepEqual(opened.splice(0), links.slice(0, 2))

await send('html', 'linkClick', { href: 'https://a.b' })
await send('markdown', 'taskToggle', { checked: true, value: '- [x] a' })
assert.deepEqual(heard(), [
  { href: 'https://a.b', type: 'linkClick' },
  { checked: true, type: 'taskToggle', value: '- [x] a' },
])
assert.deepEqual(opened, [])

assert.equal(await area.current?.read(), 'readSelection')
assert.equal(await area.current?.copy(), 'copySelection')
assert.equal(typeof area.current?.scrollTo, 'function')
area.current?.clear()
