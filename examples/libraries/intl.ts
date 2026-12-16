// biome-ignore-all lint/suspicious/noExplicitAny: whichever Intl constructor
// biome-ignore-all lint/suspicious/useAwait: a check is a promise
// biome-ignore-all lint/style/useUnicodeRegex: plain patterns
// date-fns, and the `Intl` that Hermes has on this system.

import { addDays, format, formatDistance, parseISO } from 'date-fns'
import { ja } from 'date-fns/locale'
import type { Checks } from './harness'
import { expect } from './harness'

const at = new Date(Date.UTC(2026, 0, 2, 15, 30))

// Looked up by name, so that one that is missing fails its own check.
const intl = (name: string) =>
  (Intl as any)[name] as new (
    ...args: unknown[]
  ) => any

const says = (run: () => string, wanted: RegExp) => async () => {
  const got = run()
  expect(wanted.test(got), `got ${JSON.stringify(got)}`)
  return got
}

export const dateChecks: Checks = {
  'Date.toLocaleDateString: ja-JP': says(
    () => at.toLocaleDateString('ja-JP'),
    /^2026\/1\/[23]$/
  ),
  'Date.toLocaleString: timeZone option': says(
    () => at.toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }),
    /12:30/
  ),
  'date-fns: format, parse, add': says(
    () => format(addDays(parseISO('2026-01-30'), 3), 'EEEE d MMMM yyyy'),
    /^Monday 2 February 2026$/
  ),
  'date-fns: relative, ja locale': says(
    () => formatDistance(at, addDays(at, 3), { locale: ja, addSuffix: true }),
    /3日前/
  ),
  'Intl.NumberFormat: currency de-DE': says(
    () =>
      new Intl.NumberFormat('de-DE', {
        style: 'currency',
        currency: 'EUR',
      }).format(1234.5),
    /^1\.234,50\s€$/
  ),
  'Intl.NumberFormat: compact': says(
    () =>
      new Intl.NumberFormat('en-US', { notation: 'compact' } as never).format(
        1_234_567
      ),
    /^1\.2M$/
  ),
  'Intl.NumberFormat: unit': says(
    () =>
      new Intl.NumberFormat('en-US', {
        style: 'unit',
        unit: 'kilometer-per-hour',
      } as never).format(50),
    /^50\skm\/h$/
  ),
  'toLocaleString numbers': says(
    () => (1_234_567.8).toLocaleString('en-IN'),
    /^12,34,567\.8$/
  ),
  'Intl.DateTimeFormat: timeZone': says(
    () =>
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Tokyo',
        dateStyle: 'long',
        timeStyle: 'short',
      }).format(at),
    /January 3, 2026.*12:30\sAM/
  ),
  'Intl.DateTimeFormat: formatToParts': says(
    () =>
      new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' })
        .formatToParts(at)
        .map((part) => `${part.type}=${part.value}`)
        .join(),
    /^month=January$/
  ),
  'Intl.RelativeTimeFormat': says(
    () =>
      new (intl('RelativeTimeFormat'))('en', { numeric: 'auto' }).format(
        -1,
        'day'
      ),
    /^yesterday$/
  ),
  'Intl.PluralRules': says(
    () => new (intl('PluralRules'))('en', { type: 'ordinal' }).select(2),
    /^two$/
  ),
  'Intl.ListFormat': says(
    () => new (intl('ListFormat'))('en').format(['a', 'b', 'c']),
    /^a, b, and c$/
  ),
  'Intl.Segmenter': says(
    () => String([...new (intl('Segmenter'))('en').segment('👩‍👩‍👧a')].length),
    /^2$/
  ),
  'Intl.Collator: localeCompare sv': says(
    () => ['ö', 'z', 'a'].sort(new Intl.Collator('sv').compare).join(''),
    /^azö$/
  ),
}
