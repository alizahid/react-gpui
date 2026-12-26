import { Text, View } from '@react-gpui/core'
import type { ScrollbarRootProps } from '@react-gpui/ui'
import { Scrollbar } from '@react-gpui/ui'
import type { ReactNode } from 'react'

export const colors = {
  background: '#0f172a',
  surface: '#1e293b',
  border: '#334155',
  text: '#e2e8f0',
  muted: '#94a3b8',
  brand: '#6366f1',
  good: '#4ade80',
  bad: '#f87171',
} as const

export const box = {
  padding: 8,
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: 8,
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
        borderRadius: 8,
        background: { default: colors.brand, ':hover': '#818cf8' },
      }}
    >
      <Text style={{ color: '#ffffff' }}>{label}</Text>
    </View>
  )
}

export function Row({ children }: { children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
      {children}
    </View>
  )
}

export function Muted({ children }: { children: ReactNode }) {
  return <Text style={{ color: colors.muted }}>{children}</Text>
}

/** A scrollbar over the right edge of the box that it and its `target` are in. */
export function Bar({ target }: Pick<ScrollbarRootProps, 'target'>) {
  return (
    <Scrollbar.Root
      style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 6 }}
      target={target}
    >
      <Scrollbar.Thumb style={{ borderRadius: 3, background: colors.muted }} />
    </Scrollbar.Root>
  )
}
