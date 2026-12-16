// First, so that `Intl` is there before use-intl or anything else asks for it.
import './polyfills'

import { App, render, StyleSheet, Text, View, Window } from '@react-gpui/core'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { IntlProvider, useFormatter, useNow, useTranslations } from 'use-intl'
import { report, run } from './checks'
import type { Locale } from './messages'
import { locales, messages } from './messages'

// What the computer is set to, which `@react-gpui/core` gives `Intl`. The locale is the nearest
// to it that the polyfills have data for.
const device = new Intl.DateTimeFormat().resolvedOptions()

const zones = [
  ...new Set([
    device.timeZone,
    'UTC',
    'America/New_York',
    'Europe/Berlin',
    'Asia/Kolkata',
    'Asia/Tokyo',
  ]),
]

const names = ['Ada', 'Grace', 'Linus']

function Demos() {
  const [locale, setLocale] = useState<Locale>(
    // `PUBLIC_LOCALE=ar bun run dev` starts in that one.
    (process.env.PUBLIC_LOCALE as Locale) ||
      (locales.find((each) => each === device.locale.split('-')[0]) ?? 'en')
  )
  const [timeZone, setTimeZone] = useState(device.timeZone)
  const [results] = useState(run)

  useEffect(() => {
    console.log(`[device] ${JSON.stringify(device)}`)
    report(results)
  }, [results])

  const failed = results.filter((result) => !result.ok)

  return (
    <App>
      <Window height={880} title="Intl" width={1100}>
        <View style={styles.page}>
          <View style={styles.bar}>
            {locales.map((each) => (
              <Choice
                chosen={each === locale}
                key={each}
                label={each}
                onPress={() => setLocale(each)}
              />
            ))}
            <View style={styles.gap} />
            {zones.map((each) => (
              <Choice
                chosen={each === timeZone}
                key={each}
                label={each.split('/').at(-1)?.replace('_', ' ') ?? each}
                onPress={() => setTimeZone(each)}
              />
            ))}
          </View>
          <Text style={failed.length ? styles.bad : styles.good}>
            {failed.length
              ? `Failed: ${failed.map((result) => result.name).join(', ')}`
              : `All ${results.length} checks pass`}
          </Text>
          <IntlProvider
            locale={locale}
            messages={messages[locale]}
            timeZone={timeZone}
          >
            <Demo locale={locale} />
          </IntlProvider>
        </View>
      </Window>
    </App>
  )
}

function Demo({ locale }: { locale: Locale }) {
  const t = useTranslations()
  const f = useFormatter()
  // Ticks, so that the relative times move.
  const now = useNow({ updateInterval: 1000 })
  const [opened] = useState(() => new Date())
  const [guests, setGuests] = useState(3)

  const start = new Date('2026-01-02T11:30:00Z')
  const later = new Date('2026-01-02T13:00:00Z')
  const week = new Date('2026-01-09T11:30:00Z')
  const inDays = (days: number) => new Date(now.getTime() + days * 86_400_000)

  return (
    <View style={styles.sections}>
      <View style={styles.column}>
        <Section title="Messages">
          <Row label="argument">{t('greeting', { name: 'Ada' })}</Row>
          <Row label="plural">
            {[0, 1, 2, 3, 11, 100]
              .map((count) => t('files', { count }))
              .join('\n')}
          </Row>
          <Row label="ordinal">
            {[1, 2, 3, 4].map((place) => t('place', { place })).join('\n')}
          </Row>
          <Row label="select">
            {['female', 'male', 'other']
              .map((gender) => t('reply', { gender }))
              .join('\n')}
          </Row>
          <Row label={`plural + offset (${guests})`}>
            {t('invite', { host: 'Ada', guest: 'Grace', guests })}
          </Row>
          <View style={styles.bar}>
            <Choice
              label="−"
              onPress={() => setGuests((n) => Math.max(0, n - 1))}
            />
            <Choice label="+" onPress={() => setGuests((n) => n + 1)} />
          </View>
          <Row label="number, date">
            {t('total', { price: 1234.5, due: start })}
          </Row>
          <Row label="rich">
            {t.rich('terms', {
              b: (text) => <Text style={styles.bold}>{text}</Text>,
              warn: (text) => <Text style={styles.bad}>{text}</Text>,
            })}
          </Row>
        </Section>
      </View>

      <View style={styles.column}>
        <Section title="Numbers">
          <Row label="decimal">{f.number(1_234_567.891)}</Row>
          <Row label="currency">
            {f.number(1234.5, { style: 'currency', currency: 'EUR' })}
          </Row>
          <Row label="compact">
            {f.number(1_234_567, { notation: 'compact' })}
          </Row>
          <Row label="percent">{f.number(0.256, { style: 'percent' })}</Row>
          <Row label="unit">
            {f.number(50, {
              style: 'unit',
              unit: 'kilometer-per-hour',
              unitDisplay: 'long',
            })}
          </Row>
        </Section>

        <Section title="Dates and times">
          <Row label="full">{f.dateTime(start, { dateStyle: 'full' })}</Row>
          <Row label="time">{f.dateTime(start, { timeStyle: 'long' })}</Row>
          <Row label="time range">
            {f.dateTimeRange(start, later, {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </Row>
          <Row label="date range">
            {f.dateTimeRange(start, week, {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })}
          </Row>
          <Row label="relative">
            {[
              f.relativeTime(opened, now),
              f.relativeTime(inDays(-3), now),
              f.relativeTime(inDays(45), now),
            ].join('\n')}
          </Row>
          <Row label="duration">
            {new Intl.DurationFormat(locale, { style: 'long' }).format({
              hours: 2,
              minutes: 5,
              seconds: 9,
            })}
          </Row>
        </Section>

        <Section title="Lists, names, words">
          <Row label="and">{f.list(names)}</Row>
          <Row label="or">{f.list(names, { type: 'disjunction' })}</Row>
          <Row label="units">{f.list(['5 h', '3 min'], { type: 'unit' })}</Row>
          <Row label="region">{f.displayName('JP', { type: 'region' })}</Row>
          <Row label="language">
            {f.displayName('de', { type: 'language' })}
          </Row>
          <Row label="currency">
            {f.displayName('EUR', { type: 'currency' })}
          </Row>
          <Row label="words">
            {[
              ...new Intl.Segmenter(locale, { granularity: 'word' }).segment(
                t('greeting', { name: 'Ada' })
              ),
            ]
              .filter((part) => part.isWordLike)
              .map((part) => part.segment)
              .join(' · ')}
          </Row>
        </Section>
      </View>
    </View>
  )
}

function Section({ children, title }: { children: ReactNode; title: string }) {
  return (
    <View style={styles.section}>
      <Text style={styles.title}>{title}</Text>
      {children}
    </View>
  )
}

function Row({ children, label }: { children: ReactNode; label: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{children}</Text>
    </View>
  )
}

function Choice({
  chosen,
  label,
  onPress,
}: {
  chosen?: boolean
  label: string
  onPress: () => void
}) {
  return (
    <View onClick={onPress} style={[styles.choice, chosen && styles.chosen]}>
      <Text>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    gap: 8,
    padding: 16,
    background: '#1c1c22',
    color: '#f4f4f5',
    overflowY: 'scroll',
  },
  bar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, flexShrink: 0 },
  gap: { width: 16 },
  choice: {
    paddingX: 10,
    paddingY: 4,
    borderRadius: 6,
    background: '#ffffff14',
  },
  chosen: { background: '#8b5cf6' },
  sections: { flexDirection: 'row', gap: 24, flexShrink: 0 },
  column: { flex: 1, minWidth: 0, gap: 16 },
  section: { gap: 6 },
  title: { fontWeight: 700, fontSize: 16 },
  row: { flexDirection: 'row', gap: 12 },
  label: { width: 140, flexShrink: 0, color: '#a1a1aa' },
  value: { flex: 1, minWidth: 0 },
  bold: { fontWeight: 700 },
  good: { color: '#4ade80' },
  bad: { color: '#f87171' },
})

render(<Demos />)
