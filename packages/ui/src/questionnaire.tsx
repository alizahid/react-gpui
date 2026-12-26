import type {
  Application,
  FocusHandle,
  TextProps,
  ViewProps,
} from '@react-gpui/core'
import { requireNativeComponent, Text } from '@react-gpui/core'
import type { ReactNode, Ref } from 'react'
import {
  createContext,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Button } from './button'
import { CheckboxIndicator, CheckboxRoot } from './checkbox'
import type { ControlProps, GroupProps, Handler } from './control'
import { each, Part, useControlled, useFrom } from './control'
import type { ProgressRootProps } from './progress'
import { ProgressRoot } from './progress'
import { RadioGroupIndicator, RadioGroupItem, RadioGroupRoot } from './radio'
import type { TextFieldProps } from './text-field'
import { TextField } from './text-field'

/** What a question was answered with. */
export interface QuestionnaireAnswer {
  /** The `value` of each choice that is chosen, in the order the question has them. */
  choices: string[]
  /** Whether the question was skipped. There is nothing in the others then. */
  skipped: boolean
  /** What was typed, or what the app stored for a control of its own, or nothing. */
  text: string
}

/** The answer to each question by its `name`. */
export type QuestionnaireAnswers = Record<string, QuestionnaireAnswer>

/** The same as an app gives it: a question may be left out, and so may what an answer has not. */
export type QuestionnaireValue = Record<string, Partial<QuestionnaireAnswer>>

export interface QuestionnaireChoiceDefinition {
  /** What a screen reader is told of it, after its name. */
  description?: string
  /** It cannot be chosen, and does not count while it is. */
  disabled?: boolean
  /** What it says, unless you put something else in its `Questionnaire.Choice`. */
  label: string
  /** What it is called in the answer. No other choice of the question has the same. */
  value: string
}

export interface QuestionnaireItemDefinition {
  /** What there is to choose from. */
  choices?: QuestionnaireChoiceDefinition[]
  /** What a screen reader is told of the question, after its name. */
  description?: string
  /** It is not asked, as for one that another answer has made pointless. */
  disabled?: boolean
  /** What a screen reader calls the `Questionnaire.Input`. Without this the question has none. */
  input?: string
  /** What is asked, which is what a screen reader calls it. */
  label: string
  /** Whether more than one can be chosen, and something typed as well. */
  multiple?: boolean
  /** What its answer is called. No other question has the same. */
  name: string
  /** Whether it has to be answered. One that does not can be skipped. */
  required?: boolean
  /**
   * What is wrong with an answer, or nothing. It is called as this is drawn, so it is to do no more
   * than look. It is not asked about a question that has no answer, and `answers` has none for a
   * question that is `disabled`.
   */
  validate?: (
    answer: QuestionnaireAnswer,
    answers: QuestionnaireAnswers
  ) => string | null | undefined
}

export interface QuestionnaireChangeEvent {
  /** The question whose answer it is. */
  name: string
  type: 'change'
  /** All of the answers there are now, to be the `value`. */
  value: QuestionnaireAnswers
}

export interface QuestionnaireCurrentEvent {
  /** The question that is shown now. */
  name: string
  type: 'currentChange'
}

export interface QuestionnaireSubmitEvent {
  type: 'submit'
  /** The answer to each question that is not `disabled`, without the choices that are. */
  value: QuestionnaireAnswers
}

export interface QuestionnaireRootProps extends GroupProps {
  /**
   * The question that is shown, by its `name`. With it that is controlled: another is shown only if
   * `onCurrentChange` stores it. Leave it out and the questionnaire keeps its own.
   */
  current?: string
  /** The question shown to start with, when it has no `current`. Without one it is the first. */
  defaultCurrent?: string
  /** The answers there are to start with, when it has no `value`. */
  defaultValue?: QuestionnaireValue
  /** Turns off all of it. */
  disabled?: boolean
  /**
   * What the app says is wrong with an answer, by the `name` of the question, as for what a server
   * refused. The question is not done until it is taken out again.
   */
  errors?: Record<string, string | undefined>
  /** The questions, in the order they are asked. */
  items: QuestionnaireItemDefinition[]
  /**
   * What is said of a question that has no answer: one that is `required`, and any other, which may
   * be skipped. Both are in English without this.
   */
  messages?: { required: string; unanswered: string }
  /** When an answer changes. */
  onChange?: (event: QuestionnaireChangeEvent, app: Application) => void
  /** When another question is shown by a press, a key or an answer. */
  onCurrentChange?: (event: QuestionnaireCurrentEvent, app: Application) => void
  /** When it is at its end, and nothing is wrong with any answer. */
  onSubmit?: (event: QuestionnaireSubmitEvent, app: Application) => void
  /** Has a letter or a number choose: A for the first choice, or 1. */
  shortcuts?: 'letters' | 'numbers'
  /**
   * The answers. With it the questionnaire is controlled: an answer changes only if `onChange`
   * stores it. Leave it out and the questionnaire keeps its own.
   */
  value?: QuestionnaireValue
}

/** A question, as a function that is the child of a `Questionnaire.Item` is told of it. */
export interface QuestionnaireItemInfo extends QuestionnaireItemDefinition {
  /** Which it is of those that are asked, from 1. */
  current: number
  /** How many are asked. */
  total: number
}

/** A choice, as a function that is the child of the `Questionnaire.Choices` is told of it. */
export interface QuestionnaireChoiceInfo extends QuestionnaireChoiceDefinition {
  /** Whether it is chosen. */
  checked: boolean
  /** The key that chooses it, `A` or `1`, if there is one. */
  shortcut?: string
}

/** What of a question has the keyboard: a choice, `null` for the field, or else the question. */
type Within = string | null | undefined

type Act = (app: Application) => void

/** What the parts go by. */
interface State {
  answer: QuestionnaireAnswer
  arrive: (within: Within) => void
  choices: QuestionnaireChoiceInfo[]
  /** Chooses it as a press does, which goes on to the next question where one is enough. */
  choose: (choice: string, app: Application) => void
  /** Goes on from the answer: to the question after, or to the end from the last. */
  confirm: Act
  /** Which it is of those that are asked, from 0. */
  current: number
  disabled: boolean
  /** What is in the field, which stays there when a choice takes its place as the answer. */
  draft: string
  error?: string
  handles: Handles
  /** What in the question has the keyboard. */
  here: Within
  item: QuestionnaireItemDefinition
  leave: (within: Within) => void
  next: Act
  previous: Act
  skip: Act
  submit: Act
  total: number
  /** Chooses it, or no longer where more than one can be, and stays. */
  turn: (choice: string, app: Application) => void
  write: (text: string, app: Application) => void
}

/** What the keyboard can be sent to. */
interface Handles {
  choices: Map<string, FocusHandle>
  group: FocusHandle | null
  input: FocusHandle | null
}

const InQuestionnaire = createContext<State | null>(null)

const KEYS = {
  letters: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  numbers: '123456789',
}

const ENGLISH = {
  required: 'This has to be answered',
  unanswered: 'Answer this, or skip it',
}

/** How long a choice is seen before the next question takes its place, as in gpui-base. */
const SEEN = 150

const NONE: QuestionnaireAnswer = { choices: [], skipped: false, text: '' }

/** An answer with all that one has, and nothing else in one that was skipped. */
const whole = ({
  choices = [],
  skipped = false,
  text = '',
}: Partial<QuestionnaireAnswer> = {}): QuestionnaireAnswer =>
  skipped ? { ...NONE, skipped } : { choices, skipped, text }

/** The answer that counts: without what is turned off, and one thing where only one goes. */
function answerTo(
  {
    choices = [],
    disabled,
    multiple,
    name,
    required,
  }: QuestionnaireItemDefinition,
  value: QuestionnaireValue
): QuestionnaireAnswer {
  const kept = whole(disabled ? undefined : value[name])
  const text = kept.text.trim() ? kept.text : ''
  const chosen = choices
    .filter((one) => !one.disabled && kept.choices.includes(one.value))
    .map((one) => one.value)
  const only = text ? [] : chosen.slice(0, 1)

  return {
    choices: multiple ? chosen : only,
    // One that has to be answered may not have had to when it was skipped.
    skipped: kept.skipped && !required,
    text,
  }
}

const isEmpty = ({ choices, text }: QuestionnaireAnswer) =>
  choices.length === 0 && !text

/** Whether a choice is the answer, or for none, what was typed. */
const isFilled = (answer: QuestionnaireAnswer, choice: string | null) =>
  choice === null ? Boolean(answer.text) : answer.choices.includes(choice)

/** What a question finds wrong with its answer. */
function wrongIn(
  { name, required, validate }: QuestionnaireItemDefinition,
  answers: QuestionnaireAnswers,
  messages: typeof ENGLISH
) {
  if (isEmpty(answers[name])) {
    return required ? messages.required : messages.unanswered
  }

  return validate?.(answers[name], answers)
}

/** What is asked when nothing is. */
const NOTHING: QuestionnaireItemDefinition = { label: '', name: '' }

function check(items: QuestionnaireItemDefinition[]) {
  const same = (names: string[]) =>
    names.find((name, nth) => names.indexOf(name) !== nth)
  const twice = same(items.map(({ name }) => name))

  if (twice !== undefined) {
    throw new Error(`two questions of a Questionnaire are called ${twice}`)
  }

  for (const { choices = [], name } of items) {
    const value = same(choices.map((choice) => choice.value))

    if (value !== undefined) {
      throw new Error(`two choices of the question ${name} are called ${value}`)
    }
  }
}

/** To the answer before or after, around the end. A radio that is come to is chosen. */
function move(state: State, among: (string | null)[], by: number): Act {
  const { answer, handles, here, item, turn } = state
  const from = here === undefined ? -1 : among.indexOf(here)
  const next = (from + by + among.length) % among.length
  // From outside of them it is to the answer there is, or else to the end the key is from.
  const outer = by < 0 ? [...among].reverse() : among
  const filled = outer.findIndex((one) => isFilled(answer, one))
  const to = from < 0 ? outer[Math.max(filled, 0)] : among[next]

  return (app) => {
    if (to === null) {
      handles.input?.focus()
      return
    }

    handles.choices.get(to)?.focus()

    if (!item.multiple) {
      turn(to, app)
    }
  }
}

/** What each key does now. One that is not here is for somebody else. */
function actsOf(state: State) {
  const { answer, choices, choose, confirm, current, draft, here, item } = state
  const acts: Record<string, Act> = { 'secondary-enter': confirm }
  const enabled = choices.filter((choice) => !choice.disabled)
  const values = enabled.map((choice) => choice.value)
  const among = item.input === undefined ? values : [...values, null]
  const typing = here === null

  if (here !== undefined && isFilled(answer, here)) {
    acts.enter = confirm
  }

  if (among.length > 0 && !(typing && draft)) {
    acts.up = move(state, among, -1)
    acts.down = move(state, among, 1)
  }

  // The rest is what is typed in a field, and what moves in it.
  if (typing) {
    return acts
  }

  if (here !== undefined && !item.multiple) {
    acts.left = move(state, values, -1)
    acts.right = move(state, values, 1)
  } else {
    if (current > 0) {
      acts.left = state.previous
    }
    if (current < state.total - 1 && (answer.skipped || !isEmpty(answer))) {
      acts.right = state.next
    }
  }

  for (const { shortcut, value } of enabled) {
    if (shortcut) {
      acts[shortcut.toLowerCase()] = (app) => choose(value, app)
    }
  }

  return acts
}

function atOf(here: Within) {
  if (here !== undefined) {
    return here === null ? 'input' : 'choice'
  }
}

const Native = requireNativeComponent<
  GroupProps & {
    /** What of its own has the keyboard, whose keys it hears before that does. */
    at?: 'choice' | 'input'
    /** Those that do something now. It takes no other. */
    keys: string[]
    onKey: Handler<{ key: string }>
  }
>('ui.questionnaire')

/**
 * Questions that are asked one after another. In it go a `Questionnaire.Item`, which is the
 * question that is shown, and what goes from one to another.
 */
export function QuestionnaireRoot({
  children,
  current: shown,
  defaultCurrent,
  defaultValue = {},
  disabled = false,
  errors,
  items,
  messages = ENGLISH,
  onChange,
  onCurrentChange,
  onSubmit,
  shortcuts,
  value: stored,
  ...props
}: QuestionnaireRootProps) {
  check(items)

  const [value, setValue] = useControlled<QuestionnaireValue>(
    stored,
    defaultValue
  )
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  // Those that were found right or wrong once, whose error is then as their answer is.
  const [tried, setTried] = useState<string[]>([])
  const [focused, setFocused] = useState<{ item: string; within: Within }>()
  const [name, setName] = useControlled(shown, defaultCurrent)

  const asked = items.filter((one) => !one.disabled)
  // In place of one that is not asked is the next that is, or else the last.
  const at = Math.max(
    items.findIndex((one) => one.name === name),
    0
  )
  const item =
    items.slice(at).find((one) => !one.disabled) ?? asked.at(-1) ?? NOTHING
  const current = asked.indexOf(item)

  // It does not go back once the other is asked again. With nothing to ask yet, it waits.
  if (shown === undefined && item !== NOTHING && item.name !== name) {
    setName(item.name)
  }

  const { current: handles } = useRef<Handles>({
    choices: new Map(),
    group: null,
    input: null,
  })
  // What the keyboard is to go to in the question that comes, after a press.
  const wanted = useRef<'answer' | 'question' | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const answersTo = (all: QuestionnaireValue) =>
    Object.fromEntries(asked.map((one) => [one.name, answerTo(one, all)]))

  /** What is wrong with the answer to a question, if anything. */
  const wrongWith = (
    one: QuestionnaireItemDefinition,
    all: QuestionnaireValue
  ) => {
    const answers = answersTo(all)

    return (
      !answers[one.name].skipped &&
      (errors?.[one.name] || wrongIn(one, answers, messages))
    )
  }

  const answer = answerTo(item, value)
  const choices = (item.choices ?? []).map(
    (choice): QuestionnaireChoiceInfo => ({
      ...choice,
      checked: answer.choices.includes(choice.value),
    })
  )
  const enabled = choices.filter((choice) => !choice.disabled)

  if (shortcuts) {
    for (const [nth, choice] of enabled.entries()) {
      choice.shortcut = KEYS[shortcuts][nth]
    }
  }

  const draft = answer.text || (drafts[item.name] ?? '')
  const here = focused?.item === item.name ? focused.within : undefined

  /** Where the answer is, or is to be. */
  const focusAnswer = () => {
    const choice = answer.choices[0] ?? enabled[0]?.value
    const first = answer.text ? handles.input : null

    ;(
      first ??
      handles.choices.get(choice) ??
      handles.input ??
      handles.group
    )?.focus()
  }

  const show = (to: string, wrong: boolean, app: Application) => {
    clearTimeout(timer.current)

    if (to === item.name) {
      focusAnswer()
      return
    }

    wanted.current = wrong ? 'answer' : 'question'
    setName(to)
    onCurrentChange?.({ name: to, type: 'currentChange' }, app)
  }

  /** `left` is what stays in the field while nothing in it is the answer. */
  const put = (given: QuestionnaireAnswer, app: Application, left = draft) => {
    const all = { ...value, [item.name]: given }
    const [was, is] = [value, all].map((some) => answerTo(item, some))

    setDrafts((some) => ({ ...some, [item.name]: given.text ? '' : left }))

    if (JSON.stringify(was) !== JSON.stringify(is)) {
      clearTimeout(timer.current)
      setValue(all)
      onChange?.(
        {
          name: item.name,
          type: 'change',
          value: Object.fromEntries(
            Object.entries(all).map(([key, one]) => [key, whole(one)])
          ),
        },
        app
      )
    }

    return all
  }

  const submit = (app: Application, all = value) => {
    const first = asked.find((one) => wrongWith(one, all))

    clearTimeout(timer.current)
    setTried(asked.map((one) => one.name))

    if (first) {
      show(first.name, true, app)
    } else {
      onSubmit?.({ type: 'submit', value: answersTo(all) }, app)
    }
  }

  const next = (app: Application, all = value) => {
    const wrong = Boolean(wrongWith(item, all))
    const to = wrong ? item : asked[current + 1]

    setTried([...new Set([...tried, item.name])])

    if (to) {
      show(to.name, wrong, app)
    }
  }

  /** On from an answer: to the question after, or to the end from the last. */
  const confirm = (app: Application, all = value) =>
    (current === asked.length - 1 ? submit : next)(app, all)

  const turn = (choice: string, app: Application) => {
    const { choices: chosen, text } = whole(value[item.name])

    if (!item.multiple) {
      put({ ...NONE, choices: [choice] }, app)
      return
    }

    put(
      {
        choices: chosen.includes(choice)
          ? chosen.filter((other) => other !== choice)
          : [...chosen, choice],
        skipped: false,
        text,
      },
      app
    )
  }

  // What the timer calls, which is to go by what there is by then: an app that keeps the answers may
  // not have stored this one.
  const goOn = (from: string, choice: string, app: Application) => {
    if (!disabled && item.name === from && answer.choices.includes(choice)) {
      confirm(app)
    }
  }
  const latest = useRef(goOn)

  const choose = (choice: string, app: Application) => {
    const chosen = answer.choices.includes(choice)

    handles.choices.get(choice)?.focus()

    if (!item.multiple && chosen) {
      confirm(app)
      return
    }

    turn(choice, app)

    if (!item.multiple) {
      timer.current = setTimeout(
        () => latest.current(item.name, choice, app),
        SEEN
      )
    }
  }

  const previous = (app: Application) =>
    show(asked[current - 1].name, false, app)

  useLayoutEffect(() => {
    latest.current = goOn
  })
  // The keyboard goes to the question that comes, after a press or if it was in the one that went,
  // whoever has the other shown.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is for when another is shown
  useLayoutEffect(() => {
    if (wanted.current === 'answer') {
      focusAnswer()
    } else if (wanted.current || focused) {
      handles.group?.focus()
    }

    wanted.current = null
  }, [item.name])
  useEffect(() => () => clearTimeout(timer.current), [])

  // What the app says is wrong is so whether the question has been left or not.
  const error =
    asked.length > 0 &&
    (errors?.[item.name] || tried.includes(item.name)) &&
    wrongWith(item, value)
  const state: State = {
    answer,
    arrive: (within) => setFocused({ item: item.name, within }),
    choices,
    choose,
    confirm: (app) => confirm(app),
    current,
    disabled,
    draft,
    error: error || undefined,
    handles,
    here,
    item,
    leave: (within) =>
      setFocused((was) =>
        was?.item === item.name && was.within === within ? undefined : was
      ),
    next: (app) => next(app),
    previous,
    skip: (app) => {
      const all = put({ ...NONE, skipped: true }, app)

      confirm(app, all)
    },
    submit: (app) => submit(app),
    total: asked.length,
    turn,
    write: (text, app) => {
      const { choices: chosen, skipped } = whole(value[item.name])

      put(
        text.trim()
          ? { choices: item.multiple ? chosen : [], skipped: false, text }
          : { choices: chosen, skipped, text: '' },
        app,
        text
      )
    },
  }

  const acts = disabled || item === NOTHING ? {} : actsOf(state)

  return (
    <Native
      role="Form"
      {...props}
      at={atOf(here)}
      disabled={disabled}
      keys={Object.keys(acts)}
      onKey={(event, app) => acts[event.key]?.(app)}
    >
      <InQuestionnaire value={item === NOTHING ? null : state}>
        {children}
      </InQuestionnaire>
    </Native>
  )
}

/**
 * What a part that can have the keyboard is given: the app's `ref` and handlers, and the handle for
 * `keep`, which is told when it is gone too.
 */
function useWithin<Handle extends FocusHandle>(
  within: Within,
  { arrive, leave }: State,
  {
    onBlur,
    onFocus,
    ref,
  }: Pick<ViewProps, 'onBlur' | 'onFocus'> & {
    ref?: Ref<Handle>
  },
  keep: (handle: Handle | null) => void
) {
  const own = useRef<Handle>(null)

  useImperativeHandle(ref, () => own.current as Handle, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: both are new each time, and the same
  useLayoutEffect(() => {
    keep(own.current)

    return () => {
      keep(null)
      // One that is gone says nothing of the keyboard, and may come again.
      leave(within)
    }
  }, [])

  const heard: Pick<ViewProps, 'onBlur' | 'onFocus'> = {
    onBlur: (event, app) => {
      leave(within)
      onBlur?.(event, app)
    },
    onFocus: (event, app) => {
      arrive(within)
      onFocus?.(event, app)
    },
  }

  return { ...heard, ref: own }
}

/** Where a question is among those there are, in a way that every language has. */
const placeOf = ({ current, total }: State) => `${current + 1} / ${total}`

export interface QuestionnaireItemProps
  extends Omit<ViewProps, 'children' | 'focusable' | 'tabIndex'> {
  /** What is in it for any question, or a function of the one that is shown. */
  children?: ReactNode | ((item: QuestionnaireItemInfo) => ReactNode)
}

/**
 * The question that is shown. It is another for each question, so an `animation` of it runs each
 * time, and it has the keyboard as it comes. `:invalid` is for while something is wrong with the
 * answer.
 */
export function QuestionnaireItem(props: QuestionnaireItemProps) {
  const state = useContext(InQuestionnaire)

  return state && <Shown {...props} key={state.item.name} state={state} />
}

function Shown({
  children,
  state,
  ...props
}: QuestionnaireItemProps & { state: State }) {
  const { current, error, handles, item, total } = state
  const keyboard = useWithin(undefined, state, props, (handle) => {
    handles.group = handle
  })

  return (
    <Part
      aria-description={[error, item.description, placeOf(state)]
        .filter(Boolean)
        .join(', ')}
      aria-label={item.label}
      invalid={error !== undefined}
      role="Group"
      {...props}
      {...keyboard}
      tabIndex={-1}
    >
      {each(children, { ...item, current: current + 1, total })}
    </Part>
  )
}

export interface QuestionnaireChoicesProps
  extends Omit<GroupProps, 'children' | 'disabled'> {
  /** A `Questionnaire.Choice` that is drawn for each choice, or a function of one that has it. */
  children?: ReactNode | ((choice: QuestionnaireChoiceInfo) => ReactNode)
}

const Choice = createContext<QuestionnaireChoiceInfo | null>(null)

/** The choices of the question that is shown, in a column. It is not there for one with none. */
export function QuestionnaireChoices({
  children,
  ...props
}: QuestionnaireChoicesProps) {
  const state = useContext(InQuestionnaire)

  if (!state?.choices.length) {
    return null
  }

  const { answer, choices, choose, disabled, item } = state
  const drawn = choices.map((choice) => (
    <Choice key={choice.value} value={choice}>
      {each(children, choice)}
    </Choice>
  ))

  return item.multiple ? (
    <Part aria-label={item.label} role="Group" {...props}>
      {drawn}
    </Part>
  ) : (
    <RadioGroupRoot
      aria-label={item.label}
      {...props}
      disabled={disabled}
      onChange={(event, app) => choose(event.value, app)}
      value={answer.choices[0] ?? null}
    >
      {drawn}
    </RadioGroupRoot>
  )
}

export interface QuestionnaireChoiceProps
  extends Omit<ControlProps, 'autoFocus' | 'disabled' | 'tabIndex'> {}

/**
 * One of the choices: a `RadioGroup.Item`, or a `Checkbox` where more than one can be chosen. It
 * has the label of the choice in it, unless you put something else there. `:checked` is for one
 * that is chosen.
 */
export function QuestionnaireChoice({
  children,
  ...props
}: QuestionnaireChoiceProps) {
  const where = ['Questionnaire.Choice', 'a Questionnaire.Choices'] as const
  const state = useFrom(InQuestionnaire, ...where)
  const choice = useFrom(Choice, ...where)
  const { answer, choose, disabled, handles, item } = state
  const { value } = choice
  const keyboard = useWithin<FocusHandle>(value, state, props, (handle) => {
    if (handle) {
      handles.choices.set(value, handle)
    } else {
      handles.choices.delete(value)
    }
  })
  const control: ControlProps = {
    'aria-description': choice.description,
    // The key that is drawn in it is no part of its name.
    'aria-label': choice.label,
    ...props,
    ...keyboard,
    children: children ?? <Text>{choice.label}</Text>,
    disabled: disabled || choice.disabled,
  }

  return item.multiple ? (
    <CheckboxRoot
      {...control}
      checked={choice.checked}
      onChange={(_event, app) => choose(value, app)}
    />
  ) : (
    <RadioGroupItem
      {...control}
      // The group hears of another that is chosen, which is after this. Of the same it does not.
      onClick={(event, app) => {
        if (answer.choices.includes(value)) {
          choose(value, app)
        }

        props.onClick?.(event, app)
      }}
      value={value}
    />
  )
}

/** The circle or the box of a choice, or the mark in it. Its style has `:checked` and `:disabled`. */
export function QuestionnaireChoiceIndicator(props: ViewProps) {
  return useContext(InQuestionnaire)?.item.multiple ? (
    <CheckboxIndicator {...props} />
  ) : (
    <RadioGroupIndicator {...props} />
  )
}

export interface QuestionnaireInputProps
  extends Omit<
    TextFieldProps,
    'defaultValue' | 'disabled' | 'invalid' | 'onSubmit' | 'value'
  > {}

/**
 * The field of a question that has an `input`. What is typed is the answer, in place of what was
 * chosen where only one thing can be.
 */
export function QuestionnaireInput(props: QuestionnaireInputProps) {
  const state = useContext(InQuestionnaire)

  return state?.item.input === undefined ? null : (
    <Field {...props} state={state} />
  )
}

function Field({
  state,
  ...props
}: QuestionnaireInputProps & { state: State }) {
  const { disabled, draft, error, handles, item, write } = state
  const keyboard = useWithin(null, state, props, (handle) => {
    handles.input = handle
  })

  return (
    <TextField
      aria-label={item.input}
      {...props}
      {...keyboard}
      disabled={disabled}
      invalid={error !== undefined}
      onChange={(event, app) => {
        write(event.value, app)
        props.onChange?.(event, app)
      }}
      value={draft}
    />
  )
}

/** What is wrong with the answer. It is there only while something is. */
export function QuestionnaireError(props: Omit<TextProps, 'children'>) {
  const error = useContext(InQuestionnaire)?.error

  return error ? (
    <Text role="Alert" {...props}>
      {error}
    </Text>
  ) : null
}

export interface QuestionnaireProgressProps
  extends Omit<ProgressRootProps, 'children' | 'max' | 'value'> {
  /** A `Progress.Track`, or a function of which question it is, from 1, and how many there are. */
  children?: ReactNode | ((place: QuestionnairePlace) => ReactNode)
}

export interface QuestionnairePlace {
  current: number
  total: number
}

/** Which question it is of how many, as a `Progress`. */
export function QuestionnaireProgress({
  children,
  ...props
}: QuestionnaireProgressProps) {
  const state = useContext(InQuestionnaire)

  if (!state) {
    return null
  }

  const { current, total } = state

  return (
    <ProgressRoot
      aria-label={placeOf(state)}
      {...props}
      max={total}
      value={current + 1}
    >
      {each(children, { current: current + 1, total })}
    </ProgressRoot>
  )
}

interface ActionProps extends ControlProps {
  act: 'next' | 'previous' | 'skip' | 'submit'
  /** Whether there is a button for it at a question. */
  there: (state: State) => boolean
}

function Action({ act, onClick, there, ...props }: ActionProps) {
  const state = useContext(InQuestionnaire)

  return state && there(state) ? (
    <Button
      {...props}
      disabled={props.disabled || state.disabled}
      onClick={(event, app) => {
        state[act](app)
        onClick?.(event, app)
      }}
    />
  ) : null
}

const isFirst = ({ current }: State) => current === 0
const isLast = ({ current, total }: State) => current === total - 1

/** Goes back to the question before. It is not there at the first. */
export function QuestionnairePrevious(props: ControlProps) {
  return <Action {...props} act="previous" there={(state) => !isFirst(state)} />
}

/**
 * Goes on to the question after, if nothing is wrong with the answer. It is not there at the last,
 * where the `Questionnaire.Submit` is.
 */
export function QuestionnaireNext(props: ControlProps) {
  return <Action {...props} act="next" there={(state) => !isLast(state)} />
}

/** Takes the answer away and goes on. It is not there for a question that is `required`. */
export function QuestionnaireSkip(props: ControlProps) {
  return <Action {...props} act="skip" there={({ item }) => !item.required} />
}

/**
 * Ends it, if nothing is wrong with any answer, or else goes to the first that has something wrong.
 * It is there at the last question.
 */
export function QuestionnaireSubmit(props: ControlProps) {
  return <Action {...props} act="submit" there={isLast} />
}
