// Who keeps whether something is open, what each part is told of it, and what a screen reader is.

import assert from 'node:assert/strict'
import {
  find,
  heard,
  props,
  render,
  send,
  settle,
  Text,
  tell,
  ui,
  useState,
} from './host'

const change = (open: boolean) => ({ open, type: 'change' })

let rename: (title: string) => void = () => undefined

/** A dialog with no trigger, that is open while the app says so and closes only the second time. */
function Asked() {
  const [title, setTitle] = useState('Delete')
  const [left, setLeft] = useState(2)
  rename = setTitle

  return (
    <ui.AlertDialog.Root onChange={() => setLeft(left - 1)} open={left > 0}>
      <ui.AlertDialog.Backdrop aria-label="alert backdrop" />
      <ui.AlertDialog.Popup testID="alert">
        <ui.AlertDialog.Title aria-label="alert title">
          {title} <Text>{3}</Text> files
        </ui.AlertDialog.Title>
        <ui.AlertDialog.Description>
          They are gone for good
        </ui.AlertDialog.Description>
        <ui.AlertDialog.Cancel
          aria-label="cancel"
          onClick={() => tell({ type: 'click' }, { openUrl: tell })}
        />
        <ui.AlertDialog.Action aria-label="delete" />
      </ui.AlertDialog.Popup>
    </ui.AlertDialog.Root>
  )
}

const app = (
  <>
    <ui.Popover.Root onChange={tell}>
      <ui.Popover.Trigger aria-label="popover trigger" />
      <ui.Popover.Popup aria-label="popover" side="right">
        <ui.Popover.Close aria-label="done" />
      </ui.Popover.Popup>
    </ui.Popover.Root>
    <ui.Popover.Root closeOnEscape={false} closeOnPressOutside={false} open>
      <ui.Popover.Popup aria-label="stays" />
    </ui.Popover.Root>
    <ui.HoverCard.Root openDelay={50}>
      <ui.HoverCard.Trigger aria-label="card trigger" />
      <ui.HoverCard.Popup aria-label="card" />
    </ui.HoverCard.Root>
    <ui.Tooltip.Root>
      <ui.Tooltip.Trigger aria-label="tooltip trigger">
        <ui.Button aria-label="save" />
      </ui.Tooltip.Trigger>
      <ui.Tooltip.Popup aria-label="tooltip">
        <Text>
          Save <Text>it</Text>
        </Text>
        <Text>Cmd S</Text>
      </ui.Tooltip.Popup>
    </ui.Tooltip.Root>
    <ui.Dialog.Root defaultOpen>
      <ui.Dialog.Trigger aria-label="dialog trigger" />
      <ui.Dialog.Popup aria-label="dialog">
        <ui.Dialog.Title>Not this</ui.Dialog.Title>
        <ui.Dialog.Close aria-label="close" />
      </ui.Dialog.Popup>
    </ui.Dialog.Root>
    <ui.Sheet.Root>
      <ui.Sheet.Trigger aria-label="sheet trigger" />
      <ui.Sheet.Popup aria-label="sheet" />
    </ui.Sheet.Root>
    <Asked />
  </>
)

render(app)
await settle()

// A popover is there while it is open, and knows its trigger and what closes it.
assert.equal(find('popover'), undefined)
assert.equal(props('popover trigger')?.open, false)
await send('popover trigger', 'change', { open: true })
assert.deepEqual(heard(), [change(true)])
assert.equal(props('popover trigger')?.open, true)
assert.equal(props('popover')?.anchor, props('popover trigger')?.anchor)
assert.equal(props('popover')?.role, 'Dialog')
assert.equal(props('popover')?.side, 'right')
assert.equal(props('popover')?.closeOnEscape, true)
assert.equal(props('popover')?.closeOnPressOutside, true)
await send('popover', 'change', { open: false })
assert.deepEqual(heard(), [change(false)])
assert.equal(find('popover'), undefined)
await send('popover trigger', 'change', { open: true })
await send('done', 'click')
assert.deepEqual(heard(), [change(true), change(false)])
assert.equal(find('popover'), undefined)

// One that the app keeps open stays so.
assert.equal(props('stays')?.closeOnEscape, false)
assert.equal(props('stays')?.closeOnPressOutside, false)
await send('stays', 'change', { open: false })
assert.ok(find('stays'))
assert.notEqual(props('stays')?.anchor, props('popover trigger')?.anchor)

// What opens by the pointer is told how long to wait, and never takes the keyboard.
assert.equal(props('card trigger')?.openDelay, 50)
assert.equal(props('card trigger')?.closeDelay, 300)
await send('card trigger', 'change', { open: true })
assert.equal(props('card')?.takesKeyboard, undefined)
assert.equal(props('card')?.closeOnPressOutside, false)

// A tooltip describes what it is about, open or not.
assert.equal(props('save')?.['aria-description'], 'Save it Cmd S')
assert.equal(props('tooltip trigger')?.hint, true)
await send('tooltip trigger', 'change', { open: true })
assert.equal(props('tooltip')?.role, 'Tooltip')
assert.equal(props('tooltip')?.side, 'top')

// A dialog has the name the app gives it before that of its title, and its button closes it.
assert.equal(props('dialog trigger')?.open, true)
await send('close', 'click')
assert.equal(find('dialog'), undefined)
assert.equal(props('dialog trigger')?.open, false)
await send('sheet trigger', 'change', { open: true })
assert.equal(props('sheet')?.side, 'right')

// An alert is named by the text in its title, as that is now.
const name = 'Delete 3 files'

assert.equal(props(name)?.alert, true)
assert.equal(props(name)?.['aria-description'], 'They are gone for good')
assert.equal(props(name)?.closeOnPressOutside, false)
assert.equal(props(name)?.backdrop, props('alert backdrop')?.anchor)
assert.equal(props('alert title')?.role, 'Heading')
rename('Move')
await settle()
assert.ok(find('Move 3 files'))

// The app's own handler hears of a press first, and the app says whether it closes.
await send('cancel', 'click')
assert.deepEqual(heard(), [{ type: 'click' }])
assert.ok(find('cancel'))
await send('delete', 'click')
assert.equal(find('delete'), undefined)

/** What React says of what it could not render. */
let wrong = ''
const global = globalThis as unknown as {
  __host: (op: string, payload?: string) => unknown
}
const host = global.__host

global.__host = (op, payload) => {
  if (op !== 'log') {
    return host(op, payload)
  }

  wrong = JSON.parse(payload ?? '').message
}

const dialog = 'a Dialog.Root, an AlertDialog.Root or a Sheet.Root'

// A part that is in nothing it could be a part of, as one of another component's is, says so.
for (const [Stray, said] of [
  [ui.Dialog.Close, `Dialog.Close goes in ${dialog}`],
  [ui.Sheet.Popup, `Dialog.Popup goes in ${dialog}`],
  [ui.Popover.Close, 'Popover.Close goes in a Popover.Root'],
  [ui.HoverCard.Popup, 'HoverCard.Popup goes in a HoverCard.Root'],
  [ui.Tooltip.Popup, 'Tooltip.Popup goes in a Tooltip.Root'],
  [ui.Tabs.Panel, 'Tabs.Panel goes in a Tabs.Root'],
  [ui.Collapsible.Panel, 'Collapsible.Panel goes in a Collapsible.Root'],
  [ui.Accordion.Panel, 'Accordion.Panel goes in an Accordion.Item'],
  [ui.Select.Trigger, 'Select.Trigger goes in a Select.Root'],
  [ui.Combobox.Input, 'Combobox.Input goes in a Combobox.Root'],
  [ui.DatePicker.Popup, 'DatePicker.Popup goes in a DatePicker.Root'],
  [ui.Tree.Item, 'Tree.Item goes in what renderItem draws'],
  [ui.NumberInput.Field, 'NumberInput.Field goes in a NumberInput.Root'],
  [ui.RadioGroup.Item, 'RadioGroup.Item goes in a RadioGroup.Root'],
] as const) {
  render(<Stray value="a" />)
  // biome-ignore lint/performance/noAwaitInLoops: one is done before the next
  await settle()
  assert.ok(wrong.startsWith(`Uncaught error: Error: ${said}`), wrong)
}

global.__host = host
