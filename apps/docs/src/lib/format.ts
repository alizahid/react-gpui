// Lays out code for a table cell, where a long line is hard to read: an object with more than
// one member takes a line for each, and so does every union. A type that is an object is written
// out over lines even with one member.

const OPEN = '{([<'
const CLOSE = '})]'
const BAR_AT_END = /\s*\|$/u
const ARROW = /^(?<head>\(.*\)\s*=>)\s*(?<result>.+)$/su
// The name of a member, or what a mapped type has for one.
const LABEL =
  /^(?<label>(?:readonly )?(?:[\w$]+|\[[^\]]+ in [^\]]+\])\??:)\s*(?<value>.+)$/su
/** How long a line of code in a table can be. */
export const WIDTH = 36

const LINE_START = /^/gmu
const SEMICOLON_AT_END = /;(?=\s*$)/u

/** How a bracket changes how deep in brackets of its kind the code is. */
const PAIRS: Record<string, string> = {
  '<': '>',
  '(': ')',
  '[': ']',
  '{': '}',
}

/** Splits at any of `at` which is outside brackets and strings. The separator stays with its part. */
function split(code: string, at: string) {
  const parts: string[] = []
  let depth = 0
  let quote = ''
  let from = 0

  for (let index = 0; index < code.length; index += 1) {
    const char = code[index]

    if (quote) {
      quote = char === quote ? '' : quote
    } else if (`'"\``.includes(char)) {
      quote = char
    } else if (OPEN.includes(char) || char === '<') {
      depth += 1
    } else if (
      CLOSE.includes(char) ||
      (char === '>' && !isArrow(code, index))
    ) {
      depth -= 1
    } else if (depth === 0 && at.includes(char)) {
      parts.push(code.slice(from, index + 1))
      from = index + 1
    }
  }

  parts.push(code.slice(from))

  return parts.map((part) => part.trim()).filter(Boolean)
}

/** Whether the `>` here is the end of a `=>` and closes nothing. */
const isArrow = (code: string, index: number) =>
  code[index] === '>' && code[index - 1] === '='

/** Where the bracket that opens at `start` closes. */
function closing(code: string, start: number) {
  const open = code[start]
  let depth = 0

  for (let index = start; index < code.length; index += 1) {
    if (code[index] === open) {
      depth += 1
    } else if (code[index] === PAIRS[open] && !isArrow(code, index)) {
      depth -= 1
    }

    if (depth === 0) {
      return index
    }
  }

  return -1
}

const indent = (code: string) => code.replaceAll(LINE_START, '  ')

/** Lays out what is inside each pair of brackets. `taken` is what else is on the first line. */
function groups(code: string, taken = 0): string {
  let out = ''

  for (let index = 0; index < code.length; index += 1) {
    const char = code[index]

    if (`'"\``.includes(char)) {
      const end = code.indexOf(char, index + 1)

      if (end > 0) {
        out += code.slice(index, end + 1)
        index = end
        continue
      }
    }

    const end = OPEN.includes(char) ? closing(code, index) : -1

    if (end < 0) {
      out += char
      continue
    }

    // What the line would have on it if this stayed on one.
    const line =
      taken + out.length - out.lastIndexOf('\n') - 1 + code.length - index

    out += group(char, code.slice(index + 1, end), code[end], line)
    index = end
  }

  return out
}

function group(open: string, inner: string, close: string, line: number) {
  const object = open === '{'
  const parts = split(inner, object ? ';,' : ',')
  // One thing in brackets is on their line, with what is before them.
  const taken = parts.length === 1 ? line - inner.length - 1 : 0
  const members = parts.map((member) =>
    layout(member.replace(SEMICOLON_AT_END, ''), taken)
  )
  const several = members.length > 1
  const long = line > WIDTH
  // An object or a tuple of more than one breaks however short it is.
  const lines =
    (several && (open === '{' || open === '[')) ||
    (several && long) ||
    (object && long) ||
    // What a function takes, when that is what makes the line long.
    (open === '(' && long && inner.length > WIDTH / 2) ||
    members.some((member) => member.includes('\n'))

  if (lines) {
    return `${open}\n${indent(members.join('\n'))}\n${close}`
  }

  // Short enough for one line, as it was written but for the semicolon.
  const kept = inner.replace(SEMICOLON_AT_END, '')

  return `${open}${object ? kept : members.join(' ')}${close}`
}

function layout(code: string, taken = 0): string {
  const comma = code.endsWith(',') ? ',' : ''
  const bare = comma ? code.slice(0, -1) : code
  const arrow = ARROW.exec(bare)?.groups

  if (arrow) {
    return `${groups(arrow.head, arrow.result.length + 1)} ${layout(arrow.result)}${comma}`
  }

  const { label, value } = LABEL.exec(bare)?.groups ?? { value: bare }
  const options = split(value, '|')
    .map((option) => option.replace(BAR_AT_END, ''))
    .filter(Boolean)

  if (options.length < 2) {
    const inside = groups(value, taken + (label ? label.length + 1 : 0))
    // A value with nothing to break goes under its name when the two are too long together.
    const under =
      label && !inside.includes('\n') && `${label} ${inside}`.length > WIDTH

    return under
      ? `${label}\n${indent(inside)}${comma}`
      : `${label ? `${label} ` : ''}${inside}${comma}`
  }

  const union = options
    // What goes over several lines lines up after its bar.
    .map((option) => `| ${groups(option).replaceAll('\n', '\n  ')}`)
    .join('\n')

  return `${label ? `${label}\n${indent(union)}` : union}${comma}`
}

export function format(code: string) {
  const out = layout(code)
  const short =
    out.startsWith('{') &&
    !out.includes('\n') &&
    closing(out, 0) === out.length - 1

  return short ? `{\n${indent(out.slice(1, -1).trim())}\n}` : out
}
