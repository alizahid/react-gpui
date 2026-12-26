import type { UniformListHandle } from '@react-gpui/core'
import { Text, UniformList, View } from '@react-gpui/core'
import { HoverCard, Popover } from '@react-gpui/ui'
import { useEffect, useRef, useState } from 'react'
import { styles } from './styles'
import { Bar } from './ui'

export interface Section {
  id: number
  /** Where the message it starts with is in the list. */
  index: number
  title: string
  /** The day of the week and the time. */
  when: string
}

interface SectionsProps {
  /** Which of them the first message that shows is in. */
  current: number
  onGo: (section: Section) => void
  sections: Section[]
}

const ENTRY = 30
/** How many of the marks at the edge there is room for. */
const TICKS = 36

/** The titles of the sections, of which the one `at` a place is in sight. */
function Entries({
  at,
  current,
  onGo,
  sections,
}: SectionsProps & { at: number }) {
  const list = useRef<UniformListHandle>(null)

  useEffect(() => {
    list.current?.scrollToItem(Math.max(0, at), 'center')
  }, [at])

  return (
    <View style={{ width: 300, height: Math.min(sections.length, 14) * ENTRY }}>
      <UniformList
        count={sections.length}
        itemKey={(index) => sections[index].id}
        ref={list}
        renderItem={(index) => {
          const section = sections[index]

          return (
            <View
              aria-selected={index === current}
              onClick={() => onGo(section)}
              style={styles.entry(index === current, index === at)}
            >
              <Text style={[styles.line, { flexShrink: 1 }]}>
                {section.title}
              </Text>
              <Text style={styles.quiet}>{section.when}</Text>
            </View>
          )
        }}
        style={{ flex: 1 }}
      />
      <Bar target={list} />
    </View>
  )
}

/** The section that shows, which opens the list of all of them. */
export function SectionMenu({ current, onGo, sections }: SectionsProps) {
  const [open, setOpen] = useState(false)

  return (
    <Popover.Root onChange={(event) => setOpen(event.open)} open={open}>
      <Popover.Trigger style={styles.button}>
        <Text style={styles.title}>{sections[current]?.title ?? 'Chat'}</Text>
        <Text style={styles.quiet}>
          {current + 1} of {sections.length} ▾
        </Text>
      </Popover.Trigger>
      <Popover.Popup
        align="start"
        aria-label="Sections"
        offset={6}
        style={styles.popup}
      >
        <Entries
          at={current}
          current={current}
          onGo={(section) => {
            setOpen(false)
            onGo(section)
          }}
          sections={sections}
        />
      </Popover.Popup>
    </Popover.Root>
  )
}

/** A mark for each section at the edge of the chat. The pointer on them brings their titles. */
export function SectionRail({ current, onGo, sections }: SectionsProps) {
  /** Which of the sections has the mark that the pointer was last on. */
  const [pointed, setPointed] = useState(current)
  const from = Math.max(
    0,
    Math.min(current - TICKS / 2, sections.length - TICKS)
  )

  return (
    <View style={styles.rail}>
      <HoverCard.Root closeDelay={200} openDelay={80}>
        <HoverCard.Trigger style={styles.ticks}>
          {sections.slice(from, from + TICKS).map((section, at) => (
            <View
              key={section.id}
              onClick={() => onGo(section)}
              onMouseEnter={() => setPointed(from + at)}
              style={styles.tick}
            >
              <View style={styles.mark(from + at === current)} />
            </View>
          ))}
        </HoverCard.Trigger>
        <HoverCard.Popup offset={4} side="left" style={styles.popup}>
          <Entries
            at={pointed}
            current={current}
            onGo={onGo}
            sections={sections}
          />
        </HoverCard.Popup>
      </HoverCard.Root>
    </View>
  )
}
