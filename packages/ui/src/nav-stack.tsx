import type { Spring, ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import type { ReactElement, ReactNode } from 'react'
import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useState,
} from 'react'
import type { ControlProps, GroupProps, States } from './control'
import { useEntering } from './presence'

interface Place {
  /** Whether it is to be where it comes from or goes to, and not where a page is shown. */
  away: boolean
  entering: boolean
  exiting: boolean
  /** Whether it is the one on top, or on its way out. */
  shown: boolean
  /** Whether it goes under the other page, or comes from under it. */
  under: boolean
}

const Placed = createContext<Place>({
  away: false,
  entering: false,
  exiting: false,
  shown: true,
  under: false,
})

export interface NavStackProps extends Omit<GroupProps, 'disabled'> {
  /**
   * How long one page takes to go and another to come, in milliseconds. Without it they change at
   * once, and no `spring` runs.
   * @default 0
   */
  duration?: number
}

interface Now {
  /** The children it was last given. */
  given: ReactNode
  /** The page on its way out. */
  leaving?: ReactElement
  pages: ReactElement[]
  /** Whether that was taken off the page that is shown now, and so goes over it. */
  popped: boolean
}

const pagesOf = (children: ReactNode) =>
  Children.toArray(children).filter((page) => isValidElement(page))

const has = (pages: ReactElement[], page: ReactElement) =>
  pages.some(({ key }) => key === page.key)

function changed(now: Now, given: ReactNode, moves: boolean): Now {
  const pages = pagesOf(given)
  const before = now.pages.at(-1)
  const top = pages.at(-1)

  if (before?.key === top?.key) {
    return { ...now, given, pages }
  }

  return {
    given,
    // One that was on its way before is there no more.
    leaving: moves && top ? before : undefined,
    pages,
    popped:
      before !== undefined &&
      top !== undefined &&
      !has(pages, before) &&
      has(now.pages, top),
  }
}

const Stack = requireNativeComponent<NavStackProps & { changing: boolean }>(
  'ui.nav-stack'
)

/**
 * Pages on top of each other, of which the last is shown. Its children are `NavPage`s, or what
 * renders one, each with a `key`. Add one and it is pushed, take the last away and it is popped,
 * and put another in its place and it is replaced.
 */
export function NavStack({ children, duration = 0, ...props }: NavStackProps) {
  const [now, setNow] = useState<Now>(() => ({
    given: children,
    pages: pagesOf(children),
    popped: false,
  }))
  const { leaving, pages, popped } = now
  const drawn = [...pages]
  const top = pages.at(-1)
  const waiting = useEntering(leaving)

  if (children !== now.given) {
    setNow(changed(now, children, duration > 0))
  }
  // One that is popped is over the page it was on, and one that is replaced under the new one.
  if (leaving && !has(pages, leaving)) {
    drawn.splice(popped ? pages.length : pages.length - 1, 0, leaving)
  }

  useEffect(() => {
    if (leaving) {
      const timer = setTimeout(
        () => setNow((last) => ({ ...last, leaving: undefined })),
        duration
      )

      return () => clearTimeout(timer)
    }
  }, [duration, leaving])

  return (
    <Stack {...props} changing={leaving !== undefined}>
      {drawn.map((page) => {
        const exiting = page.key === leaving?.key
        const entering = waiting && page.key === top?.key

        return (
          <Placed
            key={page.key}
            value={{
              // The one that goes waits for the one that comes, to go with it.
              away: exiting ? !waiting : entering,
              entering,
              exiting,
              shown: exiting || page.key === top?.key,
              under: exiting !== popped,
            }}
          >
            {page}
          </Placed>
        )
      })}
    </Stack>
  )
}

export interface NavPageProps
  extends Omit<ControlProps, 'autoFocus' | 'disabled' | 'spring' | 'tabIndex'> {
  /**
   * How it comes and goes: a [`spring`](/docs/components/shared-props#animation) between the
   * styles in `to`, which it has while it is shown, and those in `from`, which it has when it is
   * not there yet or any more. It has those in `under` in place of `from` when it goes under
   * another page or comes from under it, and `from` for that too without them. The `phase` is its
   * own.
   */
  spring?: Omit<Spring, 'phase'> & { under?: Spring['from'] }
}

const Page = requireNativeComponent<
  Omit<ViewProps, 'ref'> &
    Pick<NavPageProps, 'ref'> &
    States & { covered: boolean }
>('ui.nav-page')

/**
 * A page of a `NavStack`, as big as the stack. One under another keeps its state and where it is
 * scrolled to, and is not drawn. `:entering` is for the frame it is first drawn in, and
 * `:exiting` for as long as it goes.
 */
export function NavPage({ spring, ...props }: NavPageProps) {
  const { away, entering, exiting, shown, under } = useContext(Placed)

  return (
    <Page
      {...props}
      covered={!shown}
      entering={entering}
      exiting={exiting}
      spring={spring && between(spring, under, !away)}
    />
  )
}

// ponytail: a page that is covered while it still comes in jumps from the one end to the other.
// Have a phase from -1 to 1 go through all three if the pages of an app ever change that fast.
function between(
  { from, under = from, ...how }: NonNullable<NavPageProps['spring']>,
  below: boolean,
  phase: boolean
): Spring {
  return { ...how, from: below ? under : from, phase }
}
