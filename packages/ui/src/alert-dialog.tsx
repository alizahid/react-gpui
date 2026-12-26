import type { DialogPopupProps } from './dialog'
import { DialogRoot, Modal } from './dialog'
import type { OpenProps } from './overlay'

export interface AlertDialogRootProps extends OpenProps {}

/** A `Dialog` that wants an answer. A press beside it does not close it. */
export function AlertDialogRoot(props: AlertDialogRootProps) {
  return <DialogRoot {...props} closeOnPressOutside={false} />
}

/** The alert itself, in the middle of the window. */
export function AlertDialogPopup(props: DialogPopupProps) {
  return <Modal {...props} alert />
}
