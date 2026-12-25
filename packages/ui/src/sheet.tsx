import type { DialogPopupProps } from './dialog'
import { Modal } from './dialog'

// A sheet has these of a dialog, under names of its own.
export {
  Dialog as Sheet,
  DialogBackdrop as SheetBackdrop,
  DialogClose as SheetClose,
  DialogDescription as SheetDescription,
  type DialogProps as SheetProps,
  DialogTitle as SheetTitle,
  DialogTrigger as SheetTrigger,
} from './dialog'

export interface SheetPopupProps extends DialogPopupProps {
  /**
   * The side of the window it is at.
   * @default 'right'
   */
  side?: 'bottom' | 'left' | 'right' | 'top'
}

/** The sheet itself, at a side of the window and as long as that is. */
export function SheetPopup({ side = 'right', ...props }: SheetPopupProps) {
  return <Modal {...props} side={side} />
}
