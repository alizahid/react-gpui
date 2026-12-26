import type {
  FocusHandle,
  ListHandle,
  VisibleRangeEvent,
} from '@react-gpui/core'
import {
  List,
  MenuBar,
  Text,
  useTheme,
  useTrafficLights,
  View,
  Window,
} from '@react-gpui/core'
import { Popover, SelectionArea, TextArea } from '@react-gpui/ui'
import type { ReactNode } from 'react'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Find, search } from './find'
import { dayOf, timeOf } from './messages'
import { Row } from './row'
import type { Section } from './sections'
import { SectionMenu, SectionRail } from './sections'
import { styles } from './styles'
import { Bar, Button } from './ui'
import { useChat } from './use-chat'

/** What to try the list with. */
function Try({
  busy,
  coming,
  loaded,
  onComing,
  onLong,
}: {
  busy: boolean
  coming: boolean
  loaded: string
  onComing: () => void
  onLong: () => void
}) {
  const { setTheme, theme } = useTheme()
  const other = theme === 'dark' ? 'light' : 'dark'

  return (
    <Popover.Root>
      <Popover.Trigger style={styles.button}>
        <Text>Try ▾</Text>
      </Popover.Trigger>
      <Popover.Popup
        align="end"
        aria-label="Try"
        offset={6}
        style={[styles.popup, { width: 270 }]}
      >
        <Button
          disabled={busy}
          label="Ask for a long answer"
          onClick={onLong}
        />
        <Button
          label={coming ? 'Stop the messages' : 'Get a message each second'}
          onClick={onComing}
        />
        <Button
          label={`Use the ${other} theme`}
          onClick={() => setTheme(other)}
        />
        <Text style={[styles.quiet, { padding: 10 }]}>{loaded}</Text>
      </Popover.Popup>
    </Popover.Root>
  )
}

function TitleBar({ children }: { children: ReactNode }) {
  const lights = useTrafficLights()

  return (
    <View
      dragWindow
      style={[
        styles.header,
        { paddingLeft: lights ? lights.x * 2 + lights.width : 12 },
      ]}
    >
      {children}
    </View>
  )
}

export function Chat() {
  const chat = useChat()
  const { messages, writing } = chat
  const list = useRef<ListHandle>(null)
  const field = useRef<FocusHandle>(null)
  const [draft, setDraft] = useState('')
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set())

  const last = messages.length - 1
  const oldest = messages[0].id
  const newest = messages[last].id
  const sections = useMemo(
    () =>
      messages.flatMap(({ at, id, section }, index): Section[] =>
        section
          ? [
              {
                id,
                index,
                title: section,
                when: `${dayOf(at).slice(0, 3)} ${timeOf(at)}`,
              },
            ]
          : []
      ),
    [messages]
  )

  // Where the list is. It moves with every row, so what is rendered by it is only what is made
  // of it: whether it is at the end, and in which section.
  const range = useRef({ end: messages.length, start: last })
  const [atEnd, setAtEnd] = useState(true)
  const [within, setWithin] = useState(sections.at(-1)?.id)
  const current = sections.findIndex(({ id }) => id === within)

  // The last message that was there when the end showed, and the first that came when it did not.
  const [seen, setSeen] = useState(newest)
  const [unread, setUnread] = useState<number>()

  const onRange = ({ end, start }: VisibleRangeEvent) => {
    range.current = { end, start }
    setWithin(sections.findLast(({ index }) => index <= start)?.id)

    // The row after the last message shows only at the very end.
    const there = end > messages.length

    setAtEnd(there)

    if (there) {
      setSeen(newest)
    }
    if (start < 20 && chat.more) {
      chat.older()
    }
  }

  const [coming, setComing] = useState(false)
  const receive = useEffectEvent(() => {
    const id = chat.receive()

    if (atEnd) {
      list.current?.scrollToEnd()
    } else if (unread === undefined || unread <= seen) {
      setUnread(id)
    }
  })

  useEffect(() => {
    if (coming) {
      const timer = setInterval(receive, 1000)

      return () => clearInterval(timer)
    }
  }, [coming])

  const send = (text: string) => {
    if (text.trim() && !writing) {
      chat.send(text.trim())
      setDraft('')
      setUnread(undefined)
      list.current?.scrollToEnd()
    }
  }

  // A message that was jumped to lights up, and not again when it next comes into view.
  const [flash, setFlash] = useState<{ at: number; id: number }>()

  useEffect(() => {
    if (flash) {
      const timer = setTimeout(() => setFlash(undefined), 1500)

      return () => clearTimeout(timer)
    }
  }, [flash])

  const jump = ({ id, index }: Section) => {
    list.current?.scrollTo({ index })
    setFlash({ at: Date.now(), id })
  }
  const step = (by: number) => {
    const here = sections[current]
    // Back is first to the start of the section that shows.
    const to =
      by < 0 && here && range.current.start > here.index
        ? here
        : sections[current + by]

    if (to) {
      jump(to)
    } else if (by > 0) {
      list.current?.scrollToEnd()
    }
  }

  const [query, setQuery] = useState<string>()
  const [match, setMatch] = useState<number>()
  const found = useMemo(() => search(messages, query ?? ''), [messages, query])
  const place = found.indexOf(match ?? -1)

  const show = (id: number | undefined) => {
    setMatch(id)

    if (id !== undefined) {
      list.current?.scrollTo({ index: id - oldest })
    }
  }
  const find = (text: string) => {
    const ids = search(messages, text)

    // The nearest one back from what shows.
    setQuery(text)
    show(ids.findLast((id) => id - oldest < range.current.end) ?? ids[0])
  }
  const findNext = (by: number) =>
    show(found[(place + by + found.length) % found.length])
  const openFind = () => setQuery((now) => now ?? '')
  const closeFind = () => {
    setQuery(undefined)
    setMatch(undefined)
    field.current?.focus()
  }

  const onQuote = useCallback((text: string) => {
    setDraft((now) => `${text.replaceAll(/^/gmu, '> ')}\n\n${now}`)
    field.current?.focus()
  }, [])
  const onToggle = useCallback(
    (id: number) =>
      setOpen((now) => {
        const next = new Set(now)

        if (!next.delete(id)) {
          next.add(id)
        }

        return next
      }),
    []
  )

  return (
    <>
      <MenuBar
        items={[
          {
            label: 'Go',
            items: [
              { label: 'Find', meta: true, shortcut: 'f', onClick: openFind },
              {
                label: 'Find Older',
                meta: true,
                shortcut: 'g',
                onClick: () => findNext(-1),
              },
              {
                label: 'Find Newer',
                meta: true,
                shift: true,
                shortcut: 'g',
                onClick: () => findNext(1),
              },
              'separator',
              {
                label: 'Previous Section',
                meta: true,
                shortcut: '[',
                onClick: () => step(-1),
              },
              {
                label: 'Next Section',
                meta: true,
                shortcut: ']',
                onClick: () => step(1),
              },
              {
                label: 'Latest Message',
                meta: true,
                shortcut: 'j',
                onClick: () => list.current?.scrollToEnd(),
              },
            ],
          },
        ]}
      />
      <Window
        height={820}
        minHeight={400}
        minWidth={480}
        title="Chat"
        titlebarTransparent
        trafficLights={{ x: 16, y: 17 }}
        width={980}
      >
        <View
          onKeyDown={({ key }) => {
            if (key === 'escape' && query !== undefined) {
              closeFind()
            } else if (key === 'escape') {
              chat.stop()
            } else if (key === 'pageup') {
              list.current?.scrollBy(-500)
            } else if (key === 'pagedown') {
              list.current?.scrollBy(500)
            }
          }}
          style={styles.app}
        >
          <TitleBar>
            <SectionMenu current={current} onGo={jump} sections={sections} />
            <Button
              aria-label="Previous section"
              label="↑"
              onClick={() => step(-1)}
            />
            <Button
              aria-label="Next section"
              label="↓"
              onClick={() => step(1)}
            />
            <View style={{ flex: 1 }} />
            <Button label="Find" onClick={openFind} />
            <Try
              busy={Boolean(writing)}
              coming={coming}
              loaded={`${messages.length} messages are loaded${chat.more ? `, and ${oldest} older ones are not yet` : ', which is all of them'}.`}
              onComing={() => setComing(!coming)}
              onLong={() => send('Write a long answer.')}
            />
          </TitleBar>
          {query === undefined ? null : (
            <Find
              at={place}
              count={found.length}
              message={place < 0 ? undefined : messages[found[place] - oldest]}
              onClose={closeFind}
              onQuery={find}
              onStep={findNext}
              query={query}
            />
          )}
          <View style={styles.fill}>
            <SelectionArea style={styles.fill}>
              <List
                alignment="bottom"
                aria-label="Messages"
                count={messages.length + 1}
                estimatedItemHeight={110}
                itemKey={(index) => messages[index]?.id ?? 'end'}
                onVisibleRangeChange={onRange}
                ref={list}
                renderItem={(index) => {
                  const message = messages[index]

                  if (!message) {
                    return <View style={{ height: 24 }} />
                  }

                  const { id, role } = message
                  const now = writing?.id === id ? writing : undefined

                  return (
                    <Row
                      flash={flash?.id === id ? flash.at : 0}
                      match={match === id}
                      message={now ?? message}
                      onQuote={onQuote}
                      onRetry={
                        index === last && role === 'assistant'
                          ? chat.retry
                          : undefined
                      }
                      onToggle={onToggle}
                      open={open.has(id)}
                      unread={unread === id}
                      writing={Boolean(now)}
                    />
                  )
                }}
                style={{ flex: 1 }}
              />
            </SelectionArea>
            <Bar target={list} />
            <SectionRail current={current} onGo={jump} sections={sections} />
            {chat.loading ? (
              <View style={styles.loading}>
                <View style={styles.pill}>
                  <Text>Loading older messages…</Text>
                </View>
              </View>
            ) : null}
            {atEnd ? null : (
              <View style={styles.latest}>
                <Button
                  label={newest > seen ? `${newest - seen} new ↓` : 'Latest ↓'}
                  onClick={() => list.current?.scrollToEnd()}
                  style={styles.pill}
                />
              </View>
            )}
          </View>
          <View style={styles.composer}>
            <View style={styles.box}>
              <TextArea
                aria-label="Message"
                autoFocus
                autoResize
                maxRows={8}
                onChange={(event) => setDraft(event.value)}
                onSubmit={({ value }) => send(value)}
                placeholder="Say something. Ask for something long to see it follow."
                ref={field}
                style={styles.draft}
                submitOnEnter
                value={draft}
              />
              {writing ? (
                <Button label="Stop" onClick={chat.stop} />
              ) : (
                <Button
                  disabled={!draft.trim()}
                  label="Send"
                  onClick={() => send(draft)}
                  style={styles.primary}
                />
              )}
            </View>
          </View>
        </View>
      </Window>
    </>
  )
}
