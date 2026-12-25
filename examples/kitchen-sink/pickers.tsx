import type { Color, Style } from '@react-gpui/core'
import { checkerboard, linearGradient, Text, View } from '@react-gpui/core'
import type { CalendarValue, ColorSliderInfo } from '@react-gpui/ui'
import {
  Calendar,
  CalendarDay,
  CalendarDays,
  CalendarHeading,
  CalendarMonth,
  CalendarMonths,
  CalendarNext,
  CalendarPrevious,
  CalendarViewTrigger,
  CalendarWeek,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarYear,
  CalendarYears,
  ColorInput,
  ColorPicker,
  ColorSlider,
  ColorSwatch,
  SliderThumb,
  SliderTrack,
} from '@react-gpui/ui'
import { useContext, useState } from 'react'
import { Card, Colors, spacing } from './kit'

/** What everything there is to press in a calendar looks like. */
function useCell() {
  const colors = useContext(Colors)
  const chosen = {
    ':in-range': `${colors.brand}55`,
    ':selected': colors.brand,
  } as const

  return {
    height: 32,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: {
      default: '#0000',
      ':focus-visible': colors.text,
    },
    color: {
      default: colors.text,
      ':outside': colors.muted,
      ':today': colors.brand,
      ':selected': '#ffffff',
    },
    opacity: {
      ':disabled': 0.4,
    },
    background: {
      default: '#0000',
      ':open': colors.border,
      ...chosen,
      // It wins over the others, and the pointer is still there after a press.
      ':hover': {
        default: colors.border,
        ...chosen,
      },
    },
  } satisfies Style
}

function Weekdays() {
  const colors = useContext(Colors)

  return (
    <CalendarWeekdays>
      <CalendarWeekday
        style={{
          flex: 1,
          alignItems: 'center',
          color: colors.muted,
          fontSize: 12,
        }}
      />
    </CalendarWeekdays>
  )
}

/** One date, with the months and the years to go to. */
function OneDate() {
  const cell = useCell()
  const arrow: Style = {
    ...cell,
    width: 32,
  }
  const title: Style = {
    ...cell,
    paddingX: spacing.sm,
    fontWeight: 600,
  }

  return (
    <Calendar
      defaultValue="2026-12-24"
      max="2030-12-31"
      min="2020-01-01"
      style={{
        gap: spacing.sm,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
        }}
      >
        <CalendarPrevious aria-label="Earlier" style={arrow}>
          <Text>‹</Text>
        </CalendarPrevious>
        <View
          style={{
            flexDirection: 'row',
          }}
        >
          <CalendarViewTrigger style={title} view="months" />
          <CalendarViewTrigger style={title} view="years" />
        </View>
        <CalendarNext aria-label="Later" style={arrow}>
          <Text>›</Text>
        </CalendarNext>
      </View>
      <CalendarDays
        style={{
          rowGap: 4,
        }}
      >
        <Weekdays />
        <CalendarWeek>
          <CalendarDay
            style={{
              ...cell,
              flex: 1,
              fontWeight: {
                ':today': 700,
              },
            }}
          />
        </CalendarWeek>
      </CalendarDays>
      {/* Each of these is there only once its button has been pressed, and the days then are not. */}
      <CalendarMonths
        style={{
          gap: 4,
        }}
      >
        <CalendarMonth style={cell} />
      </CalendarMonths>
      <CalendarYears
        style={{
          gap: 4,
        }}
      >
        <CalendarYear style={cell} />
      </CalendarYears>
    </Calendar>
  )
}

/** A date has no time, and is read as one in UTC. */
const isWeekend = (date: string) => new Date(date).getUTCDay() % 6 === 0

/** Two months side by side, and a range that starts and ends on a working day. */
function Range() {
  const cell = useCell()
  const colors = useContext(Colors)
  const [range, setRange] = useState<CalendarValue<true>>([
    '2026-11-24',
    '2026-12-09',
  ])
  const side: Style = {
    width: 32,
  }

  return (
    <Calendar
      isDisabled={isWeekend}
      months={2}
      onChange={(event) => setRange(event.value)}
      range
      style={{
        gap: spacing.md,
      }}
      value={range}
    >
      <View
        style={{
          flexDirection: {
            default: 'column',
            sm: 'row',
          },
          gap: spacing.lg,
        }}
      >
        {[0, 1].map((offset) => (
          <View
            key={offset}
            style={{
              flex: 1,
              gap: spacing.sm,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <View style={side}>
                {offset === 0 ? (
                  <CalendarPrevious aria-label="The month before" style={cell}>
                    <Text>‹</Text>
                  </CalendarPrevious>
                ) : null}
              </View>
              <CalendarHeading
                offset={offset}
                style={{
                  fontWeight: 600,
                }}
              />
              <View style={side}>
                {offset === 1 ? (
                  <CalendarNext aria-label="The month after" style={cell}>
                    <Text>›</Text>
                  </CalendarNext>
                ) : null}
              </View>
            </View>
            <CalendarDays
              offset={offset}
              style={{
                rowGap: 4,
              }}
            >
              <Weekdays />
              <CalendarWeek>
                {({ end, outside, start }) =>
                  // A day that is in the other month too is left out of this one.
                  outside ? (
                    <View
                      // As wide as a day, which has a border.
                      style={{
                        flex: 1,
                        borderWidth: 2,
                        borderColor: '#0000',
                      }}
                    />
                  ) : (
                    <CalendarDay
                      style={{
                        ...cell,
                        flex: 1,
                        borderRadius: 0,
                        // Round where the range starts and where it ends.
                        borderTopLeftRadius: start ? 8 : 0,
                        borderBottomLeftRadius: start ? 8 : 0,
                        borderTopRightRadius: end ? 8 : 0,
                        borderBottomRightRadius: end ? 8 : 0,
                      }}
                    />
                  )
                }
              </CalendarWeek>
            </CalendarDays>
          </View>
        ))}
      </View>
      <Text
        style={{
          color: colors.muted,
        }}
      >
        {range.join(' to ')}
      </Text>
    </Calendar>
  )
}

/** What a slider of a colour goes along: a gradient from each of its colours to the next. */
function Along({ colors: along }: Pick<ColorSliderInfo, 'colors'>) {
  const colors = useContext(Colors)

  return (
    <SliderTrack
      style={{
        height: 12,
        flexDirection: 'row',
        borderRadius: 6,
        // It is seen through the `alpha`.
        background: checkerboard(colors.muted, 6),
      }}
    >
      {along.slice(1).map((to, nth) => (
        <View
          key={to}
          style={{
            flex: 1,
            background: linearGradient(90, [along[nth], 0], [to, 1]),
            // Nothing is cut off by the round corners of what it is in, so the ends have their own.
            borderTopLeftRadius: nth === 0 ? 6 : 0,
            borderBottomLeftRadius: nth === 0 ? 6 : 0,
            borderTopRightRadius: nth === along.length - 2 ? 6 : 0,
            borderBottomRightRadius: nth === along.length - 2 ? 6 : 0,
          }}
        />
      ))}
    </SliderTrack>
  )
}

const swatches: Color[] = [
  '#ef4444',
  '#f59e0b',
  '#22c55e',
  '#06b6d4',
  '#6366f1',
  '#64748b',
]

function OneColor() {
  const colors = useContext(Colors)
  const [color, setColor] = useState<Color>('#6366f1')

  return (
    <ColorPicker
      onChange={(event) => setColor(event.value)}
      style={{
        gap: spacing.sm,
      }}
      value={color}
    >
      {(['hue', 'saturation', 'lightness', 'alpha'] as const).map((channel) => (
        <ColorSlider
          channel={channel}
          key={channel}
          style={{
            height: 24,
          }}
        >
          {({ color: here, colors: along }) => (
            <>
              <Along colors={along} />
              <SliderThumb
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  borderWidth: 3,
                  borderColor: {
                    default: '#ffffff',
                    ':focus-visible': colors.brand,
                  },
                  background: here,
                  cursor: 'open-hand',
                }}
              />
            </>
          )}
        </ColorSlider>
      ))}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.sm,
        }}
      >
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 6,
            background: color,
          }}
        />
        <ColorInput
          style={{
            flex: 1,
            paddingX: 12,
            paddingY: 6,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: {
              default: colors.border,
              ':invalid': '#ef4444',
              ':focus': {
                default: colors.brand,
                ':invalid': '#ef4444',
              },
            },
            background: colors.background,
          }}
        />
      </View>
      <View
        style={{
          flexDirection: 'row',
          gap: spacing.sm,
        }}
      >
        {swatches.map((swatch) => (
          <ColorSwatch
            key={swatch}
            style={{
              width: 28,
              height: 28,
              borderRadius: 14,
              borderWidth: 3,
              borderColor: {
                default: colors.surface,
                ':selected': colors.text,
                ':focus-visible': colors.muted,
              },
            }}
            value={swatch}
          />
        ))}
      </View>
    </ColorPicker>
  )
}

export function Pickers() {
  return (
    <>
      <Card title="a date">
        <OneDate />
      </Card>
      <Card title="a colour">
        <OneColor />
      </Card>
      <Card title="a range of days" wide>
        <Range />
      </Card>
    </>
  )
}
