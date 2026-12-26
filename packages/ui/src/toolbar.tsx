import type { ViewProps } from '@react-gpui/core'
import { requireNativeComponent, View } from '@react-gpui/core'
import type { GroupProps } from './control'

export interface ToolbarRootProps extends Omit<GroupProps, 'disabled'> {
  /**
   * The way the controls go, which says which arrow keys move between them and has them in a row
   * or a column.
   * @default 'horizontal'
   */
  orientation?: 'horizontal' | 'vertical'
}

/**
 * Controls that go together. Left and Right go from one to the next, or Up and Down in a
 * `vertical` one, and from the last to the first. Tab goes through them all the same.
 */
export const ToolbarRoot =
  requireNativeComponent<ToolbarRootProps>('ui.toolbar')

/** Some of the controls of a toolbar, in a row. Its `aria-label` is what they are called together. */
export function ToolbarGroup({ style, ...props }: ViewProps) {
  return (
    <View
      role="Group"
      {...props}
      style={[{ alignItems: 'center', flexDirection: 'row' }, style]}
    />
  )
}
