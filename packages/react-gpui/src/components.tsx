import { createContext, createElement, type ReactNode, type Ref, useContext, useEffect, useState } from 'react'

import type { Application, WindowHandle } from './app'
import type { Color } from './colors'
import { call } from './host'
import { type Breakpoints, setBreakpoints, type StyleProp } from './style'

// --- Events ---

export type MouseEvent = {
  type: 'click' | 'mouseDown' | 'mouseUp' | 'mouseMove'
  /** Position in the window, in pixels. */
  x: number
  y: number
  /** Only on `click`. */
  clickCount?: number
  /** `meta` is Command on macOS and Control on Windows and Linux. */
  modifiers: { shift: boolean; control: boolean; alt: boolean; meta: boolean }
}

export type HoverEvent = { type: 'mouseEnter' | 'mouseLeave' }

export type Size = { width: number; height: number }

/** What a `ref` on a host component gives you. */
export type NodeHandle = { readonly id: number }

/** Every handler also gets the app, with the window the event came from as `app.window`. */
type Interactions = {
  onClick?: (event: MouseEvent, app: Application) => void
  onMouseDown?: (event: MouseEvent, app: Application) => void
  onMouseUp?: (event: MouseEvent, app: Application) => void
  onMouseMove?: (event: MouseEvent, app: Application) => void
  onMouseEnter?: (event: HoverEvent, app: Application) => void
  onMouseLeave?: (event: HoverEvent, app: Application) => void
}

// --- App ---

export type AppProps = {
  /**
   * When the app quits. `default` follows the platform: macOS apps stay open with no windows,
   * Windows and Linux apps quit with their last one.
   */
  quitMode?: 'default' | 'lastWindowClosed' | 'explicit'
  /** Extra or replacement window-width breakpoints for styles, in pixels. */
  breakpoints?: Partial<Breakpoints>
  children?: ReactNode
}

/** The root of every app. Its children are `<Window>`s. */
export function App({ quitMode = 'default', breakpoints, children }: AppProps) {
  // Styles are normalised when React commits, which is after this runs.
  setBreakpoints(breakpoints)

  useEffect(() => {
    call('app', { quitMode })
  }, [quitMode])

  return children
}

// --- Window ---

export type WindowProps = {
  title?: string
  /** Initial size, in pixels. Defaults to 800 × 600. */
  width?: number
  height?: number
  /** Initial position. The window is centred on the main display unless both are set. */
  x?: number
  y?: number
  minWidth?: number
  minHeight?: number
  /** The state the window opens in. */
  state?: 'windowed' | 'maximized' | 'fullscreen'
  kind?: 'normal' | 'popUp' | 'floating' | 'dialog'
  resizable?: boolean
  minimizable?: boolean
  movable?: boolean
  /** Whether the window takes focus when it opens. */
  focus?: boolean
  /** Whether the window is visible when it opens. */
  show?: boolean
  /** Hides the system titlebar so the app can draw its own (macOS and Windows). */
  titlebarTransparent?: boolean
  /** `mica` and `micaAlt` are Windows 11 only. */
  background?: 'opaque' | 'transparent' | 'blurred' | 'mica' | 'micaAlt'
  /** Painted behind the window's content. */
  backgroundColor?: Color
  onResize?: (size: Size, app: Application) => void
  /** The window's actions, for code that is not an event handler. */
  ref?: Ref<WindowHandle>
  children?: ReactNode
}

const WindowSize = createContext<Size | null>(null)

/** A native window. Only `title` can change after it opens; the other props are read once. */
export function Window({ children, onResize, ...props }: WindowProps) {
  const [size, setSize] = useState<Size>({ width: props.width ?? 800, height: props.height ?? 600 })

  return createElement(
    'window',
    {
      ...props,
      onResize: (next: Size, app: Application) => {
        setSize(next)
        onResize?.(next, app)
      },
    },
    createElement(WindowSize.Provider, { value: size }, children),
  )
}

/** The size of the window this component is in. Re-renders on every resize. */
export function useWindowSize(): Size {
  const size = useContext(WindowSize)

  if (!size) throw new Error('react-gpui: useWindowSize must be used inside a <Window>')

  return size
}

// --- View ---

export type ViewProps = Interactions & {
  style?: StyleProp
  /** Paints this view after everything else in the window, so it sits on top. For overlays. */
  deferred?: boolean
  /** Lets the view take keyboard focus, which is what the `:focus` style conditions respond to. */
  focusable?: boolean
  ref?: Ref<NodeHandle>
  children?: ReactNode
}

/** The building block: a box with styles and events. GPUI's `div`, but a flex column by default, as in React Native. */
export function View(props: ViewProps) {
  return createElement('view', props)
}

// --- Text ---

export type TextProps = Interactions & {
  /**
   * On a `<Text>` nested in another `<Text>`, only `color`, `backgroundColor`, `fontWeight`,
   * `fontStyle` and `textDecorationLine` apply, and events are ignored.
   */
  style?: StyleProp
  ref?: Ref<NodeHandle>
  children?: ReactNode
}

/** Text. Nest `<Text>` inside `<Text>` to style part of a paragraph. */
export function Text(props: TextProps) {
  return createElement('paragraph', props)
}

// --- Image ---

export type ImageProps = Interactions & {
  /** A file path. */
  src: string
  style?: StyleProp
  ref?: Ref<NodeHandle>
}

/** An image loaded from disk. */
export function Image(props: ImageProps) {
  return createElement('image', props)
}
