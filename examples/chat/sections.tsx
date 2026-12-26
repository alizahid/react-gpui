import type { UniformListHandle } from '@react-gpui/core'
import { Text, UniformList, View } from '@react-gpui/core'
import { HoverCard, Select } from '@react-gpui/ui'
import { useEffect, useRef, useState } from 'react'
import { styles } from './styles'
import { Bar, useMenu } from './ui'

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
              focusable={false}
              onClick={() => onGo(section)}
              style={[
                styles.entry,
                { height: ENTRY },
                index === current && styles.current,
                index === at && styles.pointed,
              ]}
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
export function SectionMenu({
  current,
  onClose,
  onGo,
  sections,
}: SectionsProps & { onClose: () => void }) {
  // None if it starts in a message that is not loaded.
  const shown = sections.find((_, index) => index === current)
  const { onOpen, trigger } = useMenu(onClose)

  return (
    <Select.Root
      onChange={({ value }) => {
        const to = sections.find(({ id }) => String(id) === value)

        if (to) {
          onGo(to)
        }
      }}
      onOpenChange={onOpen}
      value={shown ? String(shown.id) : null}
    >
      <Select.Trigger {...trigger} aria-label="Section" style={styles.button}>
        <Select.Value placeholder="Earlier" style={styles.title} />
        <Text style={styles.quiet}>
          {shown ? `${current + 1} of ${sections.length} ▾` : '▾'}
        </Text>
      </Select.Trigger>
      <Select.Popup
        aria-label="Sections"
        offset={6}
        style={[styles.popup, { maxHeight: 440, minWidth: 312 }]}
      >
        {sections.map(({ id, title, when }) => (
          <Select.Item
            key={id}
            style={styles.entry}
            text={title}
            value={String(id)}
          >
            <Text style={styles.line}>{title}</Text>
            <Text style={styles.quiet}>{when}</Text>
          </Select.Item>
        ))}
      </Select.Popup>
    </Select.Root>
  )
}

/**
 * A mark for each section at the edge of the chat. The pointer on them brings their titles. It is
 * for the pointer alone: the menu has the same for the keyboard and for a screen reader.
 */
export function SectionRail({ current, onGo, sections }: SectionsProps) {
  // By their ids, as older ones come before them.
  /** The section with the first mark. */
  const [first, setFirst] = useState<number>()
  /** The one with the mark that the pointer was last on. */
  const [pointed, setPointed] = useState<number>()
  const at = Math.max(0, current)
  let from = sections.findIndex(({ id }) => id === first)

  // The marks stay where they are for as long as the section that shows has one, so that a second
  // press at the same place goes to the same section.
  if (from < 0 || at < from || at >= from + TICKS) {
    from = Math.max(0, Math.min(at - TICKS / 2, sections.length - TICKS))
    setFirst(sections[from]?.id)
  }

  return (
    <View aria-hidden style={styles.rail}>
      <HoverCard.Root closeDelay={200} openDelay={80}>
        <HoverCard.Trigger style={styles.ticks}>
          {sections.slice(from, from + TICKS).map((section, index) => (
            <View
              focusable={false}
              key={section.id}
              onClick={() => onGo(section)}
              onMouseEnter={() => setPointed(section.id)}
              style={styles.tick}
            >
              <View style={styles.mark(from + index === current)} />
            </View>
          ))}
        </HoverCard.Trigger>
        <HoverCard.Popup offset={4} side="left" style={styles.popup}>
          <Entries
            at={sections.findIndex(({ id }) => id === pointed)}
            current={current}
            onGo={onGo}
            sections={sections}
          />
        </HoverCard.Popup>
      </HoverCard.Root>
    </View>
  )
}
