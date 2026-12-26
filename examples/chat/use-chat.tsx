import { useRef, useState } from 'react'
import type { Message } from './messages'
import { answerTo, history, message } from './messages'

/** How many messages are there as the app opens, and how many older ones come at a time. */
const FIRST = 4000
const PAGE = 500
const AFTER_SPACE = /(?<=\s)/u

/** The messages, and what is done to them. It stands in for a server and its database. */
export function useChat() {
  const [messages, setMessages] = useState(() => history.slice(-FIRST))
  const [loading, setLoading] = useState(false)
  /** The answer that is being written. It is not in `messages` until it is done. */
  const [writing, setWriting] = useState<Message>()
  const finish = useRef<() => void>(undefined)
  const next = useRef(history.length)
  const oldest = messages[0].id

  const add = (role: Message['role'], text: string) => {
    const one = message(next.current, role, text)

    next.current += 1
    setMessages((now) => [...now, one])

    return one.id
  }

  const stop = () => finish.current?.()

  /** Writes message `id` a few words at a time: first what was done, and then the answer. */
  const answer = (id: number, asked: string) => {
    stop()

    const { steps, text } = answerTo(id, asked)
    const words = text.split(AFTER_SPACE)
    let one = message(id, 'assistant', '')
    let tick = 0

    const timer = setInterval(() => {
      tick += 1

      // A step each half a second, and then some hundred words in one.
      const done = Math.floor(tick / 16)
      const said = Math.max(0, tick - (steps.length + 1) * 16) * 3

      one = {
        ...one,
        steps: steps.slice(0, done),
        text: words.slice(0, said).join(''),
      }

      if (said < words.length) {
        setWriting(one)
      } else {
        stop()
      }
    }, 30)

    setWriting(one)
    finish.current = () => {
      clearInterval(timer)
      finish.current = undefined
      setWriting(undefined)
      setMessages((now) => now.map((other) => (other.id === id ? one : other)))
    }
  }

  return {
    loading,
    messages,
    more: oldest > 0,
    writing,
    /** Loads the messages before the first, as a server would: not at once. */
    older: () => {
      if (loading || oldest === 0) {
        return
      }

      setLoading(true)
      setTimeout(() => {
        setLoading(false)
        setMessages((now) => [
          ...history.slice(Math.max(0, now[0].id - PAGE), now[0].id),
          ...now,
        ])
      }, 700)
    },
    /** Brings a message that nobody asked for, and gives its id. */
    receive: () => add('assistant', answerTo(next.current, '').text),
    /** Writes the answer to the last question again. */
    retry: (id: number) =>
      answer(id, messages.findLast(({ role }) => role === 'user')?.text ?? ''),
    send: (text: string) => {
      add('user', text)
      answer(add('assistant', ''), text)
    },
    stop,
  }
}
