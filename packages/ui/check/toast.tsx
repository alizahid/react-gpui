// How long a toast is there, and that one the app took away is there for its exit.

import assert from 'node:assert/strict'
import { App, Window } from '@react-gpui/core'
import {
  find,
  heard,
  nodes,
  props,
  render,
  send,
  tell,
  ui,
  useState,
  wait,
} from './host'

let show: (toasts: string[]) => void = () => undefined
let showMore: (more: boolean) => void = () => undefined

/** A component of the app's own that is a toast. */
function Message({ name }: { name: string }) {
  return (
    <ui.Toast
      aria-label={name}
      onClose={tell}
      spring={{ damping: 30, from: { opacity: 0 }, stiffness: 300 }}
      style={{ opacity: 1 }}
      timeout={{ brief: 100, endless: Number.POSITIVE_INFINITY }[name]}
    />
  )
}

function Toasts() {
  const [toasts, setToasts] = useState<string[]>([])
  const [more, setMore] = useState(false)
  show = setToasts
  showMore = setMore

  const pair = (
    <>
      {more ? <Message key="more" name="more" /> : null}
      {more ? <Message key="last" name="last" /> : null}
    </>
  )

  return (
    <App>
      <Window title="toasts">
        <ui.ToastStack aria-label="stack" duration={60}>
          {toasts.map((name) => (
            <Message key={name} name={name} />
          ))}
          {pair}
        </ui.ToastStack>
      </Window>
    </App>
  )
}

const there = () =>
  find('stack')?.children.map((id) => nodes.get(id)?.props['aria-label'])
const phase = (name: string) =>
  (props(name)?.spring as { phase: number } | undefined)?.phase

render(<Toasts />)
await wait(10)

// It is drawn where it comes from, and goes from there once it has been.
show(['one', 'two', 'three'])
await wait(10)
assert.deepEqual([props('two')?.entering, phase('two')], [true, 0])
await send('two', 'layout', { height: 40, width: 100, x: 0, y: 0 })
assert.deepEqual([props('two')?.entering, phase('two')], [true, 1])
await wait(80)
assert.deepEqual([props('two')?.entering, phase('two')], [false, 1])

// One the app no longer has is where it was until its exit is over.
show(['one', 'three', 'four'])
await wait(10)
assert.deepEqual(there(), ['one', 'two', 'three', 'four'])
assert.deepEqual([props('two')?.exiting, phase('two')], [true, 0])
assert.equal(props('one')?.exiting, false)
await wait(80)
assert.deepEqual(there(), ['one', 'three', 'four'])

// One that is back before that stays.
show([])
await wait(10)
show(['three'])
await wait(100)
assert.deepEqual(there(), ['three'])
assert.equal(props('three')?.exiting, false)

// Its time does not go by while the stack is held.
show(['brief'])
await wait(50)
await send('stack', 'hold', { held: true })
await wait(150)
assert.deepEqual(heard(), [])
await send('stack', 'hold', { held: false })
assert.deepEqual(heard(), [])
await wait(60)
assert.deepEqual(heard(), [{ type: 'close' }])

// Escape says so once more.
await send('brief', 'close', {})
assert.deepEqual(heard(), [{ type: 'close' }])

// Its time does not, for one the app lets stay, though the pointer comes and goes.
await send('stack', 'hold', { held: true })
await send('stack', 'hold', { held: false })
await wait(20)
assert.deepEqual(heard(), [])

// One that is back before its exit is over has all of its time again.
show([])
await wait(10)
show(['brief'])
await wait(50)
assert.deepEqual(heard(), [])
await wait(80)
assert.deepEqual(heard(), [{ type: 'close' }])
show([])
await wait(100)
assert.deepEqual([there(), heard()], [[], []])

// `Infinity` is for one that stays.
show(['endless'])
await wait(50)
assert.deepEqual(heard(), [])

// Those in a fragment are toasts of their own, and have their exit too.
showMore(true)
await wait(80)
assert.deepEqual(there(), ['endless', 'more', 'last'])
showMore(false)
await wait(10)
assert.deepEqual(there(), ['endless', 'more', 'last'])
assert.equal(props('more')?.exiting, true)
await wait(80)
assert.deepEqual(there(), ['endless'])
