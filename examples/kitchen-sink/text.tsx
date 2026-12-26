import { Text, View } from '@react-gpui/core'
import type { SelectionAreaHandle } from '@react-gpui/ui'
import { Html, Markdown, SelectableText, SelectionArea } from '@react-gpui/ui'
import { useContext, useEffect, useRef, useState } from 'react'
import { Button, Card, Colors, spacing } from './kit'

const answer = `Water boils at a **lower temperature** the higher you are, as there is less air above it. See [boiling point](https://en.wikipedia.org/wiki/Boiling_point).

## At a few heights

| Place | Height | Boils at |
| --- | ---: | ---: |
| The sea | 0 m | 100 °C |
| Mexico City | 2,240 m | 93 °C |
| Mount Everest | 8,849 m | 71 °C |

So for pasta in the mountains:

1. Use a lid.
2. Cook it for longer:
   - about a quarter more at 2,000 m
   - much more above that

> A pressure cooker is \`~120 °C\` anywhere.

\`\`\`ts
const boils = (metres: number) => 100 - metres / 300
\`\`\`

- [x] Fill the pot
- [ ] Bring salt
`

/** An answer that comes a word at a time, and what is said around it, selected as one. */
export function Answers() {
  const colors = useContext(Colors)
  const area = useRef<SelectionAreaHandle>(null)
  const [text, setText] = useState(answer)
  const [length, setLength] = useState(answer.length)
  const [copied, setCopied] = useState('')
  const coming = length < text.length

  useEffect(() => {
    if (!coming) {
      return
    }

    const next = setInterval(
      () => setLength((now) => text.indexOf(' ', now + 1) + 1 || text.length),
      30
    )

    return () => clearInterval(next)
  }, [coming, text])

  return (
    <Card title="text to select" wide>
      <SelectionArea ref={area} style={{ gap: spacing.md }}>
        <SelectableText style={{ fontSize: 18, fontWeight: 600 }}>
          Why does pasta take{' '}
          <Text style={{ color: colors.brand }}>longer</Text> in the mountains?
        </SelectableText>
        <Markdown
          blockquoteStyle={{
            borderColor: colors.brand,
            borderLeftWidth: 3,
            color: colors.muted,
            paddingLeft: spacing.md,
          }}
          codeBlockStyle={{
            background: colors.background,
            borderRadius: 8,
            fontSize: 13,
            padding: spacing.md,
          }}
          codeStyle={{
            background: colors.background,
            borderRadius: 4,
            paddingX: 4,
          }}
          heading2Style={{ fontSize: 18, fontWeight: 600 }}
          linkStyle={{ color: colors.brand }}
          listMarkerStyle={{ color: colors.muted }}
          onTaskToggle={(event) => {
            setText(event.value)
            setLength(event.value.length)
          }}
          style={{ gap: spacing.md }}
          tableCellStyle={{
            borderColor: colors.border,
            paddingX: 12,
            paddingY: spacing.sm,
          }}
          tableHeadStyle={{ background: colors.background, fontWeight: 600 }}
          tableStyle={{
            borderColor: colors.border,
            borderRadius: 8,
            borderWidth: 1,
          }}
          value={text.slice(0, length)}
        />
        <Html
          style={{ color: colors.muted, fontSize: 13 }}
          value="Written as <b>HTML</b>: H<sub>2</sub>O, not H<sub>2</sub>O<sub>2</sub>."
        />
      </SelectionArea>
      <View
        style={{
          alignItems: 'center',
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <Button
          disabled={coming}
          label="Answer again"
          onPress={() => setLength(0)}
        />
        <Button
          label="Copy what is selected"
          onPress={async () => {
            const { length: count = 0 } = (await area.current?.copy()) ?? ''

            setCopied(`${count} characters copied`)
          }}
        />
        <Text style={{ color: colors.muted }}>{copied}</Text>
      </View>
    </Card>
  )
}
