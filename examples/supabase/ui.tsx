import type { Application, ViewHandle } from '@react-gpui/core'
import { Text, View } from '@react-gpui/core'
import { Scrollbar } from '@react-gpui/ui'
import type { ReactNode } from 'react'
import { useRef } from 'react'

export const colors = {
  background: '#0f172a',
  surface: '#1e293b',
  border: '#334155',
  text: '#e2e8f0',
  muted: '#94a3b8',
  good: '#4ade80',
  bad: '#f87171',
} as const

export const field = {
  padding: 6,
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: 6,
} as const

export function Button({
  label,
  onPress,
}: {
  label: string
  onPress: (event: unknown, app: Application) => void
}) {
  return (
    <View
      onClick={onPress}
      style={{
        ...field,
        background: { default: colors.surface, ':hover': colors.border },
      }}
    >
      <Text>{label}</Text>
    </View>
  )
}

/** What scrolls, with a scrollbar over its right edge. */
export function Scroll({
  children,
  gap,
}: {
  children: ReactNode
  gap?: number
}) {
  const view = useRef<ViewHandle>(null)

  return (
    <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <View ref={view} style={{ flex: 1, gap, overflow: 'scroll' }}>
        {children}
      </View>
      <Scrollbar.Root
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 6 }}
        target={view}
      >
        <Scrollbar.Thumb
          style={{ borderRadius: 3, background: colors.muted }}
        />
      </Scrollbar.Root>
    </View>
  )
}
