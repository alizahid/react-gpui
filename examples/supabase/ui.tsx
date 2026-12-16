import type { Application } from '@react-gpui/core'
import { Text, View } from '@react-gpui/core'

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
