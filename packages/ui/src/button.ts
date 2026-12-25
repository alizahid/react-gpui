import { requireNativeComponent } from '@react-gpui/core'
import type { ControlProps } from './control'

export interface ButtonProps extends ControlProps {}

/**
 * Something to press, by the mouse or with Return and Space while it has the keyboard, and a
 * button to a screen reader. What is inside it is in a row, in its middle.
 */
export const Button = requireNativeComponent<ButtonProps>('ui.button')
