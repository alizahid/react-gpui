import type { Color, FocusHandle, KeyEvent } from '@react-gpui/core'
import { platform, Text } from '@react-gpui/core'
import type {
  EditorDiagnostic,
  EditorHandle,
  EditorHighlight,
  EditorMatches,
  EditorSelection,
} from '@react-gpui/ui'
import { Editor, TextField, Toolbar } from '@react-gpui/ui'
import { useContext, useMemo, useRef, useState } from 'react'
import { Button, Card, Colors, spacing } from './kit'

const CODE = `// A block folds at a press beside its first line.
export function total(items: Item[]) {
  var sum = 0

  for (const { price, count } of items) {
    sum += price * count // before tax
  }

  return \`\${sum} EUR\`
}

export const greeting = 'שלום 👋'
`

// Any highlighter will do, as long as it tells where in the text each part is. This one knows
// comments, strings, keywords and numbers.
const PARTS =
  /(?<comment>\/\/.*)|(?<string>'[^'\n]*'|"[^"\n]*"|`[^`]*`)|\b(?<keyword>const|export|for|function|let|of|return|var)\b|\b(?<number>\d+)\b/gu

const themes: Record<'dark' | 'light', Record<string, Color>> = {
  dark: {
    comment: '#94a3b8',
    keyword: '#c4b5fd',
    number: '#fdba74',
    string: '#86efac',
  },
  light: {
    comment: '#64748b',
    keyword: '#7c3aed',
    number: '#c2410c',
    string: '#15803d',
  },
}

const highlight = (
  code: string,
  theme: Record<string, Color>
): EditorHighlight[] =>
  [...code.matchAll(PARTS)].map((match) => {
    const [part = ''] = Object.entries(match.groups ?? {}).find(
      ([, text]) => text !== undefined
    ) ?? ['']

    return {
      color: theme[part],
      end: match.index + match[0].length,
      fontStyle: part === 'comment' ? 'italic' : undefined,
      start: match.index,
    }
  })

const diagnose = (code: string): EditorDiagnostic[] =>
  [...code.matchAll(/\bvar\b/gu)].map((match) => ({
    color: '#f59e0b',
    end: match.index + match[0].length,
    message: 'Use let or const and not var',
    start: match.index,
  }))

export function CodeEditor() {
  const colors = useContext(Colors)
  const editor = useRef<EditorHandle>(null)
  const query = useRef<FocusHandle>(null)
  const [code, setCode] = useState(CODE)
  const [caret, setCaret] = useState<EditorSelection>()
  const [found, setFound] = useState<EditorMatches>()
  const [diagnostic, setDiagnostic] = useState<EditorDiagnostic | null>(null)
  const theme = colors.background === '#0f172a' ? themes.dark : themes.light

  // Made again when the text is another one. Until these get there, those the editor has move along
  // with what is typed.
  const highlights = useMemo(() => highlight(code, theme), [code, theme])
  const diagnostics = useMemo(() => diagnose(code), [code])

  // The editor draws nothing for a search, so Command and F comes here as any key does.
  const onKeyDown = ({ key, modifiers }: KeyEvent) => {
    if (
      key === 'f' &&
      (platform === 'macos' ? modifiers.meta : modifiers.control)
    ) {
      query.current?.focus()
    }
  }

  return (
    <Card title="a code editor" wide>
      {/* The arrow keys go from the field to the buttons too, once the caret is at its end. */}
      <Toolbar.Root
        aria-label="Find and go to"
        style={{
          flexWrap: 'wrap',
          gap: spacing.sm,
        }}
      >
        <TextField
          aria-label="Find"
          onChange={async ({ value }) =>
            setFound(await editor.current?.search(value))
          }
          onSubmit={async () => setFound(await editor.current?.searchNext())}
          placeholder="Find"
          ref={query}
          style={{
            width: 200,
            paddingX: 12,
            paddingY: spacing.sm,
            background: colors.background,
            borderColor: {
              default: colors.border,
              ':focus': colors.brand,
            },
            borderRadius: 8,
            borderWidth: 1,
          }}
        />
        <Toolbar.Group
          aria-label="Go to"
          style={{
            gap: spacing.sm,
          }}
        >
          <Button
            disabled={!found?.count}
            label="Next"
            onPress={async () => setFound(await editor.current?.searchNext())}
          />
          <Button
            label="Line 9"
            onPress={() => {
              editor.current?.goToLine(9)
              editor.current?.focus()
            }}
          />
        </Toolbar.Group>
        <Text
          style={{
            color: colors.muted,
          }}
        >
          {found ? `${found.current} of ${found.count}. ` : ''}
          Line {caret?.line ?? 1}, column {caret?.column ?? 1}
        </Text>
      </Toolbar.Root>
      {/* Tab indents. Escape and then Tab goes on to what is next. */}
      <Editor
        activeLineColor={`${colors.border}80`}
        aria-label="Code"
        diagnostics={diagnostics}
        folding
        highlights={highlights}
        lineNumberColor={colors.muted}
        lineNumbers
        onChange={({ value }) => setCode(value)}
        onDiagnosticHover={({ value }) => setDiagnostic(value)}
        onKeyDown={onKeyDown}
        onSelectionChange={({ value }) => setCaret(value)}
        ref={editor}
        rows={13}
        selectionColor={`${colors.brand}66`}
        style={{
          paddingY: spacing.sm,
          background: colors.background,
          borderColor: {
            default: colors.border,
            ':focus': colors.brand,
          },
          borderRadius: 8,
          borderWidth: 1,
          fontFamily: 'Menlo',
          fontSize: 13,
          lineHeight: 20,
        }}
        tooltip={
          diagnostic && (
            <Text
              style={{
                paddingX: spacing.sm,
                paddingY: 4,
                background: colors.surface,
                borderRadius: 6,
                color: colors.text,
                fontSize: 13,
              }}
            >
              {diagnostic.message}
            </Text>
          )
        }
        value={code}
      />
    </Card>
  )
}
