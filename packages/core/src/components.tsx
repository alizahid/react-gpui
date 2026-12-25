import type {
  AriaAttributes,
  DOMAttributes,
  ReactNode,
  Ref,
  SVGAttributes,
} from 'react'
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react'
import type { Application, WindowHandle } from './app'
import { nodeId, windowApp } from './app'
import type { AppStateStatus } from './app-state'
import { call } from './host'
import type { Role } from './role.gen'
import type { Breakpoints, Motion, Runtime, StyleProp } from './style'
import { setBreakpoints } from './style'
import type { Color } from './style.gen'

// --- Motion ---

/** GPUI's easings: how far along an animation is for how much of its time has gone. */
export type Easing =
  | 'ease-in-out'
  | 'ease-out-quint'
  | 'heartbeat'
  | 'linear'
  | 'pulsating'
  | 'quadratic'

/**
 * GPUI's `Animation`: a run from one style to another that takes a set time. It starts when
 * the view is first drawn, and again when the view is made anew, as a new `key` does.
 */
export interface Animation extends Motion {
  /**
   * There and back in the one run, by GPUI's `bounce`: it ends where it started.
   * @default false
   */
  bounce?: boolean
  /** How long one run takes, in milliseconds. */
  duration: number
  /**
   * How it speeds up and slows down. `heartbeat` and `pulsating` end where they start, for a
   * repeat.
   * @default 'linear'
   */
  easing?: Easing
  /**
   * The most frames a second it is drawn at.
   * @default every frame
   */
  maxFps?: number
  /**
   * Whether it runs again when it ends, for as long as the view is there. `synced` keeps it in
   * step with every other synced animation of the same duration in the app.
   * @default false
   */
  repeat?: boolean | 'synced'
  /** Goes in this many equal jumps, as CSS's `steps()` does. */
  steps?: number
}

/**
 * GPUI's spring: the view is between its two styles by a `phase`, and when the `phase`
 * changes it is pulled to the new one from where it is, keeping the speed it has. So it can
 * be turned round halfway. It goes past its ends when it is not damped enough, and numbers
 * and lengths go with it; a colour stops at its ends.
 */
export interface Spring extends Motion {
  /** What slows it. Less than critical and it goes past and comes back. */
  damping: number
  /**
   * What it moves.
   * @default 1
   */
  mass?: number
  /**
   * Where between the two styles it is to be: 0 or `false` is `from`, 1 or `true` is `to`,
   * and a number between or beyond them is that. A view first drawn starts there.
   */
  phase: boolean | number
  /** How hard it is pulled. */
  stiffness: number
}

/**
 * What a `<View>`, a `<Text>` and an `<Image>` take to move. A `<Text>` inside a `<Text>` takes
 * neither. GPUI stills both where its `reduce_motion` is set: what runs once is at its end, and
 * what repeats is at its start.
 */
interface Moves {
  /**
   * Runs its styles from one to another over a time, once or again and again. Text is laid
   * out anew for each frame, so its colour and size run too.
   *
   * A list of them is GPUI's chain: each runs when the one before is done, from where that
   * one went to unless its `from` says, and what one has moved stays where it was left. Only
   * the last can `repeat`: one that repeats sooner holds the chain there, and a chain does
   * not start over.
   */
  animation?: Animation | Animation[]
  /**
   * Keeps its styles between two by a `phase`, and springs to a new one. Where it and an
   * `animation` set the same property, the spring has it.
   */
  spring?: Spring
}

// --- Events ---

export interface DragEvent {
  /** The `dragType` of the view, if it has one. */
  dragType?: string
  type: 'dragStart'
  /** The `drag` of the view, as it was when the drag started. */
  value: unknown
}

export interface DragMoveEvent {
  /** Where this view is in the window, to tell where in it the pointer is, or that it is not. */
  bounds: {
    height: number
    width: number
    x: number
    y: number
  }
  /** The `dragType` of the view that is dragged, if it has one. */
  dragType?: string
  modifiers: MouseEvent['modifiers']
  type: 'dragMove'
  /** The `drag` of the view that is dragged, as it was when the drag started. */
  value: unknown
  /** Where the pointer is, in the window. */
  x: number
  y: number
}

export interface DropEvent {
  /** The `dragType` of the view that was dragged, if it has one. */
  dragType?: string
  modifiers: MouseEvent['modifiers']
  type: 'drop'
  /** The `drag` of the view that was dragged, as it was when the drag started. */
  value: unknown
  /** Where it was dropped, in the window. */
  x: number
  y: number
}

export interface FileDropEvent {
  modifiers: MouseEvent['modifiers']
  /** The files that were dropped: their absolute paths. */
  paths: string[]
  type: 'dropFiles'
  x: number
  y: number
}

export interface MouseEvent {
  /** Only on `click`. */
  clickCount?: number
  /** `meta` is Command on macOS and Control on Windows and Linux. */
  modifiers: {
    shift: boolean
    control: boolean
    alt: boolean
    meta: boolean
  }
  type:
    | 'click'
    | 'contextMenu'
    | 'mouseDown'
    | 'mouseDownOut'
    | 'mouseUp'
    | 'mouseMove'
  /** Position in the window, in pixels. */
  x: number
  y: number
}

export interface KeyEvent {
  /**
   * The key, named as in a menu's `shortcut`: `a`, `1`, `enter`, `escape`, `space`, `tab`,
   * `backspace`, `up`, `f1`. A letter is lower case whether or not Shift is held.
   */
  key: string
  /** `meta` is Command on macOS and Control on Windows and Linux. */
  modifiers: {
    shift: boolean
    control: boolean
    alt: boolean
    meta: boolean
  }
  /** Only on `keyDown`: whether the key is being held down, and this is it repeating. */
  repeat?: boolean
  type: 'keyDown' | 'keyUp'
}

export interface FocusEvent {
  type: 'focus' | 'blur'
}

/** Where a scrolling view is in its content, and the furthest it can go, in pixels. */
export interface ScrollEvent {
  /**
   * Whether the view is on its way somewhere: an animated `scrollTo`, or a snap offset. When it
   * arrives, `onScroll` is called once more, where it stopped, with this `false`.
   */
  animated: boolean
  maxX: number
  maxY: number
  type: 'scroll'
  x: number
  y: number
}

/** The size a view has been laid out at, in pixels. */
export interface LayoutEvent {
  height: number
  type: 'layout'
  width: number
}

/** An image that is ready to show, and its own size in pixels. */
export interface ImageLoadEvent {
  height: number
  type: 'load'
  width: number
}

/** An image that could not be read, fetched or decoded, and why. */
export interface ImageErrorEvent {
  message: string
  type: 'error'
}

export interface HoverEvent {
  type: 'mouseEnter' | 'mouseLeave'
}

export interface Size {
  height: number
  width: number
}

/** What a `ref` on a host component gives you. */
export interface NodeHandle {
  readonly id: number
}

/** What a `ref` on a `<View>` or a `<TextBox>` gives you. */
export interface FocusHandle extends NodeHandle {
  /** Gives the keyboard up, if it has it. */
  blur: () => void
  /**
   * Takes the keyboard. It does nothing on a view that is not `focusable`, or on anything
   * `disabled`.
   */
  focus: () => void
  /**
   * Scrolls the views around it, the nearest first, as little as shows it. `focus()` does the
   * same, and so does Tab when it moves the keyboard here.
   */
  scrollIntoView: () => void
}

/** What a `ref` on a `<View>` gives you. */
export interface ViewHandle extends FocusHandle {
  /**
   * Scrolls a view whose `overflow` is `scroll` by a distance, in pixels. A `scrollTo` that is
   * still under way goes on, to a place moved by the same distance: this is for keeping what is
   * in view where it is when the content before it changes size.
   */
  scrollBy: (by: { x?: number; y?: number }) => void
  /**
   * Scrolls a view whose `overflow` is `scroll` to a place in its content, in pixels from its
   * start. An axis left out stays where it is, and a place past the end is the end, so
   * `scrollTo({ y: Infinity })` is the bottom. `animated` takes it there over a few frames.
   */
  scrollTo: (to: { animated?: boolean; x?: number; y?: number }) => void
}

/** GPUI's `ObjectFit`. */
export type ObjectFit = 'fill' | 'contain' | 'cover' | 'scale-down' | 'none'

/**
 * What a screen reader is told. `role` is one of GPUI's, and each `aria-*` prop is named as
 * GPUI's method for it is. They change nothing that is drawn or what the mouse and keyboard
 * do.
 */
export interface AccessibilityProps {
  // HTML's names for what has GPUI's name here. TypeScript lets any `aria-*` attribute by
  // unless it is declared, and these would do nothing, so they are declared as never there.
  'aria-checked'?: never
  /** More about it than its name, read after it. */
  'aria-description'?: string
  /** Says it is turned off. A `disabled` view or field says so without it. */
  'aria-disabled'?: boolean
  /** Whether what it opens is open. */
  'aria-expanded'?: boolean
  /** Keeps it, and all that is in it, from a screen reader. */
  'aria-hidden'?: boolean
  /**
   * Its name. Without one, a button, link or menu item is named by the text in it. An `<Image>`
   * or `<Svg>` without one is taken to be decoration.
   */
  'aria-label'?: string
  /** The level of a `Heading`, from 1. */
  'aria-level'?: number
  /** The most a slider, meter or progress bar goes to. */
  'aria-max-numeric-value'?: number
  /** The least a slider, meter or progress bar goes to. */
  'aria-min-numeric-value'?: number
  /** Where a slider, meter or progress bar is. */
  'aria-numeric-value'?: number
  /** Whether it is the one chosen, as a tab or an option can be. */
  'aria-selected'?: boolean
  /**
   * Whether a checkbox, radio button or switch is on. `mixed` is a checkbox for several things
   * of which some are on, which VoiceOver on macOS reads as on.
   */
  'aria-toggled'?: boolean | 'mixed'
  /** What is read for the value, when the number alone would not say it. */
  'aria-value'?: string
  'aria-valuemax'?: never
  'aria-valuemin'?: never
  'aria-valuenow'?: never
  'aria-valuetext'?: never
  /**
   * What it is. Without one, what has an `onClick` is a `Button`, a `<Text>` is a `Label`, and a
   * `<TextBox>` is a `TextInput`, `MultilineTextInput` or `PasswordInput`. `GenericContainer`,
   * which GPUI never reports, leaves it out.
   */
  role?: Role
}

/** Every handler also gets the app, with the window the event came from as `app.window`. */
interface Interactions extends AccessibilityProps {
  /**
   * Paints the element after the rest of the window, so over it, wherever it is in the tree.
   * GPUI's `deferred`, and the number is its priority: of two, the higher is painted later. A
   * whole number, 0 or more.
   *
   * Being in front, it takes the pointer from what is under it: those views are not hovered
   * and hear no press, click or move while the pointer is on it, the views it is inside
   * included. The wheel still scrolls a view under it. An ancestor's `overflow` no longer
   * clips it.
   */
  deferred?: number
  onClick?: (event: MouseEvent, app: Application) => void
  onMouseDown?: (event: MouseEvent, app: Application) => void
  /**
   * A press anywhere in the window but on this, with any mouse button, on whatever is there.
   * It is called before that press reaches what it is on, so a button that opened something
   * hears of the press that closes it first, and then its own.
   */
  onMouseDownOut?: (event: MouseEvent, app: Application) => void
  onMouseEnter?: (event: HoverEvent, app: Application) => void
  onMouseLeave?: (event: HoverEvent, app: Application) => void
  onMouseMove?: (event: MouseEvent, app: Application) => void
  onMouseUp?: (event: MouseEvent, app: Application) => void
  /**
   * What shows by the pointer when it rests here: any node, styled as any other is. The host
   * waits, puts it by the pointer and inside the window, and takes it away when the pointer
   * leaves or presses. It draws nothing of its own, so a string is bare text, and what is in
   * the tooltip takes no colour or font from what it is on. One that is `disabled` still
   * shows its tooltip. On a `<Text>` inside a `<Text>` it does nothing.
   */
  tooltip?: ReactNode
  /**
   * How long the pointer rests before the `tooltip` shows, in milliseconds.
   * @default 500
   */
  tooltipDelay?: number
  /**
   * An `interactive` tooltip lets the pointer go into it: it stays while the pointer is in it, and
   * for half a second after, so what is in it can be pressed. A `default` one goes as soon as the
   * pointer leaves what it is on. Neither follows the pointer: a tooltip stays where it came up.
   * @default 'default'
   */
  tooltipVariant?: 'default' | 'interactive'
}

/**
 * A host element, with what its `tooltip` shows as its last child, under a node the host keeps
 * out of the layout, and what its `dragPreview` shows after that, under another. The children
 * have the same place with a tooltip and without, so giving one or taking it away does not
 * mount them again.
 */
function element<
  P extends {
    children?: ReactNode
    dragPreview?: ReactNode
    tooltip?: ReactNode
  },
>(type: string, { children, dragPreview, tooltip, ...props }: P) {
  return createElement(
    type,
    props,
    children,
    tooltip ? createElement('tooltip', null, tooltip) : null,
    dragPreview ? createElement('preview', null, dragPreview) : null
  )
}

// --- What packages draw ---

const drawn = new Set<string>()

/** The kind, once the host has said that a package built into it draws this. */
function native(kind: string) {
  if (!drawn.has(kind)) {
    if (!call<boolean>('draws', kind)) {
      throw new Error(`no package built into this app's host draws "${kind}"`)
    }

    drawn.add(kind)
  }

  return kind
}

/**
 * The component for an element that the Rust half of a package draws, by the names of its module
 * and of the element: `requireNativeComponent<ButtonProps>('ui.button')`. React Native's.
 *
 * It hands the Rust half its props and children. Its `style`, `animation`, `spring`, `tooltip`
 * and `ref` are what they are on a `<View>`, and a prop that is a function, as `onChange`, is
 * called when the Rust half sends that event. Any other is sent as JSON. None can be called
 * `events`, which is where the host is told which functions there are.
 */
export function requireNativeComponent<
  Props extends object & { events?: never } = ViewProps,
>(name: string): (props: Props) => ReactNode {
  return (props) => element(native(name), props as ViewProps)
}

// --- App ---

export interface AppProps {
  /** Extra or replacement window-width breakpoints for styles, in pixels. */
  breakpoints?: Partial<Breakpoints>
  children?: ReactNode
  /**
   * When the app quits. `default` follows the platform: macOS apps stay open with no windows,
   * Windows and Linux apps quit with their last one.
   * @default 'default'
   */
  quitMode?: 'default' | 'lastWindowClosed' | 'explicit'
}

/** The root of every app. Its children are `<Window>`s. */
export function App({ quitMode = 'default', breakpoints, children }: AppProps) {
  // Styles are normalised when React commits, which is after this runs.
  setBreakpoints(breakpoints)

  useEffect(() => {
    call('app', {
      quitMode,
    })
  }, [quitMode])

  return children
}

// --- Window ---

export interface WindowProps {
  /**
   * `mica` and `micaAlt` are Windows 11 only.
   * @default 'opaque'
   */
  background?: 'opaque' | 'transparent' | 'blurred' | 'mica' | 'micaAlt'
  /** Painted behind the window's content. */
  backgroundColor?: Color
  children?: ReactNode
  /**
   * Whether the window takes focus when it opens.
   * @default true
   */
  focus?: boolean
  /**
   * Initial height, in pixels.
   * @default 600
   */
  height?: number
  /** @default 'normal' */
  kind?: 'normal' | 'popUp' | 'floating' | 'dialog'
  minHeight?: number
  /** @default true */
  minimizable?: boolean
  minWidth?: number
  /** @default true */
  movable?: boolean
  /**
   * The window was closed: by its close button, a system shortcut or `close()`. Not called
   * when you take the `<Window>` out. It is gone already, so take the `<Window>` out, or give
   * it a new `key` to open it again.
   */
  onClose?: (app: Application) => void
  onResize?: (size: Size, app: Application) => void
  /** The window's actions, for code that is not an event handler. */
  ref?: Ref<WindowHandle>
  /**
   * What `1rem` is in this window, in pixels. Text with no `fontSize` is this size too.
   * @default 16
   */
  remSize?: number
  /** @default true */
  resizable?: boolean
  /**
   * Whether the window is visible when it opens.
   * @default true
   */
  show?: boolean
  /**
   * The state the window opens in.
   * @default 'windowed'
   */
  state?: 'windowed' | 'maximized' | 'fullscreen'
  /**
   * Shows what the app is costing in the window's top right corner, twice a second: frames drawn a
   * second, the time to build a frame, the share of the main thread JavaScript took, and where the
   * system tells, the processor time on all threads and the memory held.
   * @default false
   */
  stats?: boolean
  title?: string
  /**
   * Hides the system titlebar so the app can draw its own (macOS and Windows). The window's
   * content then starts at its top edge, and nothing moves the window but a view with
   * `dragWindow`. `app.window` and the window's `ref` minimize, zoom and close it.
   *
   * On macOS the close, minimize and zoom buttons stay, over the content. `trafficLights` says
   * where, and the room they take is `useTrafficLights()` in a component and
   * `runtime.window.trafficLights` in a `StyleSheet`.
   * @default false
   */
  titlebarTransparent?: boolean
  /**
   * Where the close, minimize and zoom buttons go in a window with `titlebarTransparent`: the
   * top left corner of the first, in pixels from the window's (macOS). They are where the
   * system puts them unless this is set.
   */
  trafficLights?: {
    x: number
    y: number
  }
  /**
   * Initial width, in pixels.
   * @default 800
   */
  width?: number
  /** Initial position. The window is centred on the main display unless both are set. */
  x?: number
  y?: number
}

type TrafficLights = Runtime['window']['trafficLights']

const WindowSize = createContext<Size | null>(null)
// Null is an answer here, so a component outside a window gets undefined.
const Lights = createContext<TrafficLights | undefined>(undefined)
const Handle = createContext<WindowHandle | null>(null)

/** A native window. Only `title` and `remSize` can change after it opens. */
export function Window({ children, onClose, onResize, ...props }: WindowProps) {
  const [size, setSize] = useState<Size>({
    width: props.width ?? 800,
    height: props.height ?? 600,
  })
  const [lights, setLights] = useState<TrafficLights>(null)
  const [self] = useState(() => {
    const id = nodeId()

    return { id, app: windowApp(id) }
  })

  return createElement(
    'window',
    {
      ...props,
      self,
      onClose: (_event: unknown, app: Application) => onClose?.(app),
      onResize: (next: Size, app: Application) => {
        setSize(next)
        onResize?.(next, app)
      },
      // The host says how the window is whenever any of it changes, and this is one part.
      onRuntime: ({ trafficLights: next }: Runtime['window']) =>
        setLights((last) =>
          JSON.stringify(last) === JSON.stringify(next) ? last : next
        ),
    },
    createElement(
      WindowSize.Provider,
      {
        value: size,
      },
      createElement(
        Lights.Provider,
        {
          value: lights,
        },
        createElement(
          Handle.Provider,
          {
            value: self.app.window,
          },
          children
        )
      )
    )
  )
}

/** The size of the window this component is in. Re-renders on every resize. */
export function useWindowSize(): Size {
  const size = useContext(WindowSize)

  if (!size) {
    throw new Error('react-gpui: useWindowSize must be used inside a <Window>')
  }

  return size
}

/**
 * The box around the close, minimize and zoom buttons of the window this component is in,
 * where they sit over its content: `{ x, y, width, height }`, in pixels from the window's top
 * left corner. It is `null` where there are none to keep clear of: on Windows and Linux, in a
 * window without `titlebarTransparent`, in full screen, and for the first render of a window,
 * which has not opened yet. The same as `runtime.window.trafficLights` in a `StyleSheet`.
 */
export function useTrafficLights() {
  const lights = useContext(Lights)

  if (lights === undefined) {
    throw new Error(
      'react-gpui: useTrafficLights must be used inside a <Window>'
    )
  }

  return lights
}

function useHandle(hook: string) {
  const handle = useContext(Handle)

  if (!handle) {
    throw new Error(`react-gpui: ${hook} must be used inside a <Window>`)
  }

  return handle
}

/**
 * The handle of the window this component is in, the same one as the window's `ref`: `close`,
 * `setTitle` and the rest. The window opens when its first render is shown, so call these from
 * an effect or a handler.
 */
export function useWindow(): WindowHandle {
  return useHandle('useWindow')
}

/**
 * Whether the window this component is in is the one in use: `active`, or `background` while
 * another window is in front, of this app or not. The component renders again when it changes.
 * The same as `useWindow().currentState`.
 */
export function useWindowState(): AppStateStatus {
  const window = useHandle('useWindowState')
  const subscribe = useCallback(
    (changed: () => void) => window.addEventListener('change', changed).remove,
    [window]
  )

  return useSyncExternalStore(subscribe, () => window.currentState)
}

// --- View ---

export type ViewProps = Interactions &
  Moves & {
    /**
     * A press of the right mouse button on this, or of what the system counts as one: a click
     * with Control held, on macOS. It is where a menu for this view opens, and the event says
     * where: `<Anchored position={{ x, y }}>`.
     *
     * Of the views under the pointer that have one, only the innermost is called. `onClick`,
     * `onMouseDown` and `onMouseUp` are for the left button alone.
     *
     * The view that was called wears its `:context-menu` styles while its menu is open. The
     * menu is the first `<Anchored>` rendered, or moved, after the press, and the styles last
     * until that is gone. If the press opens none, they last until the next press.
     */
    onContextMenu?: (event: MouseEvent, app: Application) => void
    /**
     * Makes the view one that can be dragged, and is what it carries: what a view it is dropped
     * on gets as the `value` of its `onDrop`. It can be anything, and `undefined` is no drag.
     * GPUI's `on_drag`: the drag starts when the pointer has moved a little with the left button
     * held on the view, and ends where the button is let go, on a view that takes it or not.
     */
    drag?: unknown
    /**
     * Files this is dragged as once the pointer leaves the window, to the file manager or to
     * another app: their paths, found as an `<Image>`'s `src` is. Until then it is a drag like
     * any other, and it is one without a `drag` too, carrying no value. GPUI's
     * `external_drag_payload`, which is on macOS and on Wayland.
     */
    dragFiles?: string[]
    /**
     * A drag of this view started: the pointer has moved a little with the button held on it.
     * What follows the pointer without a `dragPreview` is this view as it is drawn, so a style
     * that changes for the drag changes that too. GPUI does not say when a drag is over: a drop
     * on a view is its `onDrop`, and one let go over nothing is told to no one.
     */
    onDragStart?: (event: DragEvent, app: Application) => void
    /**
     * What follows the pointer while this is dragged, in place of a copy of the view. It is
     * placed as if the view had been picked up where it was pressed, so one that looks like the
     * view sits where the view was. Like a tooltip, it takes no colour or font from the view.
     *
     * Without one, what follows the pointer is the view drawn again: as big as it is and as it
     * looks at rest, without its `:hover` or other states. The view itself stays where it is.
     */
    dragPreview?: ReactNode
    /** What kind of thing `drag` is, for the views that `accept` only some. */
    dragType?: string
    /**
     * The kinds of drag this takes: the `dragType` of one, or of several. Without it, every
     * drag. A drag it does not take gives it no `onDrop`, and its `:drag-reject` styles.
     */
    accept?: string | string[]
    /**
     * Something dragged from a `<View drag>` was dropped on this. GPUI's `on_drop`. Of the
     * views under the pointer that would take it, only the innermost is called.
     *
     * While something is dragged over it, the view wears its `:drag-accept` styles if it would
     * take what that is, and its `:drag-reject` styles if it would not: a drag of a kind it does
     * not `accept`, or files when it has no `onDropFiles`. Its `:drag-over` styles it wears either
     * way, under those two, as does a view that takes no drops at all.
     *
     * None of the drag styles, `:group-drag-over` among them, changes text: its colour, size,
     * weight and the rest. GPUI lays text out before it knows where the pointer is, and those
     * are settled by then. Change the box instead: its background, border, opacity.
     */
    onDrop?: (event: DropEvent, app: Application) => void
    /**
     * The pointer moved while something from a `<View drag>` is dragged, of a kind this
     * `accept`s. GPUI's `on_drag_move`, which is not only for moves over this view: it is called
     * for every one, wherever in the window the pointer is, and says where this view is. So a
     * list can show where a drop would go, and the view dragged can follow its own drag.
     */
    onDragMove?: (event: DragMoveEvent, app: Application) => void
    /**
     * Files dragged in from outside the app, from the file manager say, were dropped on this.
     * `:drag-accept` is for these too, and `:drag-reject` for a `<View drag>` over a view that
     * takes files alone.
     */
    onDropFiles?: (event: FileDropEvent, app: Application) => void
    style?: StyleProp
    /**
     * Turns the view off: none of its events fire, it takes no keyboard focus, and of its style
     * conditions only `:disabled` applies, not `:hover` and the like. The views inside it are not
     * turned off with it.
     * @default false
     */
    disabled?: boolean
    /**
     * Lets the view take keyboard focus, by a click or by Tab, which is what the `:focus` style
     * conditions respond to. While it has focus, Return and Space click it: `onClick` is called.
     *
     * Defaults to true for a view with an `onClick`, so that what can be clicked with the mouse
     * can be with the keyboard, and for one with a `tabIndex`. For any other it is false.
     */
    focusable?: boolean
    /**
     * Makes the view a group: what is inside it can be styled by what the pointer does to all of
     * it, with `:group-hover` and `:group-active` in its own styles. So a row can show a button of
     * its own only while the pointer is somewhere on the row:
     *
     * ```tsx
     * <View group>
     *   <View style={{ opacity: { default: 0, ':group-hover': 1 } }} />
     * </View>
     * ```
     *
     * Inside a group that is inside another, they are about the inner one. To be about an outer
     * one, give that a name and use the name: `group="card"`, then `:group-hover(card)` and
     * `:group-active(card)`. Those are about the nearest group of that name, and the plain two
     * about the nearest group without one.
     *
     * `:group-drag-over` and `:group-drag-over(card)` are the same while something is dragged over
     * the group, whether or not anything in it takes drops.
     *
     * One view follows one group for its hover, one for its press and one for a drag: a style with
     * both `:group-hover` and `:group-hover(card)` is refused. Put one of them on a view inside
     * it.
     * @default false
     */
    group?: boolean | string
    /**
     * Pressing the view and dragging moves the window, and a double click does what one does on
     * the system's title bar. It is for a title bar of your own, in a window with
     * `titlebarTransparent`.
     *
     * A press on something inside it that takes presses is not one on it: a view with `onClick` or
     * `onMouseDown`, or a `<TextBox>`. So buttons in a title bar work as they do anywhere.
     * @default false
     */
    dragWindow?: boolean
    /** When the view gives the keyboard up, or its window stops being the one in front. */
    onBlur?: (event: FocusEvent, app: Application) => void
    /** When the view takes the keyboard, or its window comes to the front while it has it. */
    onFocus?: (event: FocusEvent, app: Application) => void
    /**
     * A key pressed while the keyboard is in this view or in something inside it, a `<TextBox>`
     * included, unless that used the key itself. Nothing hears a key while nothing has focus, and
     * what a key does besides, such as Tab moving on, cannot be stopped from here.
     */
    onKeyDown?: (event: KeyEvent, app: Application) => void
    onKeyUp?: (event: KeyEvent, app: Application) => void
    /**
     * When the view is first laid out, and whenever its size changes after that. It is called
     * after the frame that has the new size, so what it renders shows a frame later.
     */
    onLayout?: (event: LayoutEvent, app: Application) => void
    /**
     * When a view whose `overflow` is `scroll` has moved, by the wheel, its scrollbar or
     * `scrollTo`. For the wheel, the scrollbar and an animated `scrollTo` it is called before the
     * frame that shows the move, so what it renders is in that frame.
     */
    onScroll?: (event: ScrollEvent, app: Application) => void
    ref?: Ref<ViewHandle>
    /**
     * Places in the content, in pixels from its start, where a view whose `overflow` is `scroll`
     * comes to rest: when the wheel or its scrollbar leaves it, it moves to the nearest one, or
     * to its start or its end if that is nearer.
     * They are along the vertical axis if the view scrolls that way, the horizontal if not.
     */
    snapToOffsets?: number[]
    /**
     * A view whose `overflow` is `scroll` shows a thumb over its content while the pointer is on
     * it. `false` hides it.
     * @default true
     */
    scrollbar?: boolean
    /**
     * Where the view comes as Tab moves through the window, as in HTML. Below zero, Tab passes
     * it over, though a click and `ref.focus()` still reach it. Zero is where it is in the tree.
     * Above zero comes before everything at zero, lowest first. Setting it makes the view
     * `focusable`.
     */
    tabIndex?: number
    children?: ReactNode
  }

/** The building block: a box with styles and events. GPUI's `div`, but a flex column by default, as in React Native. */
export function View(props: ViewProps) {
  return element('view', {
    ...props,
    focusable:
      props.focusable ??
      (Boolean(props.onClick) || props.tabIndex !== undefined),
  })
}

// --- Anchored ---

/** A point on the edge of a box: a corner, or the middle of a side. */
export type EdgePoint =
  | 'top-left'
  | 'top'
  | 'top-right'
  | 'left'
  | 'right'
  | 'bottom-left'
  | 'bottom'
  | 'bottom-right'

export type AnchoredProps = Interactions & {
  /**
   * The point of this that is pinned. With `top-left` it goes down and to the right of where it is
   * pinned, with `bottom-right` up and to the left.
   * @default 'top-left'
   */
  anchor?: EdgePoint
  /**
   * The point of the view this is in that it is pinned to. So `anchor="top-left"` with
   * `attach="bottom-left"` is under the view with their left edges in line, and with
   * `attach="top-right"` it is beside it. If it does not fit in the window there, it goes to
   * the other side of the view, when it fits better there.
   */
  attach?: EdgePoint
  /** Moves it from where it is pinned, in pixels. It turns round with it when that changes side. */
  offset?: {
    x?: number
    y?: number
  }
  /**
   * A place in the window to pin it to, in pixels from the window's top left corner, as a
   * mouse event's `x` and `y` are. It is used in place of `attach`.
   */
  position?: {
    x: number
    y: number
  }
  /**
   * Slides it along the edge of the window when it does not fit, in place of turning it round. A
   * number keeps it that many pixels from the edge.
   * @default false
   */
  snap?: boolean | number
  /** What goes round the children: a box that is a column, as a `<View>` is. */
  style?: StyleProp
  ref?: Ref<NodeHandle>
  children?: ReactNode
}

/**
 * Shows its children over the rest of the window, pinned to the view it is in or to a place
 * in the window, and kept inside the window. GPUI's `anchored`. It takes no room in that
 * view, nothing clips it, and it is as big as its children. With no `attach` and no
 * `position` it is at the view's top left corner. Its `deferred` orders one over another.
 *
 * It is there while it is rendered, so what opens and closes it is state:
 * `{open ? <Anchored onMouseDownOut={() => setOpen(false)}>…</Anchored> : null}`. A context
 * menu is one with the `position` an `onContextMenu` gave.
 */
export function Anchored(props: AnchoredProps) {
  return element('anchored', props)
}

// --- Text ---

export type TextProps = Interactions &
  Moves & {
    /**
     * On a `<Text>` nested in another `<Text>`, only `color`, `textBackgroundColor`,
     * `fontWeight`, `fontStyle`, `underline` and `strikethrough` apply, and of the events only
     * `onClick` is heard.
     */
    style?: StyleProp
    ref?: Ref<NodeHandle>
    children?: ReactNode
  }

/**
 * Text. Nest `<Text>` inside `<Text>` to style part of a paragraph, or to make part of it one
 * to click, as a link is.
 */
export function Text(props: TextProps) {
  return element('paragraph', props)
}

// --- TextBox ---

export interface TextEvent {
  type: 'change' | 'submit' | 'focus' | 'blur'
  /** The field's text, after the change. */
  value: string
}

export interface TextBoxProps extends AccessibilityProps {
  /**
   * Takes the keyboard when it first appears.
   * @default false
   */
  autoFocus?: boolean
  /**
   * Makes a `multiline` field as tall as its text, growing and shrinking as that changes. A
   * `maxHeight` stops it growing, from where it scrolls.
   * @default false
   */
  autoResize?: boolean
  /** The text a field starts with when it has no `value`. */
  defaultValue?: string
  /**
   * Takes no typing and no clicks, and Tab passes over it. It looks no different unless its style
   * says so under the `:disabled` condition, which is then the only one that applies.
   * @default false
   */
  disabled?: boolean
  /**
   * Many lines rather than one. The text wraps, Return starts a line, and text that does not fit
   * scrolls. The field is two rows tall unless its style gives it a `height`, or `autoResize`
   * sizes it to its text.
   * @default false
   */
  multiline?: boolean
  onBlur?: (event: TextEvent, app: Application) => void
  /** After every edit, with the new text as `event.value`. */
  onChange?: (event: TextEvent, app: Application) => void
  onFocus?: (event: TextEvent, app: Application) => void
  /** When Return is pressed; in a `multiline` field, Return with Command or Control. */
  onSubmit?: (event: TextEvent, app: Application) => void
  /** Shown, dimmed, while the field is empty. */
  placeholder?: string
  ref?: Ref<FocusHandle>
  /**
   * Shows a bullet for each character and keeps the text off the clipboard, for a password. A
   * `multiline` field is never secure.
   * @default false
   */
  secure?: boolean
  /** The box and the text in it. The `:focus` condition applies while the field has the keyboard. */
  style?: StyleProp
  /** Where the field comes as Tab moves through the window. See `tabIndex` on `<View>`. */
  tabIndex?: number
  /**
   * The field's text. With it the field is controlled, as in React DOM: it shows `value`, so an
   * edit stays only if `onChange` stores it. Leave it out and the field keeps its own text.
   */
  value?: string
}

/**
 * A single-line text field. It is unstyled, like a `<View>`: give it a border and padding.
 * Tab and Shift-Tab move between fields.
 */
export function TextBox(props: TextBoxProps) {
  return createElement('textbox', props)
}

// --- Image ---

export type ImageProps = Interactions &
  Moves & {
    /**
     * When the image could not be shown: the file is not there, the URL did not answer with an
     * image, or it is over 32 MB. It is not tried again until the app is reloaded.
     */
    onError?: (event: ImageErrorEvent, app: Application) => void
    /**
     * The most pixels the image's longer side is decoded to, to spare memory where a large file
     * is drawn small. In the image's pixels, not points: a box 160 wide is sharp on a high-density
     * screen at 320. The shape is kept and nothing is enlarged. Without it the file is decoded at
     * full size.
     *
     * `onLoad` still gives the file's own size. Give the image a size in its `style`: without one
     * it is laid out at the size it was decoded at. SVGs and animations are not affected.
     */
    maxPixelSize?: number
    /** When the image is ready to show, once for each `src`. */
    onLoad?: (event: ImageLoadEvent, app: Application) => void
    /**
     * How the image fills a box that is not its shape. GPUI's `object_fit`. `contain` shows all of
     * it; `cover` fills the box and crops what does not fit; `fill` stretches it; `none` keeps its
     * own size, from the top left corner, and crops the rest; and `scale-down` is `none` for an
     * image that fits and `contain` for one that does not.
     * @default 'contain'
     */
    objectFit?: ObjectFit
    /**
     * What to show, which is one of:
     * - an imported file, `import logo from "./logo.png"`, found the way any import is, so through
     *   the `paths` of `tsconfig.json` too;
     * - a path from the app's root into its `assets` directory, such as `assets/logo.png`;
     * - an `http` or `https` URL, fetched once and kept while the app runs;
     * - an absolute path on disk.
     */
    src: string
    style?: StyleProp
    ref?: Ref<NodeHandle>
  }

export type SvgProps = Interactions &
  // SVG's own attributes, as React spells them: `viewBox`, `fill`, `strokeWidth`.
  Omit<
    SVGAttributes<unknown>,
    | keyof DOMAttributes<unknown>
    | keyof AriaAttributes
    | 'role'
    | 'className'
    | 'style'
  > & {
    /** The drawing, in SVG's elements: `<path>`, `<circle>`, `<g>` and the rest. */
    children?: ReactNode
    ref?: Ref<NodeHandle>
    /**
     * `color` is the colour of the drawing, and where there is none it is the colour text
     * would be there. `width` and `height` are its size, in place of the attributes.
     */
    style?: StyleProp
  }

/**
 * A drawing in one colour, for an icon. GPUI's `svg`. The drawing is the SVG elements
 * inside it, written as they are in an `.svg` file with React's spelling of the attributes:
 *
 * ```tsx
 * <Svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
 *   <path d="M5 12l5 5L20 7" />
 * </Svg>
 * ```
 *
 * Only the shape of the drawing is used: what it paints, and how opaque that is. Its own
 * colours are not, and all of it is the text colour: its `color`, or that of the view it is
 * in, so an icon in a button follows the button's `:hover`. `<Image>` shows an SVG file,
 * in its own colours.
 *
 * It is as big as its `style` says, or else its `width` and `height`, or else its `viewBox`.
 * A component may be among its children as long as what it renders is SVG. A lower case
 * `<svg>` is the same element, which is what an icon library written for the web renders.
 */
export function Svg(props: SvgProps) {
  return element('svg', props)
}

/**
 * An image: PNG, JPEG, GIF, WebP, SVG and more. It is as big as its `style` says, and
 * `objectFit` says how it fills that.
 */
export function Image(props: ImageProps) {
  return element('image', props)
}
