import type { ViewProps } from '@react-gpui/core'
import { createContext, useContext } from 'react'
import { Part } from './control'

export interface ProgressRootProps extends ViewProps {
  /**
   * What `value` is when it is done.
   * @default 100
   */
  max?: number
  /**
   * How far it has come, from 0. Leave it out while that is not known, which the
   * `:indeterminate` condition is for.
   */
  value?: number
}

const Done = createContext<number | undefined>(undefined)

/** How far something has come: a `Progress.Track`, with a `Progress.Indicator` in it. */
export function ProgressRoot({
  children,
  max: given = 100,
  value,
  ...props
}: ProgressRootProps) {
  // Of nothing, nothing is done, and so it is of 0 out of 0.
  const max = Math.max(given || 0, 0)
  const done =
    value === undefined ? undefined : Math.min(Math.max(value || 0, 0), max)

  return (
    <Part
      aria-max-numeric-value={max}
      aria-min-numeric-value={0}
      aria-numeric-value={done}
      indeterminate={done === undefined}
      role="ProgressIndicator"
      {...props}
    >
      <Done value={done && done / max}>{children}</Done>
    </Part>
  )
}

/** All the way it has to come. */
export function ProgressTrack(props: ViewProps) {
  return <Part indeterminate={useContext(Done) === undefined} {...props} />
}

/** How far it has come: as wide as that is of the track, and as tall as the track. */
export function ProgressIndicator({ style, ...props }: ViewProps) {
  const done = useContext(Done)

  return (
    <Part
      indeterminate={done === undefined}
      {...props}
      style={[
        // `size` and not `width`, which an app's own for `:indeterminate` alone would replace.
        done !== undefined && { size: `${done * 100}%` },
        { height: '100%' },
        style,
      ]}
    />
  )
}
