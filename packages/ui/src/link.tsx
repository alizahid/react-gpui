import { requireNativeComponent } from '@react-gpui/core'
import type { ControlProps } from './control'

export interface LinkProps extends ControlProps {
  /**
   * Where it goes: opened by the app the system has for it, usually the browser, once `onClick`
   * has been called. Leave it out for a link the app follows itself.
   */
  href?: string
}

const Native = requireNativeComponent<LinkProps>('ui.link')

/** Something to press that goes somewhere, and a link to a screen reader. */
export function Link({ href, onClick, ...props }: LinkProps) {
  return (
    <Native
      {...props}
      onClick={(event, app) => {
        // It goes there once this is done, whatever `onClick` does, and if it fails too.
        if (href) {
          app.openUrl(href)
        }

        onClick?.(event, app)
      }}
    />
  )
}
