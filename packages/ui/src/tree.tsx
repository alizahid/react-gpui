import type {
  Application,
  FocusHandle,
  KeyEvent,
  UniformListHandle,
  ViewProps,
} from '@react-gpui/core'
import {
  app as anywhere,
  requireNativeComponent,
  UniformList,
  useWindow,
} from '@react-gpui/core'
import type { ReactNode, Ref, RefObject } from 'react'
import {
  createContext,
  memo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ControlProps, GroupProps, Handler, States } from './control'
import { Part, useControlled, useFrom } from './control'
import type { Row, TreeNode } from './tree-rows'
import {
  beside,
  flatten,
  inner,
  kept,
  next,
  outer,
  pathTo,
  seek,
} from './tree-rows'

export interface TreeSelectEvent {
  /** The `id` of each item that is selected now. Without `multiple` it is one. */
  selected: string[]
  type: 'select'
}

export interface TreeExpandedEvent {
  /** The `id` of each item that is open now, in the order they were opened. */
  expanded: string[]
  /** Those that have just been opened, for a tree that loads what is in one then. */
  opened: string[]
  type: 'expandedChange'
}

export interface TreeKeyEvent extends KeyEvent {
  /** The `id` of the item the keys are at, if they are at one. */
  id?: string
}

/** What a row is told of its item. */
export interface TreeItemInfo<Item extends TreeNode = TreeNode> {
  /** Whether it can be opened: it has `children`, if there are none in it yet too. */
  branch: boolean
  /** How many items it is in: 0 for one of `items`. */
  depth: number
  disabled: boolean
  item: Item
  open: boolean
  selected: boolean
}

export interface TreeRootProps<Item extends TreeNode>
  extends Omit<ControlProps, 'children' | 'onKeyDown' | 'ref'>,
    Pick<ViewProps, 'onScroll'> {
  /** The `id` of each item that starts open, when it has no `expanded`. */
  defaultExpanded?: string[]
  /** The `id` of each item that starts selected, when it has no `selected`. */
  defaultSelected?: string[]
  /**
   * The `id` of each item that is open. With it the app says what is open: a press changes that
   * only if `onExpandedChange` stores it. Leave it out and the tree keeps its own.
   */
  expanded?: string[]
  /**
   * What is in it: your own data, each with an `id`, and with `children` if it can be opened. It is
   * read again when it is another array, so make a new one to change it.
   */
  items: readonly Item[]
  /** What an item is called, to go to it by typing. Without it, typing does nothing. */
  itemText?: (item: Item) => string
  /**
   * Whether more than one item can be selected.
   * @default false
   */
  multiple?: boolean
  /** When an item is opened or closed. */
  onExpandedChange?: (event: TreeExpandedEvent, app: Application) => void
  /**
   * A key that the tree has no use for, such as F2 to change the name of the item it is at. One
   * for a field or a button inside an item is not among them.
   */
  onKeyDown?: (event: TreeKeyEvent, app: Application) => void
  /** When an item is pressed, or chosen by a key. It is called for one that is selected already. */
  onSelect?: (event: TreeSelectEvent, app: Application) => void
  /**
   * Whether a press on an item opens and closes it, beside selecting it. Without it that is for the
   * arrow keys and a `Tree.ItemTrigger`.
   * @default true
   */
  openOnPress?: boolean
  ref?: Ref<TreeHandle>
  /** What is drawn for an item: a `Tree.Item`. It is called for those near the ones that show. */
  renderItem: (info: TreeItemInfo<Item>) => ReactNode
  /**
   * The `id` of each item that is selected. With it a press selects nothing unless `onSelect` stores
   * what it gets. Leave it out and the tree keeps its own.
   */
  selected?: string[]
}

/**
 * What a `ref` on a `<Tree.Root>` gives you. As the `target` of a `Scrollbar.Root` it is its list.
 */
export interface TreeHandle extends FocusHandle {
  /**
   * Opens all that the item is in, and scrolls to it: to the `start`, the `center` or the `end` of
   * the tree, or as little as shows it, which is `nearest`.
   */
  reveal: (id: string, place?: 'start' | 'center' | 'end' | 'nearest') => void
}

/** What was held down with a press. */
interface Held {
  secondary?: boolean
  shift?: boolean
}

interface Pressed {
  key: string
  shift: boolean
  text?: string
}

interface Keyboard {
  has: boolean
  /** Whether it was last used, and not the mouse. */
  shown: boolean
}

const Native = requireNativeComponent<
  Omit<ControlProps, 'ref'> & {
    multiple: boolean
    onKey: Handler<Pressed>
    onKeyboard: Handler<Keyboard>
    ref: Ref<FocusHandle>
    typing: boolean
  }
>('ui.tree')

/** What a row does to its tree. It is in a ref, so that no row renders for a change of it. */
interface Acts {
  press: (id: string, held: Held, app: Application) => void
  turn: (id: string, app: Application) => void
}

interface Shown {
  active: boolean
  acts: RefObject<Acts | null>
  highlighted: boolean
  info: TreeItemInfo
  row: Pick<Row<TreeNode>, 'count' | 'position'>
}

const InRow = createContext<Shown | null>(null)

interface RowProps
  extends TreeItemInfo,
    Pick<Shown, 'active' | 'acts' | 'highlighted'> {
  count: number
  position: number
  render: (info: TreeItemInfo) => ReactNode
}

/** A row, which renders again only when something of it changes: for a key that moves, two do. */
const TreeRow = memo(
  ({
    active,
    acts,
    count,
    highlighted,
    position,
    render,
    ...info
  }: RowProps) => (
    <InRow
      value={{ active, acts, highlighted, info, row: { count, position } }}
    >
      {render(info)}
    </InRow>
  )
)

const NONE: string[] = []
/** How long after a letter the next one goes on from it, in milliseconds. */
const PAUSE = 1000

/**
 * Items in items, in rows of one height that open and close, such as the files of a folder. Only
 * those near the ones that show are rendered. `renderItem` returns a `Tree.Item` for each.
 */
export function TreeRoot<Item extends TreeNode>({
  defaultExpanded = NONE,
  defaultSelected = NONE,
  disabled = false,
  expanded: givenExpanded,
  items,
  itemText,
  multiple = false,
  onExpandedChange,
  onKeyDown,
  onScroll,
  onSelect,
  openOnPress = true,
  ref,
  renderItem,
  selected: givenSelected,
  ...props
}: TreeRootProps<Item>) {
  const window = useWindow()
  const tree = useRef<FocusHandle>(null)
  const list = useRef<UniformListHandle>(null)
  const acts = useRef<(Acts & Pick<TreeHandle, 'reveal'>) | null>(null)
  const [expanded, setExpanded] = useControlled(givenExpanded, defaultExpanded)
  const [selected, setSelected] = useControlled(givenSelected, defaultSelected)
  const [keyboard, setKeyboard] = useState<Keyboard>({
    has: false,
    shown: false,
  })
  const open = useMemo(() => new Set(expanded), [expanded])
  const chosen = useMemo(() => new Set(selected), [selected])
  const rows = useMemo(() => flatten(items, open), [items, open])

  // The row that the keys are at, and what was selected first when they came to it. The rows may
  // be others by now.
  const [firstSelected] = selected
  const [at, setAt] = useState({ firstSelected, index: -1, rows })
  const came = at.rows === rows ? at.index : kept(at.rows, at.index, rows)

  if (at.rows !== rows) {
    setAt({ ...at, index: came, rows })
  }

  const firstChosen = () =>
    chosen.size > 0
      ? rows.findIndex(({ item }) => chosen.has(item.id) && !item.disabled)
      : -1
  const index = came < 0 ? firstChosen() : came
  const shown = keyboard.shown && !disabled

  /** The rows that show, wholly or in part. */
  const view = useRef({ end: 0, start: 0 })
  /** Where a range that Shift selects begins. */
  const anchor = useRef<string>(undefined)
  const typed = useRef({ text: '', time: 0 })
  /** What is open with all that one handler has asked for. */
  const nowOpen = useRef(expanded)
  const asked = useRef<Parameters<TreeHandle['reveal']>>(undefined)
  const before = useRef({ index, rows })

  useLayoutEffect(() => {
    const { end, start } = view.current
    const last = before.current
    const [id, place] = asked.current ?? []

    before.current = { index, rows }

    if (id !== undefined && last.rows !== rows) {
      const to = seek(rows, id, 0)

      asked.current = undefined

      if (to >= 0) {
        list.current?.scrollToItem(to, place)
        return
      }
    }

    // One that was scrolled away from is left there when rows come and go.
    if (
      shown &&
      index >= 0 &&
      (last.rows === rows || (last.index >= start && last.index < end))
    ) {
      list.current?.scrollToItem(index)
    }
  }, [index, rows, shown])

  useLayoutEffect(() => {
    nowOpen.current = expanded
  })

  const turn = (ids: string[], opens: boolean, app: Application) => {
    const now = opens
      ? [...nowOpen.current, ...ids]
      : nowOpen.current.filter((id) => !ids.includes(id))

    nowOpen.current = now
    // This renders it if the app stores nothing too, and then `nowOpen` is what is open again.
    setExpanded(now)
    onExpandedChange?.(
      {
        type: 'expandedChange',
        expanded: now,
        opened: opens ? ids : [],
      },
      app
    )
  }

  const choose = (ids: string[], app: Application) => {
    setSelected(ids)
    onSelect?.({ type: 'select', selected: ids }, app)
  }

  /** Moves the keys to a row. A range that Shift selects next begins there. */
  const go = (to: number) => {
    anchor.current = undefined
    setAt({ firstSelected, index: to, rows })
  }

  /** Selects from where a range began to a row, and what is in `others`. */
  const extend = (to: number, others: string[], app: Application) => {
    const { current: id } = anchor
    const known = id === undefined ? -1 : seek(rows, id, to)
    const [from] = [known, index, to].filter((row) => row >= 0)
    const range = rows
      .slice(Math.min(from, to), Math.max(from, to) + 1)
      .filter(({ item }) => !item.disabled)
      .map(({ item }) => item.id)

    anchor.current = rows[from].item.id
    setAt({ firstSelected, index: to, rows })
    choose([...new Set([...others, ...range])], app)
  }

  const press = (to: number, { secondary, shift }: Held, app: Application) => {
    if (multiple && shift) {
      extend(to, secondary ? selected : [], app)
      return
    }

    const { branch, item, open: isOpen } = rows[to]
    const { id } = item

    anchor.current = id
    setAt({ firstSelected, index: to, rows })

    if (multiple && secondary) {
      choose(
        chosen.has(id)
          ? selected.filter((other) => other !== id)
          : [...selected, id],
        app
      )
      return
    }

    choose([id], app)

    if (branch && openOnPress) {
      turn([id], !isOpen, app)
    }
  }

  /** Goes to what begins with what has been typed. */
  const type = (text: string) => {
    if (!itemText) {
      return false
    }

    const now = Date.now()
    const { current: last } = typed
    const all = (now - last.time < PAUSE ? last.text : '') + text.toLowerCase()
    // One letter again and again goes through all that begin with it.
    const [first] = all
    const one = all === first.repeat(all.length)
    const wanted = one ? first : all
    const from = Math.max(one ? index + 1 : index, 0)

    typed.current = { text: all, time: now }

    for (let by = 0; by < rows.length; by += 1) {
      const to = (from + by) % rows.length
      const { item } = rows[to]

      if (!item.disabled && itemText(item).toLowerCase().startsWith(wanted)) {
        go(to)
        return true
      }
    }

    return false
  }

  /** Where a key goes that only moves, if it is one. A range stops at the ends. */
  const moved = (key: string, shift: boolean) => {
    const last = rows.length - 1
    const page = Math.max(view.current.end - view.current.start - 1, 1)
    const round = (to: number, from: number, by: 1 | -1) =>
      to < 0 && !(shift && index >= 0) ? next(rows, from, by) : to

    switch (key) {
      case 'up':
        return round(next(rows, index - 1, -1), last, -1)
      case 'down':
        return round(next(rows, index + 1, 1), 0, 1)
      case 'home':
        return next(rows, 0, 1)
      case 'end':
        return next(rows, last, -1)
      case 'pageup':
        return next(rows, Math.max(index - page, 0), 1)
      case 'pagedown':
        return next(rows, Math.min(index + page, last), -1)
      default:
        return
    }
  }

  const move = (to: number, shift: boolean, app: Application) => {
    if (to >= 0 && shift) {
      extend(to, [], app)
    } else if (to >= 0) {
      go(to)
    }
  }

  /** Opens each that is closed in the same item as the row the keys are at. */
  const openBeside = (app: Application) => {
    const closed = beside(rows, index)
      .filter((row) => row.branch && !(row.open || row.item.disabled))
      .map(({ item }) => item.id)

    if (closed.length > 0) {
      turn(closed, true, app)
    }
  }

  /** Right opens the row or goes in, and Left closes it or goes out. */
  const step = (key: string, app: Application) => {
    const { branch, item, open: isOpen } = rows[index]

    if (branch && !item.disabled && key === (isOpen ? 'left' : 'right')) {
      turn([item.id], !isOpen, app)
      return
    }

    const to = key === 'left' ? outer(rows, index) : inner(rows, index)

    if (to >= 0) {
      go(to)
    }
  }

  /** What a key does to the row the keys are at. */
  const act = (key: string, app: Application) => {
    if (key === 'left' || key === 'right') {
      step(key, app)
    } else if (!rows[index].item.disabled) {
      press(index, { secondary: key === 'space' }, app)
    }
  }

  /** Whether a space is one in a name that is being typed. */
  const spaced = () => {
    const { text, time } = typed.current

    return text !== '' && Date.now() - time < PAUSE && type(' ')
  }

  const onKey = ({ key, shift, text }: Pressed, app: Application) => {
    const to = moved(key, shift)

    // It may have been scrolled away from.
    if (index >= 0) {
      list.current?.scrollToItem(index)
    }

    if (to !== undefined) {
      move(to, shift, app)
    } else if (key === 'all') {
      choose(
        rows.filter(({ item }) => !item.disabled).map(({ item }) => item.id),
        app
      )
    } else if (key === 'text' && text !== '*') {
      type(text ?? '')
    } else if (index >= 0 && key === 'text') {
      openBeside(app)
    } else if (index >= 0 && !(key === 'space' && spaced())) {
      // What is typed after it is another name.
      typed.current.text = ''
      act(key, app)
    }
  }

  useImperativeHandle(acts, () => ({
    press: (id, held, app) => {
      const to = seek(rows, id, Math.max(index, 0))

      if (to >= 0) {
        press(to, held, app)
      }
    },
    reveal: (id, place) => {
      const path = pathTo(items, id)
      const closed =
        path?.filter((other) => !nowOpen.current.includes(other)) ?? []

      if (closed.length > 0) {
        asked.current = [id, place]
        turn(closed, true, { ...anywhere, window })
      } else if (path) {
        list.current?.scrollToItem(seek(rows, id, 0), place)
      }
    },
    turn: (id, app) => turn([id], !open.has(id), app),
  }))
  useImperativeHandle(
    ref,
    () => ({
      get id() {
        return list.current?.id ?? 0
      },
      blur: () => tree.current?.blur(),
      focus: () => tree.current?.focus(),
      reveal: (id, place) => acts.current?.reveal(id, place),
      scrollIntoView: () => tree.current?.scrollIntoView(),
    }),
    []
  )

  const render = renderItem as (info: TreeItemInfo) => ReactNode
  const renderRow = useCallback(
    (row: number) => {
      const { item, ...rest } = rows[row]

      return (
        <TreeRow
          {...rest}
          active={row === index}
          acts={acts}
          disabled={disabled || item.disabled === true}
          highlighted={shown && row === index}
          item={item}
          render={render}
          selected={chosen.has(item.id)}
        />
      )
    },
    [chosen, disabled, index, render, rows, shown]
  )

  return (
    <Native
      aria-multiselectable={multiple}
      role="Tree"
      {...props}
      disabled={disabled}
      multiple={multiple}
      onKey={onKey}
      onKeyboard={({ has, shown: shows }) => {
        // It comes back to where it was, or to what the app has selected since.
        if (
          has &&
          shows &&
          !keyboard.has &&
          (index < 0 ||
            (at.firstSelected !== firstSelected &&
              !chosen.has(rows[index].item.id)))
        ) {
          const to = [firstChosen(), index, next(rows, 0, 1)].find(
            (row) => row >= 0
          )

          go(to ?? -1)
        }

        setKeyboard({ has, shown: shows })
      }}
      onKeyDown={
        onKeyDown &&
        ((event, app) => {
          // One for a field or a button in a row comes by here too.
          if (keyboard.has) {
            onKeyDown({ ...event, id: rows[index]?.item.id }, app)
          }
        })
      }
      ref={tree}
      typing={itemText !== undefined}
    >
      <UniformList
        count={rows.length}
        itemKey={(row) => rows[row].item.id}
        onScroll={onScroll}
        onVisibleRangeChange={(range) => {
          view.current = range
        }}
        ref={list}
        renderItem={renderRow}
        // The tree is what a screen reader is told of.
        role="GenericContainer"
        style={{ flex: 1 }}
      />
    </Native>
  )
}

export interface TreeItemProps extends Omit<GroupProps, 'disabled'> {}

const NativeItem = requireNativeComponent<
  GroupProps &
    States & {
      active: boolean
      count: number
      highlighted: boolean
      onPress: Handler<Held>
      onTurn: Handler<unknown>
      position: number
    }
>('ui.tree-item')

/**
 * The row of an item. What is inside it is in a row. `:open` is for while it is open, `:selected`
 * for while it is selected, and `:highlighted` for the one the keys are at, while they are used.
 */
export function TreeItem(props: TreeItemProps) {
  const { active, acts, highlighted, info, row } = useFrom(
    InRow,
    'Tree.Item',
    'what renderItem draws'
  )
  const { branch, depth, disabled, item, open, selected } = info

  return (
    <NativeItem
      aria-expanded={branch ? open : undefined}
      aria-level={depth + 1}
      aria-selected={selected}
      role="TreeItem"
      {...props}
      {...row}
      active={active}
      disabled={disabled}
      highlighted={highlighted}
      onPress={(held, app) => acts.current?.press(item.id, held, app)}
      onTurn={(_event, app) => acts.current?.turn(item.id, app)}
      open={open}
      selected={selected}
    />
  )
}

/**
 * Opens and closes the item it is in and does not select it, as the arrow beside a folder does.
 * `:open` is for while it is open, and `:disabled` for in an item that cannot be opened.
 */
export function TreeItemTrigger({ onClick, ...props }: ViewProps) {
  const { acts, info } = useFrom(InRow, 'Tree.ItemTrigger', 'a Tree.Item')

  return (
    <Part
      // A screen reader hears from the item whether it is open, and an arrow is no part of its name.
      aria-hidden
      {...props}
      disabled={props.disabled || info.disabled || !info.branch}
      focusable={false}
      onClick={(event, app) => {
        acts.current?.turn(info.item.id, app)
        onClick?.(event, app)
      }}
      open={info.open}
    />
  )
}
