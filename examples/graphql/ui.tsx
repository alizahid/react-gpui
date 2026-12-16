import { Text, View } from '@react-gpui/core'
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
