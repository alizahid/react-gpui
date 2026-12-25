import type { ViewHandle, ViewProps } from '@react-gpui/core'
import { native, requireNativeComponent } from '@react-gpui/core'
import type { Ref } from 'react'
import { useImperativeHandle, useRef } from 'react'

/** What a `ref` on a `<SelectionArea>` gives you. */
export interface SelectionAreaHandle extends ViewHandle {
  /** Selects nothing. */
  clear: () => void
  /** Puts what is selected on the clipboard, if anything is, and resolves to it. */
  copy: () => Promise<string>
  /** What is selected in the area: `''` when nothing is, or when it is somewhere else. */
  read: () => Promise<string>
}

export interface SelectionAreaProps
  extends Omit<ViewProps, 'dragWindow' | 'ref'> {
  ref?: Ref<SelectionAreaHandle>
}

const ui = native('ui')
const Native = requireNativeComponent<ViewProps>('ui.selection-area')

/**
 * A `<View>` in which the texts are selected together: a drag goes from one `SelectableText`,
 * `Markdown` or `Html` on to the next, and not out of the area.
 */
export function SelectionArea({ ref, ...props }: SelectionAreaProps) {
  const view = useRef<ViewHandle>(null)

  useImperativeHandle(ref, () => {
    const handle = view.current as ViewHandle
    const { id } = handle

    return {
      ...handle,
      clear: () => {
        ui.callAsync('clearSelection', { id })
      },
      copy: () => ui.callAsync<string>('copySelection', { id }),
      read: () => ui.callAsync<string>('readSelection', { id }),
    }
  }, [])

  return <Native {...props} ref={view} />
}
