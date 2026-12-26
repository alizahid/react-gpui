import type { Application, Color, Style } from '@react-gpui/core'
import { Text, View } from '@react-gpui/core'
import type { ScrollbarRootProps } from '@react-gpui/ui'
import { Button as Pressable, Scrollbar } from '@react-gpui/ui'
import type { ReactNode } from 'react'
import { createContext, useContext } from 'react'

// A design system is plain data, and a theme is a choice between two sets of it.
export const themes: Record<
  'dark' | 'light',
  Record<
    'background' | 'surface' | 'border' | 'text' | 'muted' | 'brand',
    Color
  >
> = {
  dark: {
    background: '#0f172a',
    surface: '#1e293b',
    border: '#334155',
    text: '#e2e8f0',
    muted: '#94a3b8',
    brand: '#6366f1',
  },
  light: {
    background: '#f1f5f9',
    surface: '#ffffff',
    border: '#cbd5e1',
    text: '#0f172a',
    muted: '#64748b',
    brand: '#6366f1',
  },
}

export const spacing = {
  sm: 8,
  md: 16,
  lg: 24,
}

export const Colors = createContext(themes.dark)

export function Card({
  title,
  wide,
  children,
}: {
  title: string
  /** Takes the whole row of the grid the cards are in. */
  wide?: boolean
  children: ReactNode
}) {
  const colors = useContext(Colors)

  return (
    <View
      style={{
        gap: spacing.md,
        padding: spacing.lg,
        background: colors.surface,
        borderWidth: 1,
        borderColor: {
          default: colors.border,
          ':hover': colors.brand,
        },
        borderRadius: 12,
        gridColumn: wide
          ? {
              start: {
                line: 1,
              },
              end: {
                line: -1,
              },
            }
          : {
              start: 'auto',
              end: 'auto',
            },
      }}
    >
      <Text
        style={{
          color: colors.muted,
        }}
      >
        {title}
      </Text>
      {children}
    </View>
  )
}

const over: Style = {
  position: 'absolute',
  top: 2,
  right: 2,
  bottom: 2,
  width: 8,
}

/**
 * A scrollbar for what it is given the `ref` of. Without a `style` it is over the right edge of
 * the box that both are in.
 */
export function Bar({ style = over, ...props }: ScrollbarRootProps) {
  const colors = useContext(Colors)

  return (
    <Scrollbar.Root style={style} {...props}>
      <Scrollbar.Thumb
        style={{
          borderRadius: 4,
          background: {
            default: colors.muted,
            ':dragging': colors.brand,
            ':hover': { default: colors.text, ':dragging': colors.brand },
          },
        }}
      />
    </Scrollbar.Root>
  )
}

export function Button({
  disabled,
  label,
  onPress,
  tooltip,
}: {
  disabled?: boolean
  label: string
  onPress: (app: Application) => void
  tooltip?: ReactNode
}) {
  const colors = useContext(Colors)

  return (
    <Pressable
      // A disabled one fires no events, and of its style conditions only `:disabled` applies.
      disabled={disabled}
      // Every handler gets the app as its second argument, with the window the event came from.
      onClick={(_event, app) => onPress(app)}
      style={{
        paddingX: spacing.md,
        paddingY: spacing.sm,
        borderRadius: 8,
        borderWidth: 2,
        // A ring only when the keyboard brought the focus, not a click.
        borderColor: {
          default: '#0000',
          ':focus-visible': colors.text,
        },
        cursor: {
          default: 'pointing-hand',
          ':disabled': 'arrow',
        },
        opacity: {
          ':disabled': 0.5,
        },
        background: {
          default: colors.brand,
          ':hover': '#818cf8',
          ':active': '#4f46e5',
        },
      }}
      tooltip={tooltip}
    >
      <Text
        style={{
          color: '#fff',
          fontWeight: 600,
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}
