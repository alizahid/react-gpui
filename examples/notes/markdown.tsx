// The markdown a note is likely to have: headings, lists, quotes, fences and inline marks.

import type { ListHandle, Style } from '@react-gpui/core'
import { List, Text, View } from '@react-gpui/core'
import { useRef } from 'react'
import { Bar, styles } from './ui'

export interface Block {
  id: number
  kind: 'h1' | 'h2' | 'h3' | 'item' | 'quote' | 'code' | 'text'
  text: string
}

const MARKS: [RegExp, Block['kind']][] = [
  [/^### /u, 'h3'],
  [/^## /u, 'h2'],
  [/^# /u, 'h1'],
  [/^[-*] /u, 'item'],
  [/^> /u, 'quote'],
]

export function parse(source: string) {
  const blocks: Block[] = []
  let code: string[] | undefined

  const add = (kind: Block['kind'], text: string) =>
    blocks.push({ id: blocks.length, kind, text })

  for (const line of source.split('\n')) {
    if (line.startsWith('```')) {
      if (code) {
        add('code', code.join('\n'))
        code = undefined
      } else {
        code = []
      }
    } else if (code) {
      code.push(line)
    } else if (line.trim()) {
      const [mark, kind] = MARKS.find(([start]) => start.test(line)) ?? []

      add(kind ?? 'text', mark ? line.replace(mark, '') : line)
    }
  }

  if (code) {
    add('code', code.join('\n'))
  }

  return blocks
}

const INLINE = /(?<mark>\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/u

// A nested <Text> takes no font or size and no events, so code is only tinted and a link
// cannot be clicked.
const marks: Record<string, Style> = {
  '**': { fontWeight: 700 },
  '*': { fontStyle: 'italic' },
  '`': { textBackgroundColor: '#80808040' },
  '[': { underline: { thickness: 1, wavy: false }, color: '#3b82f6' },
}

function inline(text: string) {
  return text.split(INLINE).map((part, index) => {
    // The matches of a split are at the odd places.
    if (index % 2 === 0) {
      return part
    }

    const mark = part.startsWith('**') ? '**' : part[0]

    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: parts of a line have no other name
      <Text key={index} style={marks[mark]}>
        {mark === '['
          ? part.slice(1, part.indexOf(']'))
          : part.slice(mark.length, -mark.length)}
      </Text>
    )
  })
}

const blockStyles: Record<Block['kind'], Style> = {
  h1: { fontSize: 24, fontWeight: 700 },
  h2: { fontSize: 20, fontWeight: 700 },
  h3: { fontSize: 16, fontWeight: 700 },
  item: { paddingLeft: 12 },
  quote: { paddingLeft: 12, borderLeftWidth: 3, borderColor: '#808080' },
  code: {
    fontFamily: 'Menlo',
    padding: 8,
    borderRadius: 6,
    background: '#80808022',
  },
  text: {},
}

export function Preview({ source }: { source: string }) {
  const blocks = parse(source)
  const list = useRef<ListHandle>(null)

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <List
        count={blocks.length}
        estimatedItemHeight={24}
        ref={list}
        renderItem={(index) => {
          const { kind, text } = blocks[index]

          return (
            <View style={{ paddingX: 16, paddingY: 4 }}>
              <View style={blockStyles[kind]}>
                <Text>
                  {kind === 'item' ? '• ' : ''}
                  {kind === 'code' ? text : inline(text)}
                </Text>
              </View>
            </View>
          )
        }}
        style={[styles.pane, { paddingY: 12 }]}
      />
      <Bar target={list} />
    </View>
  )
}
