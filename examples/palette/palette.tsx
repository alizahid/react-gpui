// The launcher itself: the search field, the results and the action panel.

import type {
  FocusHandle,
  UniformListHandle,
  ViewHandle,
} from '@react-gpui/core'
import {
  Text,
  UniformList,
  useTrafficLights,
  useWindowSize,
  View,
} from '@react-gpui/core'
import { Input, Scrollbar, ScrollbarThumb } from '@react-gpui/ui'
import { useEffect, useRef } from 'react'
import type { Command, Match } from './commands'
import { note } from './probe'
import { colors } from './ui'

export const ROW = 40
export const PANEL = 96

/** The title, with what the query matched picked out. */
function Title({ title, hits }: { title: string; hits: number[] }) {
  if (!hits.length) {
    return <Text>{title}</Text>
  }
  const parts: { text: string; hit: boolean; at: number }[] = []
  const hit = new Set(hits)
  for (let at = 0; at < title.length; at += 1) {
    const last = parts.at(-1)
    if (last && last.hit === hit.has(at)) {
      last.text += title[at]
    } else {
      parts.push({ text: title[at] ?? '', hit: hit.has(at), at })
    }
  }
  return (
    <Text>
      {parts.map((part) => (
        <Text
          key={part.at}
          style={part.hit ? { color: colors.brand, fontWeight: 700 } : {}}
        >
          {part.text}
        </Text>
      ))}
    </Text>
  )
}

export function Palette({
  actions,
  matches,
  onActions,
  onClose,
  onQuery,
  onRun,
  onSelect,
  query,
  selected,
}: {
  actions: boolean
  matches: Match[]
  onActions: () => void
  onClose: () => void
  onQuery: (query: string) => void
  onRun: (command: Command) => void
  onSelect: (index: number) => void
  query: string
  selected: number
}) {
  const list = useRef<UniformListHandle>(null)
  const search = useRef<FocusHandle>(null)
  const button = useRef<ViewHandle>(null)
  const size = useWindowSize()
  const lights = useTrafficLights()
  const current = matches[selected]?.command

  useEffect(() => {
    note('palette.size', size)
  }, [size])
  useEffect(() => {
    note('palette.refs', { button: button.current, search: search.current })
  }, [])
  useEffect(() => {
    note('palette.lights', lights)
  }, [lights])

  // The list follows the selection, and new results start at the top.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `matches` is what a new query changes
  useEffect(() => {
    list.current?.scrollToItem(selected)
  }, [selected, matches])

  return (
    <View
      animation={{
        duration: 160,
        easing: 'ease-out-quint',
        from: { opacity: 0, paddingTop: 12 },
        to: { opacity: 1, paddingTop: 0 },
      }}
      // Escape is one of the keys an `<Input>` leaves to the views around it.
      onKeyDown={({ key }) => {
        note('palette.key', key)
        if (key === 'escape') {
          if (query) {
            onQuery('')
          } else {
            onClose()
          }
        }
      }}
      onLayout={() => note('palette.open')}
      // A press on anything that takes no focus takes the keyboard from the field, and then
      // nothing hears a key. So it is given back.
      onMouseUp={() => search.current?.focus()}
      style={{ flex: 1, color: colors.text, fontSize: 14 }}
    >
      <Input
        autoFocus
        onBlur={() => note('palette.blurred')}
        onChange={(event) => onQuery(event.value)}
        onFocus={() => note('palette.focused')}
        onSubmit={() => current && onRun(current)}
        placeholder="Search commands…"
        ref={search}
        style={{ paddingX: 16, paddingY: 14, fontSize: 18 }}
        value={query}
      />
      <View style={{ height: 1, background: colors.surface }} />
      {matches.length ? (
        <View style={{ flex: 1, minHeight: 0 }}>
          <UniformList
            count={matches.length}
            itemKey={(index) => matches[index].command.id}
            onVisibleRangeChange={(range) => note('palette.visible', range)}
            ref={list}
            renderItem={(index) => {
              const item = matches[index]

              return (
                <View
                  focusable={false}
                  onClick={() => onRun(item.command)}
                  onMouseMove={() => index !== selected && onSelect(index)}
                  style={{
                    height: ROW,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginX: 8,
                    paddingX: 10,
                    borderRadius: 8,
                    background:
                      index === selected ? colors.surface : '#00000000',
                  }}
                >
                  <Title hits={item.hits} title={item.command.title} />
                  <Text style={{ color: colors.muted, fontSize: 12 }}>
                    {item.command.subtitle}
                  </Text>
                </View>
              )
            }}
            style={{ flex: 1 }}
          />
          <Scrollbar
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              width: 6,
            }}
            target={list}
          >
            <ScrollbarThumb
              style={{ borderRadius: 3, background: colors.muted }}
            />
          </Scrollbar>
        </View>
      ) : (
        <View style={{ flex: 1, alignItems: 'center', paddingY: 32 }}>
          <Text style={{ color: colors.muted }}>No commands match.</Text>
        </View>
      )}
      <View
        onLayout={({ height }) => note(`panel.${Math.round(height)}`, height)}
        spring={{
          damping: 26,
          stiffness: 300,
          phase: actions,
          from: { height: 0 },
          to: { height: PANEL },
        }}
        style={{
          overflow: 'hidden',
          paddingX: 18,
          gap: 6,
          background: colors.surface,
        }}
      >
        <Text>{current?.title ?? 'Nothing selected'}</Text>
        <Text style={{ color: colors.muted }}>Return: run</Text>
        <Text style={{ color: colors.muted }}>⌘ Return: copy its name</Text>
      </View>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          paddingX: 16,
          paddingY: 8,
          fontSize: 12,
          color: colors.muted,
          background: colors.surface,
        }}
      >
        <Text>{matches.length} commands</Text>
        <Text>↑↓ select · Esc clear or close</Text>
        <View
          onBlur={() => note('button.blurred')}
          onClick={onActions}
          onFocus={() => note('button.focused')}
          ref={button}
          style={{
            paddingX: 6,
            borderRadius: 4,
            background: { default: '#00000000', ':focus': colors.brand },
          }}
        >
          <Text>Actions ⌘J</Text>
        </View>
      </View>
    </View>
  )
}
