// Colours by what the sliders of a picker say of them.

import type { Color } from '@react-gpui/core'

/** The hue in degrees, and the rest from 0 to 1. */
export interface Hsla {
  a: number
  h: number
  l: number
  s: number
}

const HEX = /^#?(?<digits>[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu
const DIGIT = /./gu

/** What a colour that is written is. Its hue is the one before if it is grey, which has none. */
export function read(written: string, before: Hsla): Hsla | undefined {
  const digits = HEX.exec(written.trim())?.groups?.digits

  if (!digits) {
    return
  }

  const pairs = digits.length < 6 ? digits.replace(DIGIT, '$&$&') : digits
  const [r, g, b, a] = [0, 2, 4, 6].map(
    (at) => Number.parseInt(pairs.slice(at, at + 2) || 'ff', 16) / 255
  )
  const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)]
  const [range, l] = [most - least, (most + least) / 2]

  if (!range) {
    return { a, h: before.h, l, s: 0 }
  }

  // How far round it is from the one of the three that there is most of, in sixths.
  const sixth =
    (most === r && (g - b) / range) ||
    (most === g && (b - r) / range + 2) ||
    (most === b && (r - g) / range + 4) ||
    0

  return {
    a,
    h: (sixth * 60 + 360) % 360,
    l,
    s: range / (1 - Math.abs(2 * l - 1)),
  }
}

export function write({ a, h, l, s }: Hsla): Color {
  const part = (from: number) => {
    const at = (from + h / 30) % 12

    return (
      l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(at - 3, 9 - at, 1))
    )
  }
  const [red, green, blue, alpha] = [part(0), part(8), part(4), a].map(
    (share) =>
      Math.round(share * 255)
        .toString(16)
        .padStart(2, '0')
  )

  return `#${red}${green}${blue}${alpha === 'ff' ? '' : alpha}`
}

export const BLACK: Hsla = { a: 1, h: 0, l: 0, s: 0 }
