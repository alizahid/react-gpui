import type { DialogPopupProps } from './dialog'
import { Dialog, Modal } from './dialog'
import type { OpenProps } from './overlay'

// An alert has these of a dialog, under names of its own.
export {
  DialogBackdrop as AlertDialogBackdrop,
  DialogClose as AlertDialogAction,
  DialogClose as AlertDialogCancel,
  DialogDescription as AlertDialogDescription,
  DialogTitle as AlertDialogTitle,
  DialogTrigger as AlertDialogTrigger,
} from './dialog'

export interface AlertDialogProps extends OpenProps {}

/** A `Dialog` that wants an answer. A press beside it does not close it. */
export function AlertDialog(props: AlertDialogProps) {
  return <Dialog {...props} closeOnPressOutside={false} />
}

/** The alert itself, in the middle of the window. */
export function AlertDialogPopup(props: DialogPopupProps) {
  return <Modal {...props} alert />
}
