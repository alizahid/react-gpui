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
      background: dark ? '#0f172a' : '#ffffff',
      color: ink,
      fontSize: 14,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    columns: { flex: 1, flexDirection: 'row', minHeight: 0 },
    toolbar: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
      padding: 8,
      borderBottomWidth: 1,
      borderColor: border,
    },
    sidebar: {
      width: 240,
      background: surface,
      borderRightWidth: 1,
      borderColor: border,
    },
    input: {
      margin: 8,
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
    chosen: { background: '#6366f1', color: '#ffffff' },
    item: (chosen: boolean) => ({
      paddingX: 12,
      paddingY: 6,
      background: {
        default: chosen ? '#6366f1' : surface,
        ':hover': chosen ? '#6366f1' : hover,
      },
      color: chosen ? '#ffffff' : ink,
    }),
    line: {
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      textOverflow: { truncate: '…' },
    },
    muted: { fontSize: 12, opacity: 0.6 },
    pane: { flex: 1, minWidth: 0 },
    editor: { flex: 1, padding: 16 },
    status: {
      paddingX: 12,
      paddingY: 4,
      borderTopWidth: 1,
      borderColor: border,
      fontSize: 12,
    },
  }
})

export function Button({
  chosen,
  label,
  onPress,
}: {
  chosen?: boolean
  label: string
  onPress: Parameters<typeof View>[0]['onClick']
}) {
  return (
    <View onClick={onPress} style={[styles.button, chosen && styles.chosen]}>
      <Text>{label}</Text>
    </View>
  )
}
