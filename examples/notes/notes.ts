// What a note is, and what is worked out from its text.

export interface Note {
  body: string
  id: string
  /** The file it was opened from or saved to. */
  path?: string
  /** The text as its file has it, or as it started. */
  saved: string
}

export const dirty = (note: Note) => note.body !== note.saved

const HEADING = /^#+\s*/u

export const titleOf = (body: string) =>
  body
    .split('\n')
    .find((line) => line.trim())
    ?.replace(HEADING, '') || 'Untitled'

export const find = (notes: Note[], query: string) => {
  const wanted = query.trim().toLocaleLowerCase()

  return wanted
    ? notes.filter((note) => note.body.toLocaleLowerCase().includes(wanted))
    : notes
}

export const blank = (body = ''): Note => ({
  id: crypto.randomUUID(),
  body,
  saved: body,
})

const welcome = `# Welcome to Notes

A **markdown** editor in *react-gpui*, with \`inline code\` and a [link](https://example.com).

## Unicode

- naïve café, 日本語のテキスト, 한국어
- emoji 👩‍👩‍👧 🇵🇰 👍🏽
- right to left: مرحبا بالعالم, שלום עולם

> Command-P shows the preview, Command-F searches.

\`\`\`
const answer = 42
\`\`\``

const long = `# A long document\n\n${Array.from(
  { length: 400 },
  (_, line) =>
    `${line + 1}. The quick brown fox jumps over the lazy dog, again and again, so that the line has to wrap.`
).join('\n')}`

export const SEED: Note[] = [
  { id: 'welcome', body: welcome, saved: welcome },
  { id: 'long', body: long, saved: long },
]
