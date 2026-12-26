import type { ReactNode } from 'react'
import { createContext } from 'react'
import Reconciler from 'react-reconciler'
import {
  DefaultEventPriority,
  DiscreteEventPriority,
  NoEventPriority,
} from 'react-reconciler/constants'
import type { Application } from './app'
import { nodeId, windowApp } from './app'
import { removeWindow, setWindowActive } from './app-state'
import { call, on, send as tell } from './host'
import type { Motion, Rule, Runtime } from './style'
import { currentPlatform, normalizeMotion, normalizeStyle } from './style'
import { currentTheme, setSystemTheme, subscribe } from './theme'

type Props = Record<string, unknown>

interface Instance {
  /** Only on a window: what its ref and the handlers of events inside it receive. */
  app?: Application
  /** What a ref can do. The host ignores them for a node that cannot take the keyboard. */
  blur: () => void
  /**
   * What is inside it, until React puts it on the screen. The host is told of nothing before
   * that: React throws away a render that is interrupted or that suspends, and says nothing.
   */
  children?: Instance[]
  /** Whether its style has a `StyleSheet` style in it, which follows the window's runtime. */
  dynamic?: boolean
  focus: () => void
  /** Hidden before the host had it. */
  hidden?: boolean
  id: number
  parent?: Instance
  props: Props
  /** Only on a window: what the `StyleSheet` styles inside it depend on. */
  runtime?: Runtime
  scrollBy: (by: { x?: number; y?: number }) => void
  scrollIntoView: () => void
  scrollTo: (to: { x?: number; y?: number }) => void
  /** The last props sent to the host, serialised, so unchanged props are not sent again. */
  sent: string
  /** An element inside an `<svg>`: a part of the drawing, whose props are SVG's attributes. */
  svg?: boolean
  /** Only on a piece of text, until the host has it. */
  text?: string
  type: string
}

const ROOT = 0
let dragged: {
  dragType?: unknown
  value?: unknown
} = {}
/** The view it is dragged from, which may be gone by the end of the drag. */
let source: Instance | undefined
const PLAIN: {
  svg?: boolean
} = {}
const DRAWING: typeof PLAIN = {
  svg: true,
}

const instances = new Map<number, Instance>()
/** Instances with new props. They are sent as a commit ends, when each one's window is known. */
const stale = new Set<Instance>()
/** What the host is told at the end of a commit, each command as JSON already. */
let commands: string[] = []

const command = (...parts: unknown[]) => commands.push(JSON.stringify(parts))
let priority: number = NoEventPriority
let dispatching = false

/**
 * An `animation` and a `spring` go between two styles, and the view's own is what either end
 * leaves out, with what `:checked` and the like say while their prop is `true`. A spring's
 * `phase` is a number to the host: `true` is 1.
 */
function motions(out: Props, runtime: () => Runtime) {
  for (const name of ['animation', 'spring']) {
    const motion = out[name] as
      | (Motion & {
          phase?: unknown
        })
      | Motion[]
      | undefined

    if (motion) {
      const own = ((out.style ?? []) as Rule[])
        .filter(({ is }) => !is || is.every((flag) => out[flag] === true))
        .map(({ is: _, ...rule }) => rule)

      out[name] = normalizeMotion(
        name,
        Array.isArray(motion) || motion.phase === undefined
          ? motion
          : {
              ...motion,
              phase: Number(motion.phase),
            },
        own,
        runtime
      )
    }
  }
}

/**
 * Strips what the host cannot use: functions become a list of event names, styles are normalised.
 * Inside an `<svg>` a `style` is not one of ours, and is left out.
 */
function hostProps(props: Props, runtime: () => Runtime, svg?: boolean) {
  const out: Props = {}
  const events: string[] = []

  for (const [key, prop] of Object.entries(props)) {
    if (
      key === 'children' ||
      key === 'ref' ||
      key === 'self' ||
      prop === undefined
    ) {
      continue
    }

    if (key === 'style') {
      if (!svg) {
        out.style = normalizeStyle(prop as never, runtime)
      }
    } else if (typeof prop === 'function') {
      events.push(key[2].toLowerCase() + key.slice(3))
    } else if (key === 'drag') {
      // What is dragged stays here, so it can be anything. The host knows there is something.
      out.drag = true
    } else {
      out[key] = prop
    }
  }

  if (!svg) {
    motions(out, runtime)
  }

  out.events = events

  return out
}

function create(type: string, props: Props, svg?: boolean): Instance {
  // A `<Window>` comes with its id and handle, which its components have had from the start.
  const own = props.self as { id: number; app: Application } | undefined
  const id = own?.id ?? nodeId()
  const instance: Instance = {
    app: own?.app,
    id,
    type,
    props,
    svg,
    children: [],
    sent: '',
    blur: () =>
      call('focus', {
        id,
        focus: false,
      }),
    focus: () =>
      call('focus', {
        id,
        focus: true,
      }),
    scrollBy: ({ x, y }) =>
      call('scroll', {
        id,
        by: true,
        x,
        y,
      }),
    scrollIntoView: () =>
      call('scroll', {
        id,
        show: true,
      }),
    // JSON has no Infinity, which is how the end is asked for. The host stops at the end.
    scrollTo: ({ x, y }) =>
      call('scroll', {
        id,
        x: x && Math.min(x, 1e9),
        y: y && Math.min(y, 1e9),
      }),
  }

  return instance
}

/** Tells the host of an instance and all inside it, the first time React puts it on the screen. */
function mount(instance: Instance) {
  const { children, id, text, type } = instance

  if (!children) {
    return
  }

  instance.children = undefined
  command('create', id, type)

  // React does not say when a piece of text goes, so nothing here may hold one. It has no
  // props and no events to look it up for.
  if (text === undefined) {
    instances.set(id, instance)
    stale.add(instance)
  } else {
    command('text', id, text)
  }

  if (instance.hidden) {
    command('hidden', id, true)
  }

  for (const child of children) {
    mount(child)
    command('append', id, child.id)
  }
}

function hide(instance: Instance, hidden: boolean) {
  if (instance.children) {
    instance.hidden = hidden
  } else {
    command('hidden', instance.id, hidden)
  }
}

/** Whether two styles say the same: the one object, or plain objects of the same plain values. */
function sameStyle(before: unknown, after: unknown) {
  if (before === after) {
    return true
  }
  if (
    typeof before !== 'object' ||
    typeof after !== 'object' ||
    !before ||
    !after ||
    Array.isArray(before) ||
    Array.isArray(after)
  ) {
    return false
  }

  const names = Object.keys(after)

  // A `StyleSheet` style that takes arguments has no names, only a symbol, and is read again.
  if (names.length === 0 || names.length !== Object.keys(before).length) {
    return false
  }

  for (const name of names) {
    const value = (after as Props)[name]

    // A value with fields, or one per condition, is a new object: that is read again.
    if (
      value !== (before as Props)[name] ||
      (typeof value === 'object' && value !== null)
    ) {
      return false
    }
  }

  return true
}

/**
 * Whether the host would be sent the same for both: a render makes new handlers and a new
 * style object for every element, and most of them say what the last ones said.
 */
function sameProps(before: Props, after: Props) {
  const names = Object.keys(after)

  if (names.length !== Object.keys(before).length) {
    return false
  }

  for (const name of names) {
    const [was, is] = [before[name], after[name]]

    if (
      was !== is &&
      name !== 'children' &&
      !(typeof was === 'function' && typeof is === 'function') &&
      !(name === 'style' && sameStyle(was, is))
    ) {
      return false
    }
  }

  return true
}

function update(instance: Instance, props: Props) {
  const same = instance.sent !== '' && sameProps(instance.props, props)

  instance.props = props

  if (!same) {
    stale.add(instance)
  }
}

function windowOf(instance?: Instance) {
  let window = instance

  while (window && window.type !== 'window') {
    window = window.parent
  }

  return window
}

/** The runtime of a window that has not reported its own yet: the size is the one it asked for. */
function initial({ width = 800, height = 600 }: Props = {}): Runtime {
  return {
    platform: currentPlatform(),
    theme: currentTheme(),
    window: {
      width: width as number,
      height: height as number,
      active: true,
      fullscreen: false,
      trafficLights: null,
    },
  }
}

function runtimeOf(instance: Instance) {
  const window = windowOf(instance)

  if (!window) {
    return initial()
  }

  window.runtime ??= initial(window.props)

  return window.runtime
}

function send(instance: Instance) {
  let sent: string

  instance.dynamic = false

  try {
    sent = JSON.stringify(
      hostProps(
        instance.props,
        () => {
          instance.dynamic = true

          return runtimeOf(instance)
        },
        instance.svg
      )
    )
  } catch (error) {
    // A style that cannot be read is reported, and so is a prop that cannot be sent, as a ref
    // or an element given to a package's component. The element keeps the props it had.
    console.error(`<${instance.type}>:`, error)

    return
  }

  if (sent === instance.sent) {
    return
  }

  instance.sent = sent
  commands.push(`["props",${instance.id},${sent}]`)
}

/**
 * The theme, or a window's size or focus, changed. The `StyleSheet` styles inside the window
 * are worked out again and sent to the host; React renders nothing.
 */
function restyle(window: Instance, state = runtimeOf(window).window) {
  const runtime = {
    ...runtimeOf(window),
    theme: currentTheme(),
    window: state,
  }

  if (JSON.stringify(runtime) === JSON.stringify(window.runtime)) {
    return
  }

  window.runtime = runtime

  // ponytail: looks at every instance in the app; index them by window if a large tree resizes slowly.
  for (const instance of instances.values()) {
    if (instance.dynamic && windowOf(instance) === window) {
      send(instance)
    }
  }

  flush()
}

// The theme is the app's, so every window follows it.
subscribe(() => {
  for (const instance of instances.values()) {
    if (instance.type === 'window') {
      restyle(instance)
    }
  }
})

function attach(parent: Instance, child: Instance, before?: Instance) {
  const { children } = parent

  if (children) {
    // It moves if it is in there already.
    if (child.parent === parent && children.includes(child)) {
      children.splice(children.indexOf(child), 1)
    }

    child.parent = parent
    children.splice(
      before ? children.indexOf(before) : children.length,
      0,
      child
    )

    return
  }

  child.parent = parent
  mount(child)

  if (before) {
    command('insert', parent.id, child.id, before.id)
  } else {
    command('append', parent.id, child.id)
  }
}

function flush() {
  for (const instance of stale) {
    send(instance)
  }

  stale.clear()

  if (!commands.length) {
    return
  }

  const batch = commands

  commands = []
  tell('commit', `[${batch.join(',')}]`)
}

interface HostEvent {
  id: number
  /** What the package that draws the element sent. The rest is the host's. */
  sent?: object
  type: string
  window?: number
}

// The host reports an event as { id, type, ...data }; the handler is the matching `on*` prop.
// A menu item is in no window, so the host names the one in front as `window` (0 when there is none).
// What a frame found out, such as the sizes of views, comes as a list: React renders once for it.
on('event', (events: HostEvent | HostEvent[]) => {
  for (const event of [events].flat()) {
    // One handler that throws does not keep the rest of the list from theirs.
    try {
      handle(event)
    } catch (error) {
      console.error(error)
    }
  }
})

function handle({ id, sent, type, window: front, ...event }: HostEvent) {
  // The end of a drag is told to the view it was of, also if the drop has taken that away.
  const target = instances.get(id) ?? (type === 'dragEnd' ? source : undefined)

  // A package can call its events what it likes, so they mean nothing here.
  if (sent === undefined) {
    note(id, type, event, target)
  }

  const handler = target?.props[`on${type[0].toUpperCase()}${type.slice(1)}`]

  if (typeof handler !== 'function') {
    return
  }

  const window = windowOf(front === undefined ? target : instances.get(front))

  // Updates made in an event handler render before the next frame, as in React DOM.
  dispatching = true

  try {
    handler(
      {
        type,
        ...event,
        ...sent,
      },
      window ? appOf(window) : noWindow
    )
  } finally {
    dispatching = false
  }
}

/** Does what an event of the host's asks for here, and gives a drag what is dragged. */
function note(id: number, type: string, event: object, target?: Instance) {
  // The styles follow a window's runtime here. Its `<Window>` hears of it too, as of any event.
  if (type === 'runtime' && target) {
    // The host leaves the theme out while the app forces one, when it is not the system's.
    const { theme, ...state } = event as unknown as Runtime['window'] &
      Partial<Pick<Runtime, 'theme'>>

    if (theme) {
      setSystemTheme(theme)
    }

    restyle(target, state)
    setWindowActive(id, state.active)
  }

  if (type === 'close') {
    setWindowActive(id, false)
  }

  // The host says when a drag starts, where it goes, where it is dropped and when it is over. What
  // was dragged is kept here from the first on, whatever becomes of the view it was dragged from.
  if (type === 'dragStart') {
    source = target
    dragged = {
      value: target?.props.drag,
      dragType: target?.props.dragType,
    }
  }
  if (type === 'drop' || type.startsWith('drag')) {
    Object.assign(event, dragged)
  }
}

/** For a menu item chosen with no window open: its window actions do nothing but log. */
const noWindow = windowApp(0)

/** A window's app handle, made the first time it is asked for so that it stays the same object. */
function appOf(window: Instance) {
  window.app ??= windowApp(window.id)

  return window.app
}

const noop = () => undefined

const reconciler = Reconciler({
  supportsMutation: true,
  supportsPersistence: false,
  supportsHydration: false,
  supportsMicrotasks: true,
  isPrimaryRenderer: true,
  noTimeout: -1,
  rendererPackageName: '@react-gpui/core',
  rendererVersion: '0.1.0',

  createInstance: (
    type: string,
    props: Props,
    _root: unknown,
    context: typeof PLAIN
  ) => create(type, props, context.svg),
  createTextInstance: (text: string) => {
    const instance = create('raw', {})

    instance.text = text

    return instance
  },

  appendInitialChild: attach,
  appendChild: attach,
  appendChildToContainer: (_: unknown, child: Instance) => {
    mount(child)
    command('append', ROOT, child.id)
  },
  insertBefore: attach,
  insertInContainerBefore: (_: unknown, child: Instance, before: Instance) => {
    mount(child)
    command('insert', ROOT, child.id, before.id)
  },
  removeChild: (parent: Instance, child: Instance) =>
    command('remove', parent.id, child.id),
  removeChildFromContainer: (_: unknown, child: Instance) =>
    command('remove', ROOT, child.id),
  clearContainer: noop,

  commitUpdate: (
    instance: Instance,
    _type: string,
    _old: Props,
    props: Props
  ) => update(instance, props),
  commitTextUpdate: (instance: Instance, _old: string, text: string) =>
    command('text', instance.id, text),
  detachDeletedInstance: (instance: Instance) => {
    instances.delete(instance.id)

    if (instance.type === 'window') {
      removeWindow(instance.id)
    }
  },

  hideInstance: (instance: Instance) => hide(instance, true),
  hideTextInstance: (instance: Instance) => hide(instance, true),
  unhideInstance: (instance: Instance) => hide(instance, false),
  unhideTextInstance: (instance: Instance) => hide(instance, false),
  resetTextContent: noop,
  commitMount: noop,

  finalizeInitialChildren: () => false,
  shouldSetTextContent: () => false,
  getRootHostContext: () => PLAIN,
  // What is inside an `<svg>` is a part of its drawing, down to a tooltip, which is not.
  getChildHostContext: (context: typeof PLAIN, type: string) => {
    if (type === 'svg') {
      return DRAWING
    }

    return type === 'tooltip' || type === 'preview' ? PLAIN : context
  },
  getPublicInstance: (instance: Instance) =>
    instance.type === 'window' ? appOf(instance).window : instance,
  prepareForCommit: () => null,
  resetAfterCommit: flush,
  preparePortalMount: noop,

  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  scheduleMicrotask: queueMicrotask,

  getCurrentUpdatePriority: () => priority,
  setCurrentUpdatePriority: (next: number) => {
    priority = next
  },
  resolveUpdatePriority: () =>
    priority || (dispatching ? DiscreteEventPriority : DefaultEventPriority),
  shouldAttemptEagerTransition: () => false,
  trackSchedulerEvent: noop,
  resolveEventType: () => null,
  resolveEventTimeStamp: () => -1.1,

  maySuspendCommit: () => false,
  maySuspendCommitOnUpdate: () => false,
  maySuspendCommitInSyncRender: () => false,
  preloadInstance: () => true,
  startSuspendingCommit: noop,
  suspendInstance: noop,
  suspendOnActiveViewTransition: noop,
  waitForCommitToBeReady: () => null,
  requestPostPaintCallback: noop,

  NotPendingTransition: null,
  HostTransitionContext: createContext(null),
  resetFormInstance: noop,

  getInstanceFromNode: () => null,
  beforeActiveInstanceBlur: noop,
  afterActiveInstanceBlur: noop,
  prepareScopeUpdate: noop,
  getInstanceFromScope: () => null,
  // biome-ignore lint/suspicious/noExplicitAny: the host-config type lags the reconciler, and only this package's public API needs types
} as any)

const report = (kind: string) => (error: unknown) =>
  console.error(`${kind}:`, error)

let container: unknown

/** What React knows a portal by. The host has one root, whatever this is. */
const PORTAL = {}

/** Puts this at the root of the host's tree, wherever in the app it is rendered. */
export const atRoot = (child: ReactNode): ReactNode =>
  reconciler.createPortal(child, PORTAL, null, null)

/** Mounts the app. Call it once, with an `<App>` in it. */
export function render(element: ReactNode) {
  container ??= reconciler.createContainer(
    {},
    1, // ConcurrentRoot
    null,
    false,
    null,
    '',
    report('Uncaught error'),
    report('Error'),
    report('Recoverable error'),
    noop,
    null
  )

  reconciler.updateContainer(element, container, null, null)
}
