import type { Color, StyleProp, ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import type { ReactNode } from 'react'

/** What every text has that a drag selects. It is no control, and holds none. */
export interface SelectableProps
  extends Omit<
    ViewProps,
    | 'children'
    | 'disabled'
    | 'drag'
    | 'dragFiles'
    | 'dragPreview'
    | 'dragType'
    | 'dragWindow'
    | 'focusable'
    | 'onBlur'
    | 'onDragStart'
    | 'onFocus'
    | 'tabIndex'
  > {
  /** What is behind the selected text. Give it some transparency. */
  selectionColor?: Color
}

export interface SelectableTextProps extends SelectableProps {
  /** Text, and `<Text>`s to give a part of it another style. Their `onClick` is not heard. */
  children?: ReactNode
  style?: StyleProp
}

/** A `<Text>` that can be selected with the mouse and copied. */
export const SelectableText =
  requireNativeComponent<SelectableTextProps>('ui.selectable-text')
