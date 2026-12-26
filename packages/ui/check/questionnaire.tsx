// The rules of a questionnaire, which are gpui-base's: what counts as an answer, what is wrong with
// one, where it goes from there, and what each key does.

import assert from 'node:assert/strict'
import type {
  QuestionnaireItemDefinition,
  QuestionnaireRootProps,
} from '../src/index'
import {
  find,
  heard,
  nodes,
  props,
  render,
  send,
  settle,
  Text,
  tell,
  text,
  ui,
  useState,
  wait,
} from './host'

// What the keyboard was sent to, by its name.
let went: unknown
const host = (globalThis as Record<string, unknown>).__host as (
  op: string,
  payload?: string
) => unknown

;(globalThis as Record<string, unknown>).__host = (
  op: string,
  payload?: string
) => {
  if (op === 'focus' && payload) {
    went = nodes.get(JSON.parse(payload).id)?.props['aria-label']
  }

  return host(op, payload)
}

const seen = () => wait(190)

const none = { choices: [], skipped: false, text: '' }
const change = (name: string, value: object) => ({
  name,
  type: 'change',
  value,
})
const moved = (name: string) => ({ name, type: 'currentChange' })

const size: QuestionnaireItemDefinition = {
  choices: [
    { label: 'Small', value: 'small' },
    { description: 'Not yet', disabled: true, label: 'Mid', value: 'mid' },
    { label: 'Large', value: 'large' },
  ],
  description: 'Of your team',
  input: 'Another size',
  label: 'Size?',
  name: 'size',
  required: true,
}
const tools: QuestionnaireItemDefinition = {
  choices: [
    { label: 'Pen', value: 'pen' },
    { label: 'Ink', value: 'ink' },
  ],
  input: 'Another tool',
  label: 'Tools?',
  multiple: true,
  name: 'tools',
}
const why: QuestionnaireItemDefinition = {
  input: 'Why it is',
  label: 'Why?',
  name: 'why',
  required: true,
  validate: ({ text: said }, answers) =>
    answers.size.choices[0] === 'large' && said.length < 5
      ? 'More for a large one'
      : undefined,
}

type Given = Partial<QuestionnaireRootProps>

let set: (more: Given) => void = () => undefined

function Asked(given: Given) {
  const [more, setMore] = useState(given)
  set = (next) => setMore((all) => ({ ...all, ...next }))

  return (
    <ui.Questionnaire.Root
      aria-label="form"
      items={[size, tools, why]}
      onChange={tell}
      onCurrentChange={tell}
      onSubmit={tell}
      shortcuts="letters"
      {...more}
    >
      <ui.Questionnaire.Progress testID="progress">
        {({ current, total }) => (
          <Text aria-label="place">{`${current} of ${total}`}</Text>
        )}
      </ui.Questionnaire.Progress>
      <ui.Questionnaire.Item>
        {(item) => (
          <>
            <Text aria-label="title">{item.label}</Text>
            <ui.Questionnaire.Choices aria-label="choices">
              {(choice) => (
                <ui.Questionnaire.Choice aria-label={choice.value}>
                  <ui.Questionnaire.ChoiceIndicator
                    aria-label={`${choice.value} mark`}
                  />
                  <Text aria-label={`${choice.value} key`}>
                    {choice.shortcut}
                  </Text>
                </ui.Questionnaire.Choice>
              )}
            </ui.Questionnaire.Choices>
            <ui.Questionnaire.Input />
          </>
        )}
      </ui.Questionnaire.Item>
      <ui.Questionnaire.Error aria-label="error" />
      <ui.Questionnaire.Previous aria-label="previous" />
      <ui.Questionnaire.Skip aria-label="skip" />
      <ui.Questionnaire.Next aria-label="next" />
      <ui.Questionnaire.Submit aria-label="submit" />
    </ui.Questionnaire.Root>
  )
}

/** A press, as Rust tells of it: of a radio that is chosen already there is no change. */
const press = async (label: string) => {
  const { checked, ...rest } = props(label) ?? {}

  await send(label, 'click')

  if (rest.disabled !== true && find(label)?.kind !== 'ui.button' && !checked) {
    await send(label, 'change', { checked: true })
  } else if (find(label)?.kind === 'ui.checkbox') {
    await send(label, 'change', { checked: false })
  }
}

/** The keys that do something now. */
const keys = () =>
  Object.values(props('form')?.keys ?? [])
    .sort()
    .join(' ')
const key = async (pressed: string) => {
  assert.ok(keys().split(' ').includes(pressed), pressed)
  await send('form', 'key', { key: pressed })
}
const buttons = () =>
  ['previous', 'skip', 'next', 'submit'].filter((label) => find(label))

render(<Asked key="one" />)
await settle()

// The first question, as it is drawn and as a screen reader has it.
assert.equal(props('form')?.role, 'Form')
assert.equal(text('title'), 'Size?')
assert.equal(text('place'), '1 of 3')
assert.equal(props('Size?')?.role, 'Group')
assert.equal(props('Size?')?.['aria-description'], 'Of your team, 1 / 3')
assert.equal(props('Size?')?.tabIndex, -1)
assert.equal(props('1 / 3')?.['aria-numeric-value'], 1)
assert.equal(props('1 / 3')?.['aria-max-numeric-value'], 3)
assert.equal(find('choices')?.kind, 'ui.radio-group')
assert.equal(props('mid')?.disabled, true)
assert.equal(props('mid')?.['aria-description'], 'Not yet')
assert.equal(find('error'), undefined)
assert.deepEqual(buttons(), ['next'])
// Letters are for the choices there are to choose. No other key goes on from no answer.
assert.deepEqual(
  ['small', 'mid', 'large'].map((value) => text(`${value} key`)),
  ['A', '', 'B']
)
assert.equal(keys(), 'a b down secondary-enter up')
assert.equal(props('form')?.at, undefined)

// One that has to be answered does not go on, and says so. The keyboard is where the answer goes.
await press('next')
assert.equal(text('error'), 'This has to be answered')
assert.equal(props('error')?.role, 'Alert')
assert.equal(props('Size?')?.invalid, true)
assert.equal(props('Another size')?.invalid, true)
assert.equal(
  props('Size?')?.['aria-description'],
  'This has to be answered, Of your team, 1 / 3'
)
assert.equal(went, 'small')
assert.deepEqual(heard(), [])

// A choice is seen for a while, and goes on by itself. Nothing is wrong any longer at once.
await press('small')
assert.deepEqual(heard(), [
  change('size', { size: { ...none, choices: ['small'] } }),
])
assert.equal(props('small')?.checked, true)
assert.equal(props('small mark')?.checked, true)
assert.equal(find('error'), undefined)
assert.equal(text('title'), 'Size?')
await seen()
assert.deepEqual(heard(), [moved('tools')])
assert.equal(text('title'), 'Tools?')
assert.equal(went, 'Tools?')
assert.equal(find('Size?'), undefined)
assert.deepEqual(buttons(), ['previous', 'skip', 'next'])
assert.equal(find('choices')?.kind, 'view')
assert.equal(find('pen')?.kind, 'ui.checkbox')

// One of many stays, with what is typed beside it, and in the order the question has them.
await press('ink')
await press('pen')
await send('Another tool', 'change', { value: ' chalk' })
await seen()
assert.deepEqual(heard().at(-1), {
  name: 'tools',
  type: 'change',
  value: {
    size: { ...none, choices: ['small'] },
    tools: { choices: ['ink', 'pen'], skipped: false, text: ' chalk' },
  },
})
assert.equal(props('Another tool')?.value, ' chalk')
await press('ink')
assert.equal(props('ink')?.checked, false)

// To skip takes the answer away. What was typed is in the field still.
await press('skip')
assert.deepEqual(heard().slice(1), [
  change('tools', {
    size: { ...none, choices: ['small'] },
    tools: { ...none, skipped: true },
  }),
  moved('why'),
])
assert.deepEqual(buttons(), ['previous', 'submit'])
assert.equal(find('choices'), undefined)
await press('previous')
assert.equal(props('pen')?.checked, false)
assert.equal(props('Another tool')?.value, ' chalk')
assert.equal(props('Tools?')?.invalid, false)
assert.equal(went, 'Tools?')

// One that was skipped and has to be answered after all is not done.
set({ items: [size, { ...tools, required: true }, why] })
await settle()
await press('next')
assert.equal(text('title'), 'Tools?')
assert.equal(text('error'), 'This has to be answered')
set({ items: [size, tools, why] })
await settle()

// One that need not be answered is to be so or skipped, if it is no longer skipped.
await press('pen')
await press('pen')
await press('next')
assert.equal(text('error'), 'Answer this, or skip it')
await press('skip')
heard()

// Typing goes on by no key but Return, which does nothing without an answer.
await send('Why it is', 'focus')
assert.equal(props('form')?.at, 'input')
assert.equal(keys(), 'down secondary-enter up')
await send('Why it is', 'change', { value: '  ' })
assert.deepEqual(heard(), [])
assert.equal(keys(), 'secondary-enter')
await key('secondary-enter')
assert.equal(text('error'), 'This has to be answered')
assert.equal(went, 'Why it is')
await send('Why it is', 'change', { value: 'So' })
assert.equal(keys(), 'enter secondary-enter')
heard()
await key('enter')
const done = {
  size: { ...none, choices: ['small'] },
  tools: { ...none, skipped: true },
  why: { ...none, text: 'So' },
}
assert.deepEqual(heard(), [{ type: 'submit', value: done }])

// What is right depends on the other answers. The end is only for when all of them are.
await press('previous')
await press('previous')
heard()
await send('large', 'focus')
assert.equal(props('form')?.at, 'choice')
await press('large')
await seen()
assert.deepEqual(heard().slice(1), [moved('tools')])
await key('right')
assert.equal(text('title'), 'Why?')
assert.equal(text('error'), 'More for a large one')
await press('submit')
assert.equal(went, 'Why it is')
await send('Why it is', 'change', { value: 'So there' })
assert.equal(find('error'), undefined)

// What the app says is wrong stays until the app takes it away, and has the end go there.
heard()
set({ errors: { size: 'Too large' } })
await settle()
await press('submit')
assert.deepEqual(heard(), [moved('size')])
assert.equal(text('error'), 'Too large')
assert.equal(went, 'large')
await press('small')
await seen()
assert.equal(text('title'), 'Size?')
assert.equal(text('error'), 'Too large')
set({ errors: undefined })
await settle()
assert.equal(find('error'), undefined)

// The same choice again goes on at once.
heard()
await press('small')
assert.deepEqual(heard(), [moved('tools')])
await key('left')

// The arrow keys go round the choices and the field, and choose where only one can be.
assert.equal(props('small')?.checked, true)
await key('down')
assert.equal(went, 'small')
await send('small', 'focus')
assert.equal(keys(), 'a b down enter left right secondary-enter up')
await key('up')
assert.equal(went, 'Another size')
await key('down')
assert.equal(went, 'large')
assert.equal(props('large')?.checked, true)
await seen()
assert.equal(text('title'), 'Size?')
await send('small', 'blur')
await send('large', 'focus')
await key('right')
assert.equal(went, 'small')
await send('large', 'blur')
await send('small', 'focus')
heard()
await key('enter')
assert.deepEqual(heard(), [moved('tools')])

// Where more can be they only go, and Return is the choice's own until it is chosen.
assert.equal(keys(), 'a b down left right secondary-enter up')
await key('down')
assert.equal(went, 'pen')
await send('pen', 'focus')
assert.equal(keys(), 'a b down left right secondary-enter up')
await key('up')
assert.equal(went, 'Another tool')
assert.equal(props('pen')?.checked, false)
await key('a')
assert.equal(props('pen')?.checked, true)
assert.equal(keys(), 'a b down enter left right secondary-enter up')
await send('pen', 'blur')
await key('left')

// A letter chooses as a press does, and typing takes the place of it.
heard()
await key('b')
await seen()
assert.deepEqual(heard().slice(1), [moved('tools')])
await key('left')
await send('Another size', 'change', { value: 'Huge' })
assert.equal(props('large')?.checked, false)
await key('b')
await send('Another size', 'change', { value: 'Huge!' })
await seen()
assert.equal(text('title'), 'Size?')
await key('b')
assert.equal(props('Another size')?.value, 'Huge!')
await seen()
heard()

// One that is no longer asked gives way to the next, or to the last, and does not come back. The
// keyboard goes to the other if it was in the one, and is left where it is if not.
await send('Tools?', 'focus')
set({ items: [size, { ...tools, disabled: true }, why] })
await settle()
assert.equal(text('title'), 'Why?')
assert.equal(went, 'Why?')
went = undefined
assert.equal(text('place'), '2 of 2')
await press('submit')
assert.deepEqual(Object.keys((heard()[0] as { value: object }).value), [
  'size',
  'why',
])
set({ items: [size, tools, { ...why, disabled: true }] })
await settle()
assert.equal(text('title'), 'Tools?')
assert.equal(went, undefined)
set({ items: [size, tools, why] })
await settle()
assert.equal(text('title'), 'Tools?')
assert.deepEqual(heard(), [])

// A choice that is turned off does not count, and does again once it is not.
await press('previous')
const [small, , large] = size.choices ?? []
set({
  items: [{ ...size, choices: [small, { ...large, disabled: true }] }, tools],
})
await settle()
await press('next')
assert.equal(text('error'), 'This has to be answered')
set({ items: [size, tools] })
await settle()
assert.equal(props('large')?.checked, true)
assert.equal(find('error'), undefined)

// Off is off, and with nothing to ask there is nothing.
set({ disabled: true })
await settle()
assert.equal(keys(), '')
assert.equal(props('small')?.disabled, true)
assert.equal(props('Another size')?.disabled, true)
assert.equal(props('next')?.disabled, true)
set({ disabled: false, items: [] })
await settle()
assert.equal(keys(), '')
assert.equal(find('title'), undefined)
assert.deepEqual(buttons(), [])
heard()

// One that the app keeps changes nothing by itself, and starts where the app says.
render(<Asked key="two" />)
await settle()
set({
  current: 'tools',
  messages: { required: 'Nötig', unanswered: 'Oder nicht' },
  shortcuts: undefined,
  value: { tools: { choices: ['pen'] } },
})
await settle()
assert.equal(text('title'), 'Tools?')
assert.equal(props('pen')?.checked, true)
assert.equal(keys(), 'down left right secondary-enter up')
await press('pen')
await press('next')
assert.deepEqual(heard(), [change('tools', { tools: none }), moved('why')])
assert.equal(props('pen')?.checked, true)
assert.equal(text('title'), 'Tools?')
set({ value: {} })
await settle()
assert.equal(text('error'), 'Oder nicht')

// It gives way in the same way, and asks the app for nothing.
set({ items: [size, { ...tools, disabled: true }, why] })
await settle()
assert.equal(text('title'), 'Why?')
assert.deepEqual(heard(), [])

// An answer that the app does not store is none, and nothing goes on from it.
set({ current: 'size' })
await settle()
await press('small')
await seen()
assert.deepEqual(heard(), [
  change('size', { size: { ...none, choices: ['small'] } }),
])
assert.equal(props('small')?.checked, false)
assert.equal(find('error'), undefined)

// Nor is it in the field, and one that the app takes away is not left there.
await send('Another size', 'change', { value: 'Huge' })
assert.equal(props('Another size')?.value, '')
set({ value: { size: { choices: undefined, text: 'Huge' } } })
await settle()
assert.equal(props('Another size')?.value, 'Huge')
set({ value: {} })
await settle()
assert.equal(props('Another size')?.value, '')

// Of one that was skipped nothing else counts.
set({
  current: 'tools',
  items: [size, tools, why],
  value: { tools: { choices: ['pen'], skipped: true } },
})
await settle()
assert.equal(props('pen')?.checked, false)

// The keyboard goes to whatever the app shows after a press, as the button may be gone.
set({ current: 'size', onCurrentChange: () => set({ current: 'why' }) })
await settle()
set({ value: { size: { text: 'Huge' } } })
await settle()
went = undefined
await press('next')
await settle()
assert.equal(find('next'), undefined)
assert.equal(went, 'Why?')

// The first question waits until there is one, and what was in a field from the start is so still
// when it is no longer the answer.
render(
  <Asked
    defaultCurrent="tools"
    defaultValue={{ tools: { text: 'chalk' } }}
    items={[]}
    key="three"
  />
)
await settle()
set({ items: [size, tools, why] })
await settle()
assert.equal(text('title'), 'Tools?')
await press('skip')
await press('previous')
assert.equal(props('Another tool')?.value, 'chalk')

// One that is turned off while a choice is seen goes nowhere.
await press('previous')
heard()
await press('small')
set({ disabled: true })
await seen()
assert.equal(text('title'), 'Size?')
assert.equal(heard().length, 1)

// A question with no field is answered by a text too, which another control in it gave the app.
const since = { label: 'Since when?', name: 'since', required: true }

render(<Asked items={[since, tools]} key="four" value={{}} />)
await settle()
await press('next')
assert.equal(text('error'), 'This has to be answered')
set({ value: { since: { text: '2026-12-26' } } })
await settle()
assert.equal(find('error'), undefined)
heard()
await press('next')
assert.deepEqual(heard(), [moved('tools')])
render(null)
await settle()
