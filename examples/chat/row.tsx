import { Clipboard, Text, View } from '@react-gpui/core'
import { Collapsible, Markdown, SelectableText } from '@react-gpui/ui'
import { memo, useEffect, useState } from 'react'
import type { Message } from './messages'
import { timeOf } from './messages'
import { styles } from './styles'
import { Button } from './ui'

function Copy({ onBack, text }: Pick<RowProps, 'onBack'> & { text: string }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (copied) {
      const timer = setTimeout(() => setCopied(false), 1500)

      return () => clearTimeout(timer)
    }
  }, [copied])

  return (
    <Button
      label={copied ? 'Copied' : 'Copy'}
      onClick={() => {
        Clipboard.writeText(text)
        setCopied(true)
      }}
      onMouseUp={onBack}
      style={styles.action}
    />
  )
}

/** What can be done with a message, while the pointer or the keyboard is on it. */
function Actions({
  message: { at, id, role, text },
  onBack,
  onQuote,
  onRetry,
}: Pick<RowProps, 'message' | 'onBack' | 'onQuote' | 'onRetry'>) {
  return (
    <View
      style={[
        styles.actions,
        role === 'user' && { justifyContent: 'flex-end' },
      ]}
    >
      <Text style={styles.quiet}>{timeOf(at)}</Text>
      {text ? (
        <>
          <Copy onBack={onBack} text={text} />
          <Button
            label="Quote"
            onClick={() => onQuote(text)}
            style={styles.action}
          />
        </>
      ) : null}
      {onRetry ? (
        <Button
          label="Try again"
          onClick={() => onRetry(id)}
          style={styles.action}
        />
      ) : null}
    </View>
  )
}

/** What was done before the answer, in one line that opens. */
function Steps({
  onBack,
  onToggle,
  open,
  steps,
  working,
}: Pick<RowProps, 'onBack'> & {
  onToggle: () => void
  open: boolean
  steps: string[]
  working: boolean
}) {
  const count = `${steps.length} step${steps.length === 1 ? '' : 's'}`

  return (
    <Collapsible.Root onChange={onToggle} open={open} style={{ gap: 8 }}>
      <Collapsible.Trigger onMouseUp={onBack} style={styles.steps}>
        <Text>
          {open ? '▾' : '▸'} {working ? steps.at(-1) : `Took ${count}`}
        </Text>
      </Collapsible.Trigger>
      <Collapsible.Panel style={styles.step}>
        {steps.map((step) => (
          <Text key={step}>{step}</Text>
        ))}
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}

interface RowProps {
  /** When it was jumped to, from which it lights up, or 0. */
  flash: number
  /** Whether it is the one that find is at. */
  match: boolean
  message: Message
  /** Gives the keyboard back to the message field. */
  onBack: () => void
  onQuote: (text: string) => void
  /** Only for the answer to the last message of the user. */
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
 * of their own, so that the place of a message in the list is its place in `messages`.
 */
export const Row = memo(
  ({
    flash,
    match,
    message,
    onBack,
    onQuote,
    onRetry,
    onToggle,
    open,
    unread,
    writing,
  }: RowProps) => {
    const { at, day, id, role, section, steps, text } = message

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
            <Text style={styles.quiet}>{timeOf(at)}</Text>
          </View>
        ) : null}
        {unread ? (
          <View style={styles.row}>
            <View style={[styles.rule, styles.unread]} />
            <Text style={styles.accent}>New</Text>
          </View>
        ) : null}
        <View
          aria-label={role === 'user' ? 'You' : 'Assistant'}
          group="message"
          style={[
            styles.message,
            role === 'assistant' && styles.theirs,
            match && styles.match,
          ]}
        >
          {steps.length ? (
            <Steps
              onBack={onBack}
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
          {writing ? (
            <View style={styles.actions} />
          ) : (
            <Actions
              message={message}
              onBack={onBack}
              onQuote={onQuote}
              onRetry={onRetry}
            />
          )}
        </View>
      </View>
    )
  }
)
