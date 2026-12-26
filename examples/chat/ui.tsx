import { Text } from '@react-gpui/core'
import type { ButtonProps, ScrollbarRootProps } from '@react-gpui/ui'
import { Button as Pressable, Scrollbar } from '@react-gpui/ui'
import { useRef } from 'react'
import { styles } from './styles'

export function Button({
  label,
  style,
  ...props
}: Omit<ButtonProps, 'children'> & { label: string }) {
  return (
    <Pressable {...props} style={[styles.button, style]}>
      <Text>{label}</Text>
    </Pressable>
  )
}

/**
 * For a menu that closes: calls `back` with the keyboard still on its trigger, and not when what
 * was pressed to close it took the keyboard.
 */
export function useMenu(back: () => void) {
  const held = useRef(false)

  return {
    onOpen: ({ open }: { open: boolean }) => {
      if (!open) {
        // It closes first, and only then does the keyboard move.
        setTimeout(() => held.current && back(), 50)
      }
    },
    trigger: {
      onBlur: () => {
        held.current = false
      },
      onFocus: () => {
        held.current = true
      },
    },
  }
}

/** A scrollbar over the right edge of the box that it and its `target` are in. */
export function Bar({ target }: Pick<ScrollbarRootProps, 'target'>) {
  return (
    <Scrollbar.Root style={styles.scrollbar} target={target}>
      <Scrollbar.Thumb style={styles.thumb} />
    </Scrollbar.Root>
  )
}
