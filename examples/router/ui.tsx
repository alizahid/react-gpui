import type { ViewProps } from '@react-gpui/core'
import { StyleSheet, Text, View } from '@react-gpui/core'

export const styles = StyleSheet.create(({ theme }) => {
  const dark = theme === 'dark'
  const border = dark ? '#334155' : '#cbd5e1'
  const surface = dark ? '#1e293b' : '#f1f5f9'
  const hover = dark ? '#334155' : '#e2e8f0'
  const ink = dark ? '#e2e8f0' : '#0f172a'

  return {
    app: {
      flex: 1,
      flexDirection: 'row',
      background: dark ? '#0f172a' : '#ffffff',
      color: ink,
      fontSize: 14,
    },
    sidebar: {
      width: 160,
      padding: 8,
      gap: 4,
      background: surface,
      borderRightWidth: 1,
      borderColor: border,
    },
    list: {
      width: 220,
      padding: 8,
      gap: 4,
      borderRightWidth: 1,
      borderColor: border,
    },
    pane: { flex: 1, minWidth: 0, padding: 16, gap: 12 },
    toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    title: { fontSize: 20 },
    muted: { fontSize: 12, opacity: 0.6 },
    window: { flex: 1, background: dark ? '#0f172a' : '#ffffff', color: ink },
    status: {
      paddingX: 12,
      paddingY: 4,
      borderTopWidth: 1,
      borderColor: border,
      fontSize: 12,
    },
    form: { gap: 8, alignItems: 'flex-start' },
    input: {
      width: 240,
      padding: 6,
      borderWidth: 1,
      borderRadius: 6,
      borderColor: { default: border, ':focus': '#6366f1' },
    },
    button: {
      paddingX: 10,
      paddingY: 4,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: border,
      background: { default: surface, ':hover': hover },
    },
    item: (chosen: boolean) => ({
      paddingX: 12,
      paddingY: 6,
      borderRadius: 6,
      background: chosen ? '#6366f1' : { ':hover': hover },
      color: chosen ? '#ffffff' : ink,
    }),
  }
})

export function Button({
  label,
  onPress,
}: {
  label: string
  onPress: ViewProps['onClick']
}) {
  return (
    <View onClick={onPress} style={styles.button}>
      <Text>{label}</Text>
    </View>
  )
}
