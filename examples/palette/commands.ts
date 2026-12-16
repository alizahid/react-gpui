import type { AppHandle } from '@react-gpui/core'
import { Clipboard } from '@react-gpui/core'

export interface Context {
  app: AppHandle
  confirmQuit: () => void
  openPreferences: () => void
}

export interface Command {
  id: string
  run: (context: Context) => void
  subtitle: string
  title: string
}

const REPO = 'https://github.com/alizahid/react-gpui'

/** The commands that do something to the app or the system. The checks run them with fakes. */
export const actions: Command[] = [
  {
    id: 'github',
    title: 'Open react-gpui on GitHub',
    subtitle: 'Browser',
    run: ({ app }) => app.openUrl(REPO),
  },
  {
    id: 'hide-others',
    title: 'Hide Other Apps',
    subtitle: 'System',
    run: ({ app }) => app.hideOthers(),
  },
  {
    id: 'show-all',
    title: 'Show All Apps',
    subtitle: 'System',
    run: ({ app }) => app.showAll(),
  },
  {
    id: 'hide',
    title: 'Hide Palette App',
    subtitle: 'System',
    run: ({ app }) => app.hide(),
  },
  {
    id: 'preferences',
    title: 'Preferences',
    subtitle: 'Palette',
    run: (context) => context.openPreferences(),
  },
  {
    id: 'quit',
    title: 'Quit Palette',
    subtitle: 'Palette',
    run: (context) => context.confirmQuit(),
  },
]

const verbs = [
  'Open',
  'Search',
  'Create',
  'Delete',
  'Copy',
  'Toggle',
  'Show',
  'Rename',
  'Share',
  'Export',
]
const things = [
  'Window',
  'File',
  'Note',
  'Snippet',
  'Screenshot',
  'Bookmark',
  'Reminder',
  'Event',
  'Project',
  'Branch',
  'Issue',
  'Pull Request',
  'Workspace',
  'Timer',
  'Contact',
  'Document',
  'Folder',
  'Tab',
  'Draft',
  'Color',
]
const places = [
  'in Finder',
  'in Safari',
  'in Terminal',
  'in Notes',
  'in Calendar',
  'on Desktop',
  'on GitHub',
  'in Linear',
  'in Slack',
  'in Figma',
  'in Mail',
  'in Music',
  'in Photos',
  'in Xcode',
  'in Zed',
  'in Maps',
  'in Messages',
  'in Preview',
  'in Books',
  'in Reminders',
  'in Contacts',
  'in Shortcuts',
  'in Stocks',
  'in Weather',
  'in Freeform',
]

// 5,000 commands that only copy their own name, to have something to filter.
const filler: Command[] = verbs.flatMap((verb) =>
  things.flatMap((thing) =>
    places.map((place) => {
      const title = `${verb} ${thing} ${place}`
      return {
        id: title,
        title,
        subtitle: 'Copies its name',
        run: () => Clipboard.writeText(title),
      }
    })
  )
)

export const commands = [...actions, ...filler]

const lower = new Map(
  commands.map(({ id, title }) => [id, title.toLowerCase()])
)

export interface Match {
  command: Command
  /** Which characters of the title the query matched. */
  hits: number[]
  score: number
}

const wordStart = (text: string, at: number) =>
  at === 0 || text[at - 1] === ' ' || text[at - 1] === '-'

/** Each word of the query whole, wherever it is: what is meant when all of them are there. */
function words(query: string, text: string) {
  const hits: number[] = []
  let score = -text.length
  for (const word of query.split(' ')) {
    const at = text.indexOf(word)
    if (at < 0) {
      return null
    }
    hits.push(...Array.from(word, (_, i) => at + i))
    score += word.length * 20 + (wordStart(text, at) ? 30 : 0)
  }
  return { hits, score }
}

/** `query` in `text`, both lower case: by words if it can be, or else letter by letter. */
export function fuzzy(query: string, text: string) {
  const whole = words(query, text)
  if (whole) {
    return whole
  }
  const hits: number[] = []
  let score = -text.length
  let at = -1
  for (const char of query) {
    if (char === ' ') {
      continue
    }
    const next = text.indexOf(char, at + 1)
    if (next < 0) {
      return null
    }
    score += next === at + 1 ? 15 : 0
    score += wordStart(text, next) ? 10 : 0
    at = next
    hits.push(next)
  }
  return { hits, score }
}

/** The matches, best first. With no query, the recent ones and then the rest as they are. */
export function search(query: string, recent: string[]): Match[] {
  const wanted = query.trim().toLowerCase()
  const found: Match[] = []
  for (const command of commands) {
    const match = wanted
      ? fuzzy(wanted, lower.get(command.id) ?? '')
      : { hits: [], score: 0 }
    if (match) {
      const last = recent.indexOf(command.id)
      found.push({
        command,
        hits: match.hits,
        score: match.score + (last < 0 ? 0 : 50 - last),
      })
    }
  }
  // A stable sort, so equals stay in the table's order.
  return found.sort((a, b) => b.score - a.score)
}
