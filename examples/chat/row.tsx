import { Clipboard, Text, View } from '@react-gpui/core'
import { Button, Markdown, SelectableText } from '@react-gpui/ui'
import { memo, useEffect, useState } from 'react'
import type { Message } from './messages'
import { timeOf } from './messages'
import { styles } from './styles'

function Action({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Button onClick={onPress} style={styles.action} tabIndex={-1}>
      <Text>{label}</Text>
    </Button>
  )
}

function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (copied) {
      const timer = setTimeout(() => setCopied(false), 1500)

      return () => clearTimeout(timer)
    }
  }, [copied])

  return (
    <Action
      label={copied ? 'Copied' : 'Copy'}
      onPress={() => {
        Clipboard.writeText(text)
        setCopied(true)
      }}
    />
  )
}

/** What was done before the answer, in one line that opens. */
function Steps({
  onToggle,
  open,
  steps,
  working,
}: {
  onToggle: () => void
  open: boolean
  steps: string[]
  working: boolean
}) {
  const count = `${steps.length} step${steps.length === 1 ? '' : 's'}`

  return (
    <>
      <Button
        aria-expanded={open}
        onClick={onToggle}
        style={styles.steps}
        tabIndex={-1}
      >
        <Text>
          {open ? '▾' : '▸'} {working ? steps.at(-1) : `Took ${count}`}
        </Text>
      </Button>
      {open ? (
        <View style={styles.step}>
          {steps.map((step) => (
            <Text key={step}>{step}</Text>
          ))}
        </View>
      ) : null}
    </>
  )
}

export interface RowProps {
  /** When it was jumped to, from which it lights up, or 0. */
  flash: number
  /** Whether it is the one that find is at. */
  match: boolean
  message: Message
  onQuote: (text: string) => void
  /** Only for the last answer. */
  onRetry?: (id: number) => void
  onToggle: (id: number) => void
  /** Whether its steps are shown. It is kept above the list, as a row far from view is gone. */
  open: boolean
  /** Whether it is the first that has not been seen. */
  unread: boolean
  writing: boolean
}

/**
 * A message, with the title and the day that begin with it. They are in its row and not in rows
 * of their own, so that the list still knows its first row once older ones are before it.
 */
export const Row = memo(
  ({
    flash,
    match,
    message,
    onQuote,
    onRetry,
    onToggle,
    open,
    unread,
    writing,
  }: RowProps) => {
    const { at, day, id, role, section, steps, text } = message
    const time = timeOf(at)

    return (
      <View style={styles.column}>
        {flash ? (
          <View
            animation={{
              duration: 1400,
              easing: 'ease-out-quint',
              from: { opacity: 0.35 },
            }}
            key={flash}
            style={styles.flash}
          />
        ) : null}
        {day ? (
          <View style={styles.day}>
            <Text>{day}</Text>
          </View>
        ) : null}
        {section ? (
          <View style={styles.section}>
            <Text aria-level={2} role="Heading" style={styles.title}>
              {section}
            </Text>
            <View style={styles.rule} />
            <Text style={styles.quiet}>{time}</Text>
          </View>
        ) : null}
        {unread ? (
          <View style={styles.row}>
            <View style={[styles.rule, styles.unread]} />
            <Text style={styles.accent}>New</Text>
          </View>
        ) : null}
        <View
          group="message"
          style={[
            styles.message,
            role === 'assistant' && styles.theirs,
            match && styles.match,
          ]}
        >
          {steps.length ? (
            <Steps
              onToggle={() => onToggle(id)}
              open={open}
              steps={steps}
              working={writing && !text}
            />
          ) : null}
          {role === 'user' ? (
            <View style={styles.mine}>
              <SelectableText>{text}</SelectableText>
            </View>
          ) : null}
          {role === 'assistant' && text ? (
            <Markdown
              codeBlockStyle={styles.block}
              codeStyle={styles.code}
              heading2Style={styles.heading}
              linkStyle={styles.link}
              style={styles.markdown}
              tableCellStyle={styles.cell}
              tableStyle={styles.table}
              value={text}
            />
          ) : null}
          {writing || text ? null : <Text style={styles.quiet}>Stopped.</Text>}
          {writing && !text ? (
            <Text
              animation={{
                bounce: true,
                duration: 1200,
                repeat: true,
                to: { opacity: 0.3 },
              }}
              style={[styles.quiet, { opacity: 1 }]}
            >
              Thinking…
            </Text>
          ) : null}
          <View
            style={[
              styles.actions,
              role === 'user' && { justifyContent: 'flex-end' },
            ]}
          >
            {writing ? null : (
              <>
                <Text style={styles.quiet}>{time}</Text>
                <Copy text={text} />
                <Action label="Quote" onPress={() => onQuote(text)} />
                {onRetry ? (
                  <Action label="Try again" onPress={() => onRetry(id)} />
                ) : null}
              </>
            )}
          </View>
        </View>
      </View>
    )
  }
)
