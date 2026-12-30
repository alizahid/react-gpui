import { StyleSheet, Svg, Text, View } from '@react-gpui/core'
import type { ButtonProps } from '@react-gpui/ui'
import { Button as Pressable, Slider } from '@react-gpui/ui'
import { useState } from 'react'

/** `PUBLIC_VOLUME=0 bun dev` starts with everything silent. */
export const VOLUME = Number(process.env.PUBLIC_VOLUME ?? 1)

export const styles = StyleSheet.create(({ theme }) => {
  const dark = theme === 'dark'
  const page = dark ? '#17181c' : '#ffffff'
  const raised = dark ? '#24262c' : '#f3f4f7'
  const hover = dark ? '#32353d' : '#e4e6ec'
  const border = dark ? '#363941' : '#d9dce3'
  const ink = dark ? '#eceef2' : '#1b1d22'
  const quiet = dark ? '#9a9fab' : '#686e7b'
  const accent = dark ? '#f08a6c' : '#c9502d'

  return {
    app: { flex: 1, minHeight: 0, background: page, color: ink, fontSize: 14 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      height: 52,
      paddingX: 16,
      borderBottomWidth: 1,
      borderColor: border,
    },
    tabs: { flexDirection: 'row', gap: 4 },
    panel: { flex: 1, minHeight: 0 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    quiet: { color: quiet, fontSize: 12 },
    accent: { color: accent, fontSize: 12, fontWeight: 600 },
    title: { fontSize: 20, fontWeight: 600 },

    button: {
      gap: 6,
      paddingX: 12,
      paddingY: 7,
      borderWidth: 1,
      borderRadius: 8,
      borderColor: { default: '#00000000', ':focus-visible': accent },
      background: {
        default: raised,
        ':hover': hover,
        ':selected': hover,
      },
    },
    main: {
      paddingX: 14,
      paddingY: 14,
      borderRadius: 24,
      background: { default: accent, ':hover': accent },
      color: '#ffffff',
    },
    // Over a picture, so it is the same in both themes.
    over: {
      paddingX: 8,
      paddingY: 8,
      borderRadius: 18,
      background: { default: '#000000a0', ':hover': '#000000d0' },
      color: '#ffffff',
    },

    slider: { flex: 1, height: 24, marginX: 8 },
    track: { height: 4, borderRadius: 2, background: border },
    indicator: { borderRadius: 2, background: accent },
    thumb: {
      width: 14,
      height: 14,
      borderRadius: 7,
      borderWidth: 2,
      borderColor: { default: accent, ':focus-visible': ink },
      background: page,
    },
    time: { color: quiet, fontFeatureSettings: ['tnum'], fontSize: 12 },

    sounds: { gap: 12, padding: 24, alignItems: 'flex-start' },

    music: {
      flex: 1,
      minHeight: 0,
      flexDirection: 'row',
      gap: 32,
      padding: 24,
    },
    songs: { width: 240, gap: 4 },
    song: {
      flexDirection: 'column',
      alignItems: 'flex-start',
      gap: 2,
      background: {
        default: '#00000000',
        ':hover': hover,
      },
    },
    current: { background: raised },
    player: { flex: 1, minWidth: 0, gap: 16, alignItems: 'center' },
    artwork: { width: 260, height: 260, borderRadius: 16 },
    controls: { width: '100%', maxWidth: 440 },

    post: {
      alignSelf: 'center',
      width: '100%',
      maxWidth: 640,
      gap: 8,
      padding: 16,
    },
    video: {
      alignItems: 'flex-end',
      justifyContent: 'flex-end',
      padding: 10,
      borderRadius: 12,
      background: '#000000',
    },
    backdrop: { background: '#000000b0' },
    popup: {
      width: 720,
      gap: 12,
      padding: 16,
      borderRadius: 16,
      background: page,
    },
  }
})

const icons = {
  muted: 'M4 9v6h4l5 4V5L8 9zM17 10l4 4M21 10l-4 4',
  next: 'M6 6l9 6-9 6zM18 6v12',
  open: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
  pause: 'M8 6v12M16 6v12',
  play: 'M8 5l11 7-11 7z',
  previous: 'M18 6l-9 6 9 6zM6 6v12',
  sound: 'M4 9v6h4l5 4V5L8 9zM17 9a4 4 0 0 1 0 6',
}

/** A button that says its `label`, or one with an icon, which a screen reader calls by it. */
export function Button({
  icon,
  label,
  style,
  ...props
}: Omit<ButtonProps, 'aria-label' | 'children'> & {
  icon?: keyof typeof icons
  label: string
}) {
  return (
    <Pressable {...props} aria-label={label} style={[styles.button, style]}>
      {icon ? (
        <Svg
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          style={{ height: 18, width: 18 }}
          viewBox="0 0 24 24"
        >
          <path d={icons[icon]} />
        </Svg>
      ) : (
        <Text>{label}</Text>
      )}
    </Pressable>
  )
}

/** A value along a line, up to `max`. `onRelease` is told once it is let go. */
export function Line({
  label,
  max,
  onChange,
  onRelease,
  value,
}: {
  label: string
  max: number
  onChange: (value: number) => void
  onRelease?: (value: number) => void
  value: number
}) {
  return (
    <Slider.Root
      aria-label={label}
      max={max}
      onChange={(event) => onChange(event.value)}
      onRelease={(event) => onRelease?.(event.value)}
      step={0}
      style={styles.slider}
      value={value}
    >
      <Slider.Track style={styles.track}>
        <Slider.Indicator style={styles.indicator} />
      </Slider.Track>
      <Slider.Thumb style={styles.thumb} />
    </Slider.Root>
  )
}

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

/** Where a song or a video is. It follows the thumb while that is dragged, and seeks after. */
export function SeekBar({
  duration,
  onSeek,
  position,
}: {
  duration: number
  onSeek: (position: number) => void
  position: number
}) {
  const [drag, setDrag] = useState<number>()
  const at = drag ?? position

  return (
    <View style={[styles.row, { flex: 1 }]}>
      <Text style={styles.time}>{clock(at)}</Text>
      <Line
        label="Position"
        max={duration || 1}
        onChange={setDrag}
        onRelease={(value) => {
          onSeek(value)
          setDrag(undefined)
        }}
        value={at}
      />
      <Text style={styles.time}>{clock(duration)}</Text>
    </View>
  )
}
