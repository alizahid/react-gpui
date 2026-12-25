import type { Application, FocusHandle, ViewProps } from '@react-gpui/core'
import { app, requireNativeComponent, useWindow } from '@react-gpui/core'
import type { ReactElement, ReactNode } from 'react'
import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  useContext,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import type { ButtonProps } from './button'
import { Button } from './button'
import type { ControlProps, GroupProps, Handler, States } from './control'
import { Part, useControlled } from './control'
import type {
  DockLayout,
  DockNode,
  DockPlace,
  DockSplit,
  DockTabs,
} from './dock-layout'
import { fit, moveDockPanel, replace, selectDockPanel } from './dock-layout'

export interface DockEvent {
  /** Where everything is now. */
  layout: DockLayout
  type: 'change'
}

export interface DockCloseEvent {
  /** The `id` of the panel to close. */
  panel: string
  type: 'close'
}

/** A panel, for what draws its tab. */
export interface DockPanelInfo {
  /** Whether it has an `onClose`. */
  closable: boolean
  id: string
  title: string
}

/** Panels in one place, for what draws them. */
export interface DockGroup {
  /** In the order of their tabs. */
  panels: DockPanelInfo[]
  /** The `id` of the one that shows. */
  selected: string
}

export interface DockPanelProps extends Omit<ViewProps, 'id'> {
  /** What it is called in a layout. No two panels of a dock have the same one. */
  id: string
  /**
   * When it is to be closed, by a `DockTabClose` or the Delete key. The panel goes once the app no
   * longer renders it. Without this it cannot be closed.
   */
  onClose?: (event: DockCloseEvent, app: Application) => void
  /** What its tab says, and what a screen reader calls it. */
  title: string
}

/** What the root of the dock is told of a node that Rust has a use for. */
const Placed = Part as (
  props: ViewProps & States & { fixed?: boolean; panel?: string; size?: number }
) => ReactNode

/**
 * Something to show in a `Dock`, and directly in it. What is inside it is kept, with its state,
 * wherever the panel is moved and while it does not show.
 */
export function DockPanel({
  id,
  onClose: _,
  style,
  title,
  ...props
}: DockPanelProps) {
  return (
    <Placed
      aria-label={title}
      role="TabPanel"
      {...props}
      panel={id}
      style={[{ flex: 1, minHeight: 0 }, style]}
    />
  )
}

export interface DockProps
  extends Omit<ViewProps, 'children' | 'disabled' | 'onScroll'> {
  /** The `DockPanel`s, wherever in the dock they are. */
  children?: ReactNode
  /** Where they are to start with, when it has no `layout`. */
  defaultLayout?: DockLayout
  /** What shows in the middle while no panel is there. One can be dropped on it. */
  empty?: ReactNode
  /**
   * Where everything is. With it the dock is controlled: a drag changes it only if `onChange`
   * stores it. Leave it out and the dock keeps its own.
   */
  layout?: DockLayout
  /**
   * When a panel is moved or shown, or a size is changed, once that is let go. When panels come
   * or go too, with the layout that has those there are.
   */
  onChange?: (event: DockEvent, app: Application) => void
  /**
   * Draws panels that are in one place: a `DockTabList` with a `DockTab` for each, and the
   * `DockContent`.
   */
  renderGroup: (group: DockGroup) => ReactNode
  /**
   * Draws what is between two things in the dock, a `DockHandle`, given the way they go. Without
   * it their sizes cannot be changed.
   */
  renderHandle?: (orientation: 'horizontal' | 'vertical') => ReactNode
}

interface State {
  close: (panel: string, app: Application) => void
  dragging?: string
  /** Whether it has been there for a while, and not only from now. */
  drawn: { current: boolean }
  has: (panel: string) => boolean
  /** The tab that had the keyboard and is gone, for the one that is to have it now. */
  left: { current?: { among: string[]; panel: string } }
  move: (dragging?: string) => void
  replace: (was: DockNode, now: DockNode, app: Application) => void
  select: (panel: string, app: Application) => void
}

const Docked = createContext<State | null>(null)
const Group = createContext<DockGroup | null>(null)
const TabOf = createContext<
  | (DockPanelInfo & {
      /** Whether the tab has the keyboard, or what closes it. */
      focused: { current: boolean }
    })
  | null
>(null)

function useFrom<Value>(
  context: React.Context<Value | null>,
  part: string,
  whole: string
) {
  const value = useContext(context)

  if (!value) {
    throw new Error(`a ${part} goes in ${whole}`)
  }

  return value
}

const Native = requireNativeComponent<
  ViewProps & {
    dragging?: string
    onRelease: Handler<{ to?: DockPlace }>
  }
>('ui.dock')

/** The panels among what is in a dock, in arrays and fragments too. */
const panelsIn = (children: ReactNode): ReactElement<DockPanelProps>[] =>
  Children.toArray(children).flatMap((child) => {
    if (isValidElement<{ children?: ReactNode }>(child)) {
      if (child.type === Fragment) {
        return panelsIn(child.props.children)
      }
      if (child.type === DockPanel) {
        return child as ReactElement<DockPanelProps>
      }
    }

    throw new Error(
      'what is directly in a Dock is a DockPanel, with what it shows inside it'
    )
  })

/**
 * Panels in tabs and splits, as in a code editor. A tab is dragged to another place in its bar, to
 * another group, or to an edge of one to split it, and what is between two of them to size them.
 */
export function Dock({
  children,
  defaultLayout = {},
  empty,
  layout: given,
  onChange,
  renderGroup,
  renderHandle,
  ...props
}: DockProps) {
  const [stored, setStored] = useControlled(given, defaultLayout)
  const [dragging, setDragging] = useState<string>()
  const drawn = useRef(false)
  const left: State['left'] = useRef(undefined)
  const window = useWindow()
  const panels = new Map(
    panelsIn(children).map(({ props: panel }) => [panel.id, panel])
  )
  const ids = [...panels.keys()]
  const layout = fit(stored, ids)
  // By what they say: an app can write its `layout` out anew each time it renders.
  const wanted = JSON.stringify([ids, stored])

  const change = (next: DockLayout, by: Application) => {
    setStored(next)
    onChange?.({ layout: next, type: 'change' }, by)
  }
  const settle = useEffectEvent(() => {
    if (layout !== stored) {
      change(layout, { ...app, window })
    }
  })

  // The app is to know where a panel that has come is, before it asks for a change to that.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is for a change of this
  useEffect(() => settle(), [wanted])
  // Each tab has had its turn by now, as what is inside goes first.
  useEffect(() => {
    drawn.current = true
    left.current = undefined
  })

  const state: State = {
    close: (panel, by) =>
      panels.get(panel)?.onClose?.({ panel, type: 'close' }, by),
    dragging,
    drawn,
    has: (panel) => panels.has(panel),
    left,
    move: setDragging,
    replace: (was, now, by) => change(replace(layout, was, now), by),
    select: (panel, by) => change(selectDockPanel(layout, panel), by),
  }
  const group = (tabs: DockTabs) => {
    const shown: DockGroup = {
      panels: tabs.panels.map((id) => ({
        closable: panels.get(id)?.onClose !== undefined,
        id,
        title: panels.get(id)?.title ?? '',
      })),
      selected: tabs.selected ?? tabs.panels[0],
    }

    return <Group value={shown}>{renderGroup(shown)}</Group>
  }
  const node = (at: DockNode): ReactNode =>
    'panels' in at ? (
      group(at)
    ) : (
      <Split
        handle={renderHandle}
        onChange={(sizes, by) => state.replace(at, resized(at, sizes), by)}
        orientation={at.orientation}
        panes={at.children.map((child) => ({
          content: node(child),
          key: keyOf(child),
          size: child.size ?? 1,
        }))}
      />
    )
  // One that is put away is not there, and its panels are not drawn.
  const side = (name: 'bottom' | 'left' | 'right'): Pane[] => {
    const at = layout[name]

    return at && !at.closed
      ? [{ content: node(at), fixed: true, key: name, size: at.size }]
      : []
  }
  const sized = (sizes: Sizes, by: Application) => {
    const next = { ...layout }

    for (const name of ['bottom', 'left', 'right'] as const) {
      const [at, size] = [next[name], sizes[name]]

      if (at && size !== undefined) {
        next[name] = { ...at, size }
      }
    }

    change(next, by)
  }
  const middle = (
    <Split
      handle={renderHandle}
      onChange={sized}
      orientation="vertical"
      panes={[
        {
          content: layout.center ? (
            node(layout.center)
          ) : (
            <NativeContent panels={[]}>{empty}</NativeContent>
          ),
          key: 'center',
          size: 1,
        },
        ...side('bottom'),
      ]}
    />
  )

  return (
    <Native
      {...props}
      dragging={dragging}
      onRelease={({ to }, by) => {
        setDragging(undefined)

        // It may have been closed in the meantime.
        if (to && dragging !== undefined && panels.has(dragging)) {
          change(moveDockPanel(layout, dragging, to), by)
        }
      }}
    >
      {children}
      <Docked value={state}>
        <Split
          handle={renderHandle}
          onChange={sized}
          orientation="horizontal"
          panes={[
            ...side('left'),
            { content: middle, key: 'middle', size: 1 },
            ...side('right'),
          ]}
        />
      </Docked>
    </Native>
  )
}

/** The size each of the panes that changed has now, by its key. */
type Sizes = Record<string, number>

interface Pane {
  content: ReactNode
  /** Its size is in pixels, and it keeps it. */
  fixed?: boolean
  key: string
  size: number
}

/** A name for a node among those beside it: no panel is in two. */
const keyOf = (node: DockNode): string =>
  'panels' in node ? node.panels[0] : keyOf(node.children[0])

const resized = (split: DockSplit, sizes: Sizes): DockSplit => ({
  ...split,
  children: split.children.map((child) => ({
    ...child,
    size: sizes[keyOf(child)] ?? child.size,
  })),
})

const NativeSplit = requireNativeComponent<
  ViewProps & { orientation: 'horizontal' | 'vertical' }
>('ui.dock-split')

interface Between {
  /** The place among the panes of the one after it. */
  at: number
  onChange: (sizes: [number, number], app: Application) => void
}

const Edge = createContext<Between | null>(null)

/** Panes beside each other, with something to drag between each two. */
function Split({
  handle,
  onChange,
  orientation,
  panes,
}: {
  handle?: DockProps['renderHandle']
  onChange: (sizes: Sizes, app: Application) => void
  orientation: 'horizontal' | 'vertical'
  panes: Pane[]
}) {
  return (
    <NativeSplit orientation={orientation}>
      {panes.map(({ content, fixed, key, size }, at) => (
        <Fragment key={key}>
          {at > 0 && handle ? (
            <Edge
              value={{
                at,
                onChange: ([before, after], by) =>
                  onChange({ [key]: after, [panes[at - 1].key]: before }, by),
              }}
            >
              {handle(orientation)}
            </Edge>
          ) : null}
          <Placed fixed={fixed} size={size}>
            {content}
          </Placed>
        </Fragment>
      ))}
    </NativeSplit>
  )
}

export interface DockTabListProps extends Omit<GroupProps, 'disabled'> {}

const NativeList = requireNativeComponent<
  DockTabListProps & { panels: string[] }
>('ui.dock-tab-list')

const idsOf = ({ panels }: DockGroup) => panels.map(({ id }) => id)

/**
 * The tabs of a group, in a row. A tab dropped on it goes where it is let go. Tab comes to the one
 * that is selected, Left, Right, Home and End go between them, and Return or Space selects one.
 */
export function DockTabList(props: DockTabListProps) {
  const group = useFrom(Group, 'DockTabList', 'what renderGroup draws')

  return <NativeList {...props} panels={idsOf(group)} />
}

// gpui-base keeps the press to itself, so nothing would tell of it.
export interface DockTabProps
  extends Omit<
    ControlProps,
    | 'drag'
    | 'dragFiles'
    | 'dragType'
    | 'onDragStart'
    | 'onMouseDown'
    | 'tabIndex'
  > {
  /** The `id` of the panel it is for. */
  panel: string
}

const NativeTab = requireNativeComponent<
  Omit<DockTabProps, 'panel'> &
    States & {
      closable?: boolean
      drag?: string
      dragging?: boolean
      dragType: string
      onChange: Handler<object>
      onClose: Handler<object>
      onDragStart: Handler<object>
    }
>('ui.dock-tab')

/**
 * What is pressed to show a panel, and dragged to move it. What is inside it is in a row, in its
 * middle. `:selected` is for the one that shows, and `:dragging` for one while it is dragged.
 */
export function DockTab({
  disabled,
  onBlur,
  onFocus,
  panel,
  ref,
  ...props
}: DockTabProps) {
  const dock = useFrom(Docked, 'DockTab', 'a Dock')
  const group = useFrom(Group, 'DockTab', 'what renderGroup draws')
  const own = useRef<FocusHandle>(null)
  const focused = useRef(false)
  const info = group.panels.find(({ id }) => id === panel)
  const selected = group.selected === panel
  const leave = useEffectEvent(() => {
    if (focused.current) {
      dock.left.current = { among: idsOf(group), panel }
    }
  })
  const arrive = useEffectEvent(() => {
    const { current } = dock.left

    if (
      current?.panel === panel ||
      (selected &&
        current &&
        !dock.has(current.panel) &&
        current.among.includes(panel))
    ) {
      own.current?.focus()
    }
  })

  const show = useEffectEvent(() => {
    if (selected && dock.drawn.current) {
      own.current?.scrollIntoView()
    }
  })

  useImperativeHandle(ref, () => own.current as FocusHandle, [])
  // The keyboard goes with a tab that is moved, which is another one there, and from one that is
  // closed to the one that shows in its place.
  useEffect(() => () => leave(), [])
  useEffect(() => arrive())
  // In a list that scrolls. Not in a dock that is new, as this scrolls what that is in too.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is for a change of this
  useEffect(() => show(), [selected])

  return (
    <TabOf value={info ? { ...info, focused } : null}>
      <NativeTab
        // What is in it says more than that, as what closes it does.
        aria-label={info?.title}
        role="Tab"
        {...props}
        closable={info?.closable}
        disabled={disabled}
        drag={disabled ? undefined : panel}
        dragging={dock.dragging === panel}
        dragType="dock-panel"
        onBlur={(event, by) => {
          focused.current = false
          onBlur?.(event, by)
        }}
        onChange={(_event, by) => {
          if (!selected) {
            dock.select(panel, by)
          }
        }}
        onClose={(_event, by) => dock.close(panel, by)}
        onDragStart={() => dock.move(panel)}
        onFocus={(event, by) => {
          focused.current = true
          onFocus?.(event, by)
        }}
        ref={own}
        selected={selected}
      />
    </TabOf>
  )
}

/**
 * Closes the panel of the `DockTab` it is in, by its `onClose`. There is none for a panel without
 * one. Tab does not come to it: the Delete key on the tab does the same.
 */
export function DockTabClose({
  onBlur,
  onClick,
  onFocus,
  ...props
}: ButtonProps) {
  const dock = useFrom(Docked, 'DockTabClose', 'a Dock')
  const { closable, focused, id } = useFrom(TabOf, 'DockTabClose', 'a DockTab')

  return closable ? (
    <Button
      tabIndex={-1}
      {...props}
      onBlur={(event, by) => {
        focused.current = false
        onBlur?.(event, by)
      }}
      onClick={(event, by) => {
        onClick?.(event, by)
        dock.close(id, by)
      }}
      onFocus={(event, by) => {
        focused.current = true
        onFocus?.(event, by)
      }}
    />
  ) : null
}

const NativeContent = requireNativeComponent<
  ViewProps & { panels: string[]; shown?: string }
>('ui.dock-content')

/**
 * Where the panel of a group shows. A tab dropped near an edge of it splits the group there, and in
 * its middle joins it.
 */
export function DockContent(props: ViewProps) {
  const group = useFrom(Group, 'DockContent', 'what renderGroup draws')

  return (
    <NativeContent {...props} panels={idsOf(group)} shown={group.selected} />
  )
}

/**
 * Shows where a tab would go if it were dropped now, and is there only while there is such a
 * place. In a `DockContent` it covers what the panel would have, and in a `DockTabList` it is as
 * tall as that and in the middle of where the tab would go, with a `width` of its own.
 */
export const DockDropIndicator = requireNativeComponent<ViewProps>(
  'ui.dock-drop-indicator'
)

export interface DockHandleProps
  extends Omit<
    ControlProps,
    'drag' | 'dragFiles' | 'dragPreview' | 'dragType' | 'onDragStart'
  > {}

const NativeHandle = requireNativeComponent<
  DockHandleProps & {
    at: number
    dragging: boolean
    onChange: Handler<{ sizes: [number, number] }>
    onHold: Handler<{ held: boolean }>
  }
>('ui.dock-handle')

/**
 * What is dragged to size what is on either side of it, or moved by the arrow keys while it has the
 * keyboard. `:dragging` is for while it is held. Its `flexBasis` is how thick it is, whichever way
 * it goes.
 */
export function DockHandle(props: DockHandleProps) {
  const { at, onChange } = useFrom(
    Edge,
    'DockHandle',
    'what the renderHandle of a Dock draws'
  )
  const [held, setHeld] = useState(false)
  const { disabled } = props

  // One that is turned off while it is held is let go, and tells nobody.
  useEffect(() => {
    if (disabled) {
      setHeld(false)
    }
  }, [disabled])

  return (
    <NativeHandle
      role="Splitter"
      {...props}
      at={at}
      dragging={held}
      onChange={({ sizes }, by) => onChange(sizes, by)}
      onHold={(event) => setHeld(event.held)}
    />
  )
}
