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
    <ui.AlertDialog onChange={() => setLeft(left - 1)} open={left > 0}>
      <ui.AlertDialogBackdrop aria-label="alert backdrop" />
      <ui.AlertDialogPopup testID="alert">
        <ui.AlertDialogTitle aria-label="alert title">
          {title} <Text>{3}</Text> files
        </ui.AlertDialogTitle>
        <ui.AlertDialogDescription>
          They are gone for good
        </ui.AlertDialogDescription>
        <ui.AlertDialogCancel
          aria-label="cancel"
          onClick={() => tell({ type: 'click' }, { openUrl: tell })}
        />
        <ui.AlertDialogAction aria-label="delete" />
      </ui.AlertDialogPopup>
    </ui.AlertDialog>
  )
}

const app = (
  <>
    <ui.Popover onChange={tell}>
      <ui.PopoverTrigger aria-label="popover trigger" />
      <ui.PopoverPopup aria-label="popover" side="right" />
    </ui.Popover>
    <ui.Popover closeOnEscape={false} closeOnPressOutside={false} open>
      <ui.PopoverPopup aria-label="stays" />
    </ui.Popover>
    <ui.HoverCard openDelay={50}>
      <ui.HoverCardTrigger aria-label="card trigger" />
      <ui.HoverCardPopup aria-label="card" />
    </ui.HoverCard>
    <ui.Tooltip>
      <ui.TooltipTrigger aria-label="tooltip trigger">
        <ui.Button aria-label="save" />
      </ui.TooltipTrigger>
      <ui.TooltipPopup aria-label="tooltip">
        <Text>
          Save <Text>it</Text>
        </Text>
        <Text>Cmd S</Text>
      </ui.TooltipPopup>
    </ui.Tooltip>
    <ui.Dialog defaultOpen>
      <ui.DialogTrigger aria-label="dialog trigger" />
      <ui.DialogPopup aria-label="dialog">
        <ui.DialogTitle>Not this</ui.DialogTitle>
        <ui.DialogClose aria-label="close" />
      </ui.DialogPopup>
    </ui.Dialog>
    <ui.Sheet>
      <ui.SheetTrigger aria-label="sheet trigger" />
      <ui.SheetPopup aria-label="sheet" />
    </ui.Sheet>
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
