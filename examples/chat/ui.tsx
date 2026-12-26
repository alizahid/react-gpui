import { Text } from '@react-gpui/core'
import type { ButtonProps, ScrollbarRootProps } from '@react-gpui/ui'
import { Button as Pressable, Scrollbar } from '@react-gpui/ui'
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

/** A scrollbar over the right edge of the box that it and its `target` are in. */
export function Bar({ target }: Pick<ScrollbarRootProps, 'target'>) {
  return (
    <Scrollbar.Root style={styles.scrollbar} target={target}>
      <Scrollbar.Thumb style={styles.thumb} />
    </Scrollbar.Root>
  )
}
