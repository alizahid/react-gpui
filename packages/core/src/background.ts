import type { Color, ColorSpace } from './style.gen'

// GPUI keeps the fields of a background to itself and makes one with functions. These are
// those functions, by GPUI's names with GPUI's arguments, and the host calls the real ones.

/** A colour and where along a gradient's line it is, from 0 to 1. */
export type LinearColorStop = readonly [color: Color, percentage: number]

/** What a style's `background` is: a colour, or what one of the functions here makes. */
export type Background =
  | Color
  | {
      readonly linear_gradient: readonly [
        angle: number,
        from: LinearColorStop,
        to: LinearColorStop,
      ]
      readonly color_space?: ColorSpace
    }
  | {
      readonly pattern_slash: readonly [Color, number, number]
    }
  | {
      readonly checkerboard: readonly [Color, number]
    }

/** GPUI's `linear_color_stop`. */
export const linearColorStop = (
  color: Color,
  percentage: number
): LinearColorStop => [color, percentage]

/**
 * GPUI's `linear_gradient`: a gradient between two colours, which is as many as GPUI draws.
 * The angle is in degrees, clockwise from pointing up. The colour space is the gradient's
 * `color_space`: mixing in `oklab` avoids the muddy middle that `srgb`, the default, can give.
 */
export const linearGradient = (
  angle: number,
  from: LinearColorStop,
  to: LinearColorStop,
  colorSpace?: ColorSpace
): Background => ({
  linear_gradient: [angle, from, to],
  color_space: colorSpace,
})

/** GPUI's `pattern_slash`: diagonal stripes this wide and this far apart, in pixels. */
export const patternSlash = (
  color: Color,
  width: number,
  interval: number
): Background => ({
  pattern_slash: [color, width, interval],
})

/** GPUI's `checkerboard`: squares with sides of this size, in pixels. */
export const checkerboard = (color: Color, size: number): Background => ({
  checkerboard: [color, size],
})
