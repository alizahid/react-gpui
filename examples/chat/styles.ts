import { StyleSheet } from '@react-gpui/core'

export const styles = StyleSheet.create(({ theme }) => {
  const dark = theme === 'dark'
  const page = dark ? '#1c1c1a' : '#ffffff'
  const raised = dark ? '#2b2b28' : '#f4f3ee'
  const hover = dark ? '#3a3a36' : '#e8e6de'
  const border = dark ? '#3d3d39' : '#dedcd3'
  const ink = dark ? '#ecebe6' : '#1f1f1c'
  const quiet = dark ? '#a3a199' : '#6f6d64'
  const accent = dark ? '#e08a63' : '#c4623a'

  return {
    app: { flex: 1, background: page, color: ink, fontSize: 14 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    fill: { flex: 1, minHeight: 0, minWidth: 0 },
    quiet: { color: quiet, fontSize: 12 },
    line: {
      overflow: 'hidden',
      textOverflow: { truncate: '…' },
      whiteSpace: 'nowrap',
    },

    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      height: 48,
      paddingRight: 12,
      borderBottomWidth: 1,
      borderColor: border,
    },
    button: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-start',
      gap: 6,
      paddingX: 10,
      paddingY: 5,
      borderRadius: 7,
      borderWidth: 1,
      borderColor: { default: '#00000000', ':focus-visible': accent },
      background: {
        default: '#00000000',
        ':hover': hover,
        ':open': hover,
      },
      opacity: { default: 1, ':disabled': 0.4 },
    },
    primary: {
      background: { default: accent, ':hover': accent },
      color: '#ffffff',
    },
    popup: {
      padding: 6,
      borderWidth: 1,
      borderColor: border,
      borderRadius: 10,
      background: raised,
      color: ink,
      fontSize: 13,
    },
    entry: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      paddingLeft: 10,
      paddingRight: 16,
      paddingY: 6,
      borderRadius: 6,
      background: {
        default: '#00000000',
        ':highlighted': hover,
        ':hover': hover,
      },
      color: { default: ink, ':selected': accent },
    },
    current: { color: accent },
    pointed: { background: hover },

    find: {
      gap: 6,
      paddingX: 16,
      paddingY: 8,
      borderBottomWidth: 1,
      borderColor: border,
      background: raised,
    },
    field: {
      flex: 1,
      paddingX: 10,
      paddingY: 6,
      borderWidth: 1,
      borderRadius: 7,
      borderColor: { default: border, ':focus': accent },
      background: page,
    },
    found: { color: accent, fontWeight: 700 },

    // What is said is in a column in the middle, however wide the window is.
    column: {
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
      paddingX: 24,
      paddingY: 4,
      gap: 6,
    },
    section: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingTop: 20,
      paddingBottom: 12,
    },
    title: { fontSize: 15, fontWeight: 600 },
    rule: { flex: 1, height: 1, background: border },
    day: {
      alignSelf: 'center',
      paddingX: 10,
      paddingY: 3,
      marginY: 8,
      borderRadius: 10,
      background: raised,
      color: quiet,
      fontSize: 12,
    },
    unread: { background: accent },
    accent: { color: accent, fontSize: 12, fontWeight: 600 },
    message: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: '#00000000',
    },
    match: { borderColor: accent },
    flash: {
      position: 'absolute',
      inset: 0,
      borderRadius: 10,
      background: accent,
      opacity: 0,
    },
    mine: {
      alignSelf: 'flex-end',
      maxWidth: '85%',
      paddingX: 14,
      paddingY: 9,
      borderRadius: 14,
      background: raised,
    },
    theirs: { paddingX: 8, gap: 8 },
    steps: {
      alignSelf: 'flex-start',
      color: { default: quiet, ':focus-visible': accent },
      fontSize: 13,
    },
    step: {
      paddingLeft: 12,
      borderLeftWidth: 2,
      borderColor: border,
      color: quiet,
      fontFamily: {
        default: 'DejaVu Sans Mono',
        macos: 'Menlo',
        windows: 'Consolas',
      },
      fontSize: 12,
      gap: 4,
    },
    actions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      height: 26,
      opacity: {
        default: 0,
        ':focus-within': 1,
        ':group-hover(message)': 1,
      },
    },
    action: {
      paddingX: 7,
      paddingY: 3,
      borderRadius: 6,
      color: quiet,
      fontSize: 12,
      background: { default: '#00000000', ':hover': hover },
    },

    markdown: { gap: 10, lineHeight: 21 },
    heading: { fontSize: 17, fontWeight: 600 },
    link: { color: accent },
    code: {
      background: raised,
      borderRadius: 4,
      paddingX: 4,
    },
    block: {
      background: raised,
      borderRadius: 8,
      fontSize: 12,
      padding: 12,
    },
    table: { borderColor: border, borderRadius: 8, borderWidth: 1 },
    cell: { borderColor: border, padding: 8 },

    latest: {
      position: 'absolute',
      bottom: 12,
      left: 0,
      right: 0,
      alignItems: 'center',
    },
    pill: {
      paddingX: 14,
      paddingY: 7,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: { default: border, ':focus-visible': accent },
      background: { default: raised, ':hover': hover },
      fontSize: 13,
    },
    loading: {
      position: 'absolute',
      top: 10,
      left: 0,
      right: 0,
      alignItems: 'center',
    },
    rail: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      right: 12,
      justifyContent: 'center',
      display: { default: 'none', '@media (min-width: 860px)': 'flex' },
    },
    ticks: { padding: 8 },
    tick: { alignItems: 'flex-end', width: 22, paddingY: 4 },
    mark: (current: boolean) => ({
      width: current ? 22 : 12,
      height: 2,
      borderRadius: 1,
      background: current ? accent : border,
    }),
    scrollbar: { position: 'absolute', top: 2, right: 2, bottom: 2, width: 7 },
    thumb: {
      borderRadius: 4,
      background: { default: border, ':dragging': accent, ':hover': quiet },
    },

    composer: {
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
      paddingX: 24,
      paddingBottom: 16,
    },
    box: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      padding: 8,
      borderWidth: 1,
      borderRadius: 14,
      borderColor: border,
      background: raised,
    },
    draft: { flex: 1, paddingX: 8, paddingY: 6, lineHeight: 20 },
  }
})
