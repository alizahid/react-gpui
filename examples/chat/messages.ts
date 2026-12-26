// A made-up chat about work on an app, the same one every time but for its dates.

export interface Message {
  /** When it was sent, as `Date.now()` has it. */
  at: number
  /** The day, if it is the first message of one. */
  day?: string
  /** Its place in the chat: the next message has the next one. */
  id: number
  role: 'assistant' | 'user'
  /** The title of the section that it starts. */
  section?: string
  /** What was done before the answer was written. */
  steps: string[]
  text: string
}

const VERBS = [
  'Fix',
  'Speed up',
  'Test',
  'Redesign',
  'Document',
  'Clean up',
  'Translate',
  'Move',
]
const THINGS = [
  'the login form',
  'the search index',
  'the settings page',
  'the image cache',
  'the export to CSV',
  'the billing emails',
  'the crash on launch',
  'the dark theme',
  'the onboarding',
  'the sync engine',
  'the release script',
  'the shortcuts',
  'the file importer',
]

const ASKS = [
  (it: string) => `Can you look at ${it}? It has been bothering me all week.`,
  (it: string) => `What did you change in ${it}?`,
  () => 'Yes, do it.',
  (it: string) =>
    `I tried ${it} again on my machine and it still isn't right. The first time it works, and then the second time nothing happens until I move the pointer. I'm on the latest build, with a clean cache, and I've seen it on two different screens.`,
  () => 'Run the tests again, please.',
  (it: string) => `Is there a simpler way to do ${it}?`,
  () => 'Commit that, and go on with the next one.',
]

const ANSWERS = [
  (it: string) =>
    `I've read through ${it} and found the cause. The state is kept in two places, and only one of them is told when it changes.`,
  (it: string) =>
    `Done. Here is what changed in ${it}:\n\n- It is read **once**, when the window opens.\n- What was typed stays when the window is closed.\n- The old path is gone, with the \`legacy\` flag that nobody set.\n\nAll the tests pass.`,
  (it: string) =>
    `The simplest fix for ${it} is to work it out where it is used:\n\n\`\`\`ts\nexport function total(rows: Row[]) {\n  return rows\n    .filter((row) => !row.hidden)\n    .reduce((sum, row) => sum + row.amount, 0)\n}\n\`\`\`\n\nThere is nothing to keep in step then, and the two tests that failed now pass.`,
  (it: string) =>
    `I measured ${it} before and after:\n\n| Step | Before | After |\n| --- | --- | --- |\n| First paint | 240 ms | 90 ms |\n| Each key | 18 ms | 3 ms |\n| Memory | 310 MB | 140 MB |\n\nThe rest is the font, which is loaded only once.`,
  () => 'Yes. It is one line, and nothing else depends on it.',
  (it: string) =>
    `There are three ways to go about ${it}:\n\n1. **Leave it as it is** and say so in the docs. It costs nothing, and people will still run into it.\n2. **Fix it where it shows.** That is quick, and the same thing can come back somewhere else.\n3. **Fix it where it starts.** That touches four files, and then it cannot happen again.\n\nI'd go with the third. The change is small once the tests are in place, and it takes away more code than it adds.`,
]

const STEPS = [
  'Read src/state.ts',
  'Searched for "useStore" in 214 files',
  'Edited src/state.ts',
  'Ran the tests: 312 passed',
  'Ran the linter',
  'Read the last ten commits',
]

const LONG = [
  '## What I found',
  'The list asks for a row by its place, and the row is measured as it comes near. Until then it is taken to be as high as the estimate says, so a scrollbar can only be as right as that guess is.',
  '## What it means',
  'Nothing above the first row that shows can move it. A message that grows out of sight changes how long the chat is, and not where you are in it.',
  '```ts\nconst place = messages.findIndex(\n  (message) => message.id === wanted\n)\n\nlist.current?.scrollTo({ index: place })\n```',
  '- Scroll up while this is written, and it stays where you left it.\n- Scroll back down to the end, and it follows again.\n- Stop it with Escape.',
  'The text comes a few words at a time, and each time the last message is measured again. The ones before it are not rendered, as nothing in them has changed.',
]

const TOTAL = 10_000
const LONG_WORD = /\blong\b/iu
const MINUTE = 60_000

/** As in `Fri 3 Jan 2025`. */
export const dayOf = (at: number) => {
  const [day, month, date, year] = new Date(at).toDateString().split(' ')

  return `${day} ${Number(date)} ${month} ${year}`
}

export const timeOf = (at: number) => new Date(at).toTimeString().slice(0, 5)

/** `n` as another number below `size`, so that what follows it does not look like a pattern. */
const pick = (n: number, size: number) =>
  Math.floor(((Math.sin(n * 12.9898) + 1) * 43_758.5453) % size)

function write(): Message[] {
  const now = Date.now()
  let ends = 0
  let sections = -1
  let last = ''

  return Array.from({ length: TOTAL }, (_, id) => {
    // Two messages every eight minutes, for four weeks.
    const at = now - (TOTAL - id) * 4 * MINUTE
    const day = dayOf(at)
    const message: Message = {
      at,
      id,
      role: id % 2 ? 'assistant' : 'user',
      steps: [],
      text: '',
    }

    if (id === ends) {
      sections += 1
      ends += 40 + 2 * pick(id, 60)
      message.section = titleOf(sections)
    }
    if (day !== last) {
      last = day
      message.day = day
    }

    const it = THINGS[sections % THINGS.length]

    if (message.role === 'user') {
      message.text = ASKS[pick(id, ASKS.length)](it)
    } else {
      message.text = ANSWERS[pick(id, ANSWERS.length)](it)
      message.steps = STEPS.slice(0, pick(id + 1, STEPS.length))
    }

    return message
  })
}

const titleOf = (section: number) =>
  `${VERBS[section % VERBS.length]} ${THINGS[section % THINGS.length]}`

/** All that was said before the app opened, from the oldest on. */
export const history = write()

/** A message of now. */
export const message = (
  id: number,
  role: Message['role'],
  text: string
): Message => ({ at: Date.now(), id, role, steps: [], text })

/** What is answered to message `id`, a long text if it is asked for one. */
export function answerTo(id: number, asked: string) {
  if (LONG_WORD.test(asked)) {
    return {
      steps: STEPS,
      text: Array.from({ length: 4 }, () => LONG.join('\n\n')).join('\n\n'),
    }
  }

  return {
    steps: STEPS.slice(0, 1 + pick(id, 3)),
    text: ANSWERS[id % ANSWERS.length](THINGS[pick(id, THINGS.length)]),
  }
}
