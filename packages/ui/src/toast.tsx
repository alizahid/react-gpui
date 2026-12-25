import type { Spring } from '@react-gpui/core'
import { app, requireNativeComponent, useWindow } from '@react-gpui/core'
import type { Dispatch, ReactElement, ReactNode, SetStateAction } from 'react'
import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react'
import type { ControlProps, GroupProps, Handler } from './control'

export interface ToastStackProps
  extends Omit<GroupProps, 'disabled' | 'onLayout'> {
  /**
   * Which side of the window it is at, along its top or bottom.
   * @default 'end'
   */
  align?: 'start' | 'center' | 'end'
  /**
   * How long a toast is `:entering`, and how long one that was taken away is `:exiting`, in
   * milliseconds. The stack takes as long to open and to close.
   * @default 300
   */
  duration?: number
  /**
   * How far it is from the edges of the window, in pixels.
   * @default 0
   */
  offset?: number
  /**
   * How much of each toast shows behind the one in front of it, in pixels.
   * @default 14
   */
  peek?: number
  /**
   * Where in the window it is. The newest toast is at that edge.
   * @default 'bottom'
   */
  side?: 'top' | 'bottom'
  /**
   * How many of them are seen while the stack is closed.
   * @default 3
   */
  visible?: number
}

const NativeStack = requireNativeComponent<
  ToastStackProps & { onHold: Handler<{ held: boolean }> }
>('ui.toast-stack')

const InStack = createContext({ duration: 0, held: false })
const Exiting = createContext(false)

/** The toasts there are now, with those that are on their way out where they were. */
function merge(drawn: ReactElement[], now: ReactElement[]) {
  const here = new Set(now.map(({ key }) => key))
  const all = [...now]

  for (const [at, toast] of drawn.entries()) {
    if (!here.has(toast.key)) {
      all.splice(at, 0, toast)
    }
  }

  return all
}

const list = (children: ReactNode) =>
  Children.toArray(children).filter((child) => isValidElement(child))

/** Keeps a toast that was taken away for as long as its exit has. */
function Place({
  children,
  exiting,
  id,
  setDrawn,
}: {
  children: ReactElement
  exiting: boolean
  id: string | null
  setDrawn: Dispatch<SetStateAction<ReactElement[]>>
}) {
  const { duration } = useContext(InStack)

  useEffect(() => {
    if (exiting) {
      const timer = setTimeout(
        () => setDrawn((drawn) => drawn.filter(({ key }) => key !== id)),
        duration
      )

      return () => clearTimeout(timer)
    }
  }, [duration, exiting, id, setDrawn])

  return <Exiting value={exiting}>{children}</Exiting>
}

/**
 * Where the toasts of a window are, over everything else in it, wherever it is written. They are
 * behind each other, the last in front, and apart by the `gap` of its style while the pointer or
 * the keyboard is in them. Give it a `width`.
 *
 * What is directly in it are `Toast`s, or components of the app's that are one, each with a
 * `key`. One the app no longer has there stays until its exit is over, as it was last.
 */
export function ToastStack({
  align = 'end',
  children,
  duration = 300,
  offset = 0,
  peek = 14,
  side = 'bottom',
  visible = 3,
  ...props
}: ToastStackProps) {
  const [held, setHeld] = useState(false)
  const [given, setGiven] = useState(children)
  const [drawn, setDrawn] = useState(() => list(children))
  const here = new Set(list(children).map(({ key }) => key))

  if (given !== children) {
    setGiven(children)
    setDrawn(merge(drawn, list(children)))
  }

  return (
    <NativeStack
      {...props}
      align={align}
      duration={duration}
      offset={offset}
      onHold={(event) => setHeld(event.held)}
      peek={peek}
      side={side}
      visible={visible}
    >
      <InStack value={{ duration, held }}>
        {drawn.map((toast) => (
          <Place
            exiting={!here.has(toast.key)}
            id={toast.key}
            key={toast.key}
            setDrawn={setDrawn}
          >
            {toast}
          </Place>
        ))}
      </InStack>
    </NativeStack>
  )
}

export interface ToastEvent {
  type: 'close'
}

// It keeps Escape, and it is never off.
export interface ToastProps
  extends Omit<ControlProps, 'disabled' | 'onKeyDown' | 'role' | 'spring'> {
  /**
   * When its time is up, or Escape is pressed with the keyboard in it. It stays until the app
   * takes it out of the `ToastStack`.
   */
  onClose?: Handler<ToastEvent>
  /**
   * What it is to a screen reader. A `Status` is read out once what is being said is over, and an
   * `Alert` at once.
   * @default 'Status'
   */
  role?: 'Alert' | 'Status'
  /**
   * How it comes and goes: from the styles in `from` to its own, and back to them at its exit.
   * The toast sets the `phase`.
   */
  spring?: Omit<Spring, 'phase'>
  /**
   * How long it is there, in milliseconds, before `onClose`. The time stops while the pointer or
   * the keyboard is in the stack and while the window is not the one in use. Another number
   * starts it over. Without one the toast stays.
   */
  timeout?: number
}

const NativeToast = requireNativeComponent<
  Omit<ToastProps, 'role' | 'spring' | 'timeout'> & {
    alert: boolean
    closes: boolean
    entering: boolean
    exiting: boolean
    spring?: Spring
  }
>('ui.toast')

/**
 * Something that has happened, in a `ToastStack`. `:entering` is for the time it takes to come,
 * and `:exiting` for the time it takes to go. Tab comes to it, and a press on it leaves the
 * keyboard where it is.
 */
export function Toast({
  onClose,
  onLayout,
  role = 'Status',
  spring,
  timeout,
  ...props
}: ToastProps) {
  const { duration, held } = useContext(InStack)
  const exiting = useContext(Exiting)
  const [seen, setSeen] = useState(false)
  const [entering, setEntering] = useState(true)
  const left = useRef(timeout)
  const window = useWindow()
  const close = useEffectEvent(() =>
    onClose?.({ type: 'close' }, { ...app, window })
  )

  useEffect(() => {
    if (seen) {
      const timer = setTimeout(() => setEntering(false), duration)

      return () => clearTimeout(timer)
    }
  }, [duration, seen])

  useEffect(() => {
    // One that is back before its exit was over starts over too.
    left.current = exiting ? undefined : timeout
  }, [exiting, timeout])

  useEffect(() => {
    // Nothing is left once `onClose` has been called, if the app lets it stay. `Infinity` is no
    // time, and `setTimeout` would take it for 0.
    if (
      !Number.isFinite(timeout) ||
      left.current === undefined ||
      held ||
      exiting
    ) {
      return
    }

    const from = performance.now()
    const timer = setTimeout(() => {
      left.current = undefined
      close()
    }, left.current)

    return () => {
      clearTimeout(timer)

      if (left.current !== undefined) {
        left.current -= performance.now() - from
      }
    }
  }, [exiting, held, timeout])

  return (
    <NativeToast
      {...props}
      alert={role === 'Alert'}
      closes={onClose !== undefined}
      entering={entering && !exiting}
      exiting={exiting}
      onClose={onClose}
      // It is drawn where it comes from first, and goes from there.
      onLayout={(event, from) => {
        setSeen(true)
        onLayout?.(event, from)
      }}
      spring={spring && { ...spring, phase: seen && !exiting }}
    />
  )
}
