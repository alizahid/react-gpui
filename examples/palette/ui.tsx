import { Text, View } from '@react-gpui/core'

export const colors = {
  background: '#1c1c22',
  // Over the blurred window, what is behind shows through.
  glass: '#1c1c22b3',
  surface: '#ffffff14',
  text: '#f4f4f5',
  muted: '#a1a1aa',
  brand: '#8b5cf6',
  good: '#4ade80',
  bad: '#f87171',
} as const

// A window is black until something paints it, and so is text with no colour.
export const page = {
  flex: 1,
  background: colors.background,
  color: colors.text,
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
        paddingX: 12,
        paddingY: 6,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: { default: colors.surface, ':focus': colors.brand },
        background: { default: colors.surface, ':hover': colors.brand },
      }}
    >
      <Text>{label}</Text>
    </View>
  )
}
