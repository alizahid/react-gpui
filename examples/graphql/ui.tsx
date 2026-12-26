import type { ViewHandle } from '@react-gpui/core'
import { Text, View } from '@react-gpui/core'
import { Scrollbar } from '@react-gpui/ui'
import type { ReactNode } from 'react'
import { useRef } from 'react'
import { colors } from './harness'

export function Button({
  active,
  label,
  onPress,
}: {
  active?: boolean
  label: string
  onPress: () => void
}) {
  return (
    <View
      onClick={onPress}
      style={{
        padding: 6,
        borderWidth: 1,
        borderColor: active ? colors.text : colors.border,
        borderRadius: 6,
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
