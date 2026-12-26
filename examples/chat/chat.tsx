import type {
  FocusHandle,
  ListHandle,
  VisibleRangeEvent,
} from '@react-gpui/core'
import {
  List,
  MenuBar,
  platform,
  Text,
  useTheme,
  useTrafficLights,
  View,
  Window,
} from '@react-gpui/core'
import { Popover, SelectionArea, TextArea } from '@react-gpui/ui'
import type { ReactNode } from 'react'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { Find, search } from './find'
import { dayOf, timeOf } from './messages'
import { Row } from './row'
import type { Section } from './sections'
import { SectionMenu, SectionRail } from './sections'
import { styles } from './styles'
import { Bar, Button, useMenu } from './ui'
import { useChat } from './use-chat'

/** What to try the list with. */
function Try({
  busy,
  coming,
  loaded,
  onClose,
  onComing,
  onLong,
}: {
  busy: boolean
  coming: boolean
  loaded: string
  onClose: () => void
  onComing: () => void
  onLong: () => void
}) {
  const { setTheme, theme } = useTheme()
  const other = theme === 'dark' ? 'light' : 'dark'
  const { onOpen, trigger } = useMenu(onClose)

  return (
    <Popover.Root onChange={onOpen}>
      <Popover.Trigger {...trigger} style={styles.button}>
        <Text>Try ▾</Text>
      </Popover.Trigger>
      <Popover.Popup
        align="end"
        aria-label="Try"
        offset={6}
        style={[styles.popup, { width: 270 }]}
      >
        <Popover.Close disabled={busy} onClick={onLong} style={styles.button}>
          <Text>Ask for a long answer</Text>
        </Popover.Close>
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
  // What the rows are given goes by this one, as `writing` is another with every word.
  const busy = Boolean(writing)
  const list = useRef<ListHandle>(null)
  const field = useRef<FocusHandle>(null)
  const [draft, setDraft] = useState('')
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set())

  const last = messages.length - 1
  const oldest = messages[0].id
  const newest = messages[last].id
  // The compiler does not keep this one: it cannot tell that `at` and `findIndex` below leave it
  // as it is.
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

    // The list follows only at its very end, and that is a few pixels further.
    if (there && !atEnd) {
      list.current?.scrollToEnd()
    }

    setAtEnd(there)

    if (there) {
      setSeen(newest)
    }
    if (start < 20) {
      chat.older()
    }
  }

  const [coming, setComing] = useState(false)
  const receive = useEffectEvent(() => {
    const id = chat.receive()

    // At its very end the list follows by itself. This is for when it is a few pixels short of it.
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

  // The keyboard belongs in the message field. A press anywhere else takes it from there, and some
  // of the buttons go away once they are pressed.
  const back = () => field.current?.focus()

  const latest = () => {
    list.current?.scrollToEnd()
    back()
  }
  const send = (text: string) => {
    chat.send(text)
    setUnread(undefined)
    latest()
  }
  const submit = () => {
    if (draft.trim() && !busy) {
      send(draft.trim())
      setDraft('')
    }
  }
  const stop = () => {
    chat.stop()
    back()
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
    } else {
      // The section starts in a message that is not loaded. The first one that is loads those.
      list.current?.scrollTo({ index: 0 })
    }
  }

  const [query, setQuery] = useState<string>()
  const [match, setMatch] = useState<number>()
  const finder = useRef<FocusHandle>(null)
  const found = search(messages, query ?? '')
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
  const openFind = () => {
    setQuery((now) => now ?? '')
    finder.current?.focus()
  }
  const closeFind = () => {
    setQuery(undefined)
    setMatch(undefined)
    back()
  }

  const answered = messages.findLastIndex(({ role }) => role === 'user') + 1
  const onRetry = (id: number) => {
    chat.retry(id)
    back()
  }
  const onQuote = (text: string) => {
    setDraft((now) => `${text.replaceAll(/^/gmu, '> ')}\n\n${now}`)
    back()
  }
  const onToggle = (id: number) => {
    // At its end the list would stay there, and what was pressed would move up as the steps open.
    if (atEnd && !busy && !open.has(id)) {
      list.current?.scrollBy(-1)
    }

    setOpen((now) => {
      const next = new Set(now)

      if (!next.delete(id)) {
        next.add(id)
      }

      return next
    })
  }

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
                onClick: latest,
              },
              'separator',
              // The message field takes these two keys alone for itself.
              {
                label: 'Scroll Up',
                meta: true,
                shortcut: 'pageup',
                onClick: () => list.current?.scrollBy(-500),
              },
              {
                label: 'Scroll Down',
                meta: true,
                shortcut: 'pagedown',
                onClick: () => list.current?.scrollBy(500),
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
        titlebarTransparent={platform === 'macos'}
        trafficLights={{ x: 16, y: 17 }}
        width={980}
      >
        <View
          onKeyDown={({ key }) => {
            if (key === 'escape' && query !== undefined) {
              closeFind()
            } else if (key === 'escape') {
              stop()
            }
          }}
          style={styles.app}
        >
          <TitleBar>
            <Button
              aria-label="Previous section"
              label="↑"
              onClick={() => step(-1)}
              onMouseUp={back}
            />
            <Button
              aria-label="Next section"
              label="↓"
              onClick={() => step(1)}
              onMouseUp={back}
            />
            <SectionMenu
              current={current}
              onClose={back}
              onGo={jump}
              sections={sections}
            />
            <View style={{ flex: 1 }} />
            <Button label="Find" onClick={openFind} />
            <Try
              busy={busy}
              coming={coming}
              loaded={`${messages.length} messages are loaded${chat.more ? `, and ${oldest} older ones are not yet` : ', which is all of them'}.`}
              onClose={back}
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
              ref={finder}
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

                  const { id } = message
                  const now = writing?.id === id ? writing : undefined

                  return (
                    <Row
                      flash={flash?.id === id ? flash.at : 0}
                      match={match === id}
                      message={now ?? message}
                      onBack={back}
                      onQuote={onQuote}
                      onRetry={index === answered ? onRetry : undefined}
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
            <SectionRail
              current={current}
              onGo={(section) => {
                jump(section)
                back()
              }}
              sections={sections}
            />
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
                  onClick={latest}
                  style={styles.pill}
                />
              </View>
            )}
          </View>
          <View style={styles.composer}>
            <View onMouseUp={back} style={styles.box}>
              <TextArea
                aria-label="Message"
                autoFocus
                autoResize
                maxRows={8}
                onChange={(event) => setDraft(event.value)}
                onSubmit={submit}
                placeholder="Say something. Ask for something long to see it follow."
                ref={field}
                style={styles.draft}
                submitOnEnter
                value={draft}
              />
              {busy ? (
                <Button label="Stop" onClick={stop} />
              ) : (
                <Button
                  disabled={!draft.trim()}
                  label="Send"
                  onClick={submit}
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
