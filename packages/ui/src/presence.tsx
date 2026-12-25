import type { Spring, ViewProps } from '@react-gpui/core'
import { useEffect, useState } from 'react'
import { Part } from './control'

/** Whether what came is still to be drawn once. `what` is `undefined` while nothing did. */
export function useEntering(what: unknown) {
  const [drawn, setDrawn] = useState<unknown>()

  // What comes again after nothing did is new, though it is the same.
  if (what === undefined && drawn !== undefined) {
    setDrawn(undefined)
  }

  useEffect(() => {
    if (what === drawn) {
      return
    }

    // The first is just before it is drawn, and the second before it is drawn again.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setDrawn(what))
    })

    return () => cancelAnimationFrame(frame)
  }, [drawn, what])

  return what !== undefined && what !== drawn
}

export interface PresenceProps extends Omit<ViewProps, 'spring'> {
  /** How long it stays for once `present` is `false`, in milliseconds. */
  duration: number
  /** Whether it is there. */
  present: boolean
  /**
   * How it comes and goes: a [`spring`](/docs/components/shared-props#animation) that goes to the
   * styles in `to` as it comes, and to those in `from` as it goes. The `phase` is its own.
   */
  spring?: Omit<Spring, 'phase'>
}

/**
 * A `<View>` that is still there for a while once it is taken away, for it to be seen going.
 * `:entering` is for the frame it is first drawn in, and `:exiting` for as long as it goes.
 */
export function Presence({
  children: given,
  duration,
  present,
  spring,
  ...props
}: PresenceProps) {
  const [there, setThere] = useState(present)
  const [children, setChildren] = useState(given)
  const entering = useEntering(there || undefined)
  const exiting = there && !present

  if (present && !there) {
    setThere(true)
  }
  // What it goes with is what it last had: the app may have none of it left.
  if (present && children !== given) {
    setChildren(given)
  }

  useEffect(() => {
    if (exiting) {
      const timer = setTimeout(() => setThere(false), duration)

      return () => clearTimeout(timer)
    }
  }, [duration, exiting])

  return there ? (
    <Part
      {...props}
      entering={entering}
      exiting={exiting}
      spring={spring && { ...spring, phase: !(entering || exiting) }}
    >
      {children}
    </Part>
  ) : null
}
