// Hermes is built without `Intl`. What is here is what the device itself knows: its language,
// time zone, calendar and way of writing a date and an hour, from
// `Intl.DateTimeFormat().resolvedOptions()`. Formatting is left to a polyfill such as FormatJS's,
// which takes the time zone from here by itself, and is given the language as it loads.

import { call, globals } from './host'

/** What the host reads of the device. One it cannot read is left out. */
interface Device {
  calendar?: string
  day?: string
  hourCycle?: string
  locale?: string | null
  month?: string
  numberingSystem?: string
  timeZone?: string | null
  year?: string
}

/** What a FormatJS formatter that has data for each language is given it by. */
interface Localized {
  __addLocaleData?: (...data: unknown[]) => void
  __defaultLocale?: string
  availableLocales?: Set<string>
}

/**
 * A FormatJS formatter takes the first language it is given data for. It is made to take the
 * device's instead, as near as it has data for, and English failing that.
 */
function localize(format: Localized | undefined, locale: string) {
  const add = format?.__addLocaleData

  if (typeof add !== 'function') {
    return
  }

  // From the most exact to the least: `de-CH`, then `de`.
  const parts = locale.split('-')
  const wanted = parts.map((_, index) =>
    parts.slice(0, parts.length - index).join('-')
  )

  ;(format as Localized).__addLocaleData = (...data) => {
    add.apply(format, data)

    const found = [...wanted, 'en'].find((tag) =>
      format?.availableLocales?.has(tag)
    )

    if (found) {
      ;(format as Localized).__defaultLocale = found
    }
  }
}

export function deviceIntl(device: Device) {
  const locale = device.locale || 'en-US'
  const timeZone = device.timeZone || 'UTC'

  // A function and not a class: `Intl.DateTimeFormat()` is called without `new` too.
  function dateTimeFormat(...args: unknown[]) {
    // It would be wrong to take a locale or options and answer with the device's.
    if (args.some((arg) => arg !== undefined)) {
      throw new TypeError(
        'react-gpui: Intl.DateTimeFormat only says what the device is set to. To format, add a polyfill such as @formatjs/intl-datetimeformat.'
      )
    }

    return Object.create(dateTimeFormat.prototype)
  }

  dateTimeFormat.prototype.resolvedOptions = () => ({
    locale,
    calendar: device.calendar ?? 'gregory',
    numberingSystem: device.numberingSystem ?? 'latn',
    timeZone,
    year: device.year ?? 'numeric',
    month: device.month ?? 'numeric',
    day: device.day ?? 'numeric',
    hourCycle: device.hourCycle ?? 'h23',
  })

  // A polyfill puts each of its formatters here with `defineProperty`, which is seen.
  return new Proxy<Record<string, unknown>>(
    { DateTimeFormat: dateTimeFormat },
    {
      defineProperty(target, name, descriptor) {
        localize(descriptor.value as Localized | undefined, locale)

        return Reflect.defineProperty(target, name, descriptor)
      },
    }
  )
}

globals.Intl ??= deviceIntl(call<Device>('runtime') ?? {})
