import type { ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'

export interface ButtonProps
  extends Omit<
    ViewProps,
    'dragWindow' | 'focusable' | 'onScroll' | 'scrollbar' | 'snapToOffsets'
  > {
  /**
   * Takes the keyboard when it first appears, and is scrolled to, as by `ref.focus()`.
   * @default false
   */
  autoFocus?: boolean
}

/**
 * Something to press, by the mouse or with Return and Space while it has the keyboard, and a
 * button to a screen reader. What is inside it is in a row, in its middle.
 */
export const Button = requireNativeComponent<ButtonProps>('ui.button')
