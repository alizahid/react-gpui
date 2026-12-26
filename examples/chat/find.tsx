import type { FocusHandle } from '@react-gpui/core'
import { Text, View } from '@react-gpui/core'
import { TextField } from '@react-gpui/ui'
import type { RefObject } from 'react'
import type { Message } from './messages'
import { styles } from './styles'
import { Button } from './ui'

/** The ids of the messages that have `query` in them, from the oldest on. */
export function search(messages: Message[], query: string) {
  const wanted = query.trim().toLowerCase()

  return wanted
    ? messages
        .filter(({ text }) => text.toLowerCase().includes(wanted))
        .map(({ id }) => id)
    : []
}

/** A little of the text on both sides of what was found. */
function Found({ query, text }: { query: string; text: string }) {
  const line = text.replaceAll(/\s+/gu, ' ')
  const at = line.toLowerCase().indexOf(query.trim().toLowerCase())
  const end = at + query.trim().length

  return at < 0 ? null : (
    <Text style={[styles.quiet, styles.line]}>
      {at > 40 ? '…' : ''}
      {line.slice(Math.max(0, at - 40), at)}
      <Text style={styles.found}>{line.slice(at, end)}</Text>
      {line.slice(end, end + 120)}
    </Text>
  )
}

export function Find({
  at,
  count,
  message,
  onClose,
  onQuery,
  onStep,
  query,
  ref,
}: {
  /** Which of the messages that were found it is at. */
  at: number
  count: number
  message?: Message
  onClose: () => void
  onQuery: (query: string) => void
  onStep: (by: number) => void
  query: string
  ref: RefObject<FocusHandle | null>
}) {
  const back = () => ref.current?.focus()

  return (
    <View style={styles.find}>
      <View style={styles.row}>
        <TextField
          aria-label="Find in the chat"
          autoFocus
          onChange={(event) => onQuery(event.value)}
          onSubmit={() => onStep(-1)}
          placeholder="Find in the chat"
          ref={ref}
          style={styles.field}
          value={query}
        />
        <Text style={styles.quiet}>
          {query.trim() ? `${count ? at + 1 : 0} of ${count}` : ''}
        </Text>
        <Button
          aria-label="Older"
          disabled={!count}
          label="↑"
          onClick={() => onStep(-1)}
          onMouseUp={back}
        />
        <Button
          aria-label="Newer"
          disabled={!count}
          label="↓"
          onClick={() => onStep(1)}
          onMouseUp={back}
        />
        <Button label="Done" onClick={onClose} />
      </View>
      {message ? <Found query={query} text={message.text} /> : null}
    </View>
  )
}
