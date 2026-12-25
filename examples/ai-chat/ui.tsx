import { Text, View } from '@react-gpui/core'
import type { ScrollbarProps } from '@react-gpui/ui'
import { Scrollbar, ScrollbarThumb } from '@react-gpui/ui'

export const colors = {
  background: '#0f172a',
  surface: '#1e293b',
  border: '#334155',
  text: '#e2e8f0',
  muted: '#94a3b8',
  good: '#4ade80',
  bad: '#f87171',
} as const

export function Button({
  label,
  onPress,
}: {
  label: string
  onPress: () => void
}) {
  return (
    <View
      onClick={onPress}
      style={{
        padding: 6,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: colors.border,
        background: { default: colors.surface, ':hover': colors.border },
      }}
    >
      <Text>{label}</Text>
    </View>
  )
}

/** A scrollbar over the right edge of the box that it and its `target` are in. */
export function Bar({ target }: Pick<ScrollbarProps, 'target'>) {
  return (
    <Scrollbar
      style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 6 }}
      target={target}
    >
      <ScrollbarThumb style={{ borderRadius: 3, background: colors.muted }} />
    </Scrollbar>
  )
}
