// What use-intl gives, checked against what it should. It reads nothing of react-gpui, so
// `bun checks.ts` runs it against Bun's own `Intl`, to tell a wrong expectation from a wrong
// polyfill.
import { createFormatter, createTranslator } from 'use-intl/core'
import type { Locale } from './messages'
import { messages } from './messages'

const WHEN = new Date('2026-01-02T11:30:00Z')

function intl(locale: Locale, timeZone = 'UTC') {
  const onError = (error: Error) => {
    throw error
  }

  return {
    f: createFormatter({ locale, timeZone, now: WHEN, onError }),
    t: createTranslator({
      locale,
      timeZone,
      messages: messages[locale],
      onError,
    }),
  }
}

/** What differs from one version of CLDR to another, made the same. */
const plain = (text: string) =>
  text
    .replace(/[\u200e\u200f\u061c]/gu, '')
    .replace(/\s+/gu, ' ')
    .replace(/[٠-٩]/gu, (digit) => String(digit.charCodeAt(0) - 0x6_60))
    .replace('￥', '¥')
    .replace(' Uhr', '')

const ago = (seconds: number) => new Date(WHEN.getTime() - seconds * 1000)

const en = intl('en')
const de = intl('de')
const ja = intl('ja')
const ar = intl('ar')

const files = (counts: number[], t: typeof en.t) =>
  counts.map((count) => t('files', { count })).join(' | ')

export const checks: [name: string, got: () => string, want: string][] = [
  ['argument', () => en.t('greeting', { name: 'Ada' }), 'Hello, Ada!'],
  [
    'plural: en',
    () => files([0, 1, 2], en.t),
    'No files in the folder | 1 file in the folder | 2 files in the folder',
  ],
  [
    'plural: ar, all six categories',
    () => files([0, 1, 2, 3, 11, 100], ar.t),
    'لا ملفات في المجلد | ملف واحد في المجلد | ملفان في المجلد | ٣ ملفات في المجلد | ١١ ملفًا في المجلد | ١٠٠ ملف في المجلد',
  ],
  [
    'ordinal',
    () =>
      [1, 2, 3, 4, 11, 22].map((place) => en.t('place', { place })).join(', '),
    'You came 1st, You came 2nd, You came 3rd, You came 4th, You came 11th, You came 22nd',
  ],
  ['select', () => de.t('reply', { gender: 'female' }), 'Sie hat geantwortet'],
  [
    'plural with offset',
    () =>
      [0, 1, 2, 5]
        .map((guests) =>
          en.t('invite', { host: 'Ada', guest: 'Grace', guests })
        )
        .join(' | '),
    'Ada invites nobody | Ada invites Grace | Ada invites Grace and one other | Ada invites Grace and 4 others',
  ],
  [
    'number and date in a message',
    () => de.t('total', { price: 1234.5, due: WHEN }),
    'Summe: 1.234,50 €, fällig am 2. Januar 2026',
  ],
  [
    'rich text',
    () =>
      en.t.markup('terms', {
        b: (text) => `[${text}]`,
        warn: (text) => `{${text}}`,
      }),
    'Read the [terms] before you {delete} anything.',
  ],
  [
    'currency',
    () => ja.f.number(1234, { style: 'currency', currency: 'JPY' }),
    '￥1,234',
  ],
  ['compact', () => en.f.number(1_234_567, { notation: 'compact' }), '1.2M'],
  [
    'percent',
    () => de.f.number(0.256, { style: 'percent', maximumFractionDigits: 1 }),
    '25,6 %',
  ],
  [
    'unit',
    () =>
      en.f.number(50, {
        style: 'unit',
        unit: 'kilometer-per-hour',
        unitDisplay: 'long',
      }),
    '50 kilometers per hour',
  ],
  [
    'date',
    () => en.f.dateTime(WHEN, { dateStyle: 'full' }),
    'Friday, January 2, 2026',
  ],
  [
    'time zone',
    () =>
      intl('en', 'Asia/Kolkata').f.dateTime(WHEN, {
        hour: 'numeric',
        minute: '2-digit',
      }),
    '5:00 PM',
  ],
  [
    'date range',
    () =>
      en.f.dateTimeRange(WHEN, new Date('2026-01-09T11:30:00Z'), {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
    'Jan 2 – 9, 2026',
  ],
  [
    'time range',
    () =>
      de.f.dateTimeRange(WHEN, new Date('2026-01-02T13:00:00Z'), {
        hour: '2-digit',
        minute: '2-digit',
      }),
    '11:30–13:00 Uhr',
  ],
  ['relative: past', () => en.f.relativeTime(ago(3 * 86_400)), '3 days ago'],
  ['relative: future', () => de.f.relativeTime(ago(-7200)), 'in 2 Stunden'],
  [
    'list: and',
    () => en.f.list(['Ada', 'Grace', 'Linus']),
    'Ada, Grace, and Linus',
  ],
  [
    'list: or',
    () => de.f.list(['Ada', 'Grace', 'Linus'], { type: 'disjunction' }),
    'Ada, Grace oder Linus',
  ],
  [
    'display names',
    () =>
      [
        en.f.displayName('JP', { type: 'region' }),
        de.f.displayName('ja', { type: 'language' }),
        ja.f.displayName('EUR', { type: 'currency' }),
      ].join(', '),
    'Japan, Japanisch, ユーロ',
  ],
  [
    'duration',
    () =>
      new Intl.DurationFormat('en', { style: 'long' }).format({
        hours: 2,
        minutes: 5,
      }),
    '2 hours, 5 minutes',
  ],
  [
    'segmenter',
    () =>
      [...new Intl.Segmenter('ja', { granularity: 'word' }).segment('hi there')]
        .filter((part) => part.isWordLike)
        .map((part) => part.segment)
        .join('+'),
    'hi+there',
  ],
]

export function run() {
  return checks.map(([name, got, want]) => {
    try {
      const text = got()

      return { name, ok: plain(text) === plain(want), text }
    } catch (error) {
      return { name, ok: false, text: String(error) }
    }
  })
}

export function report(results: ReturnType<typeof run>) {
  for (const { name, ok, text } of results) {
    console.log(`[check] ${ok ? 'PASS' : 'FAIL'} ${name}: ${text}`)
  }

  console.log(`[check] done, ${results.filter((r) => !r.ok).length} failed`)
}
