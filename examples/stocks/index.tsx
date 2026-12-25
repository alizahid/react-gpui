import type { Color } from '@react-gpui/core'
import {
  App,
  render,
  Text,
  useWindowSize,
  View,
  Window,
} from '@react-gpui/core'
import { memo, useEffect, useRef, useState } from 'react'

const GREEN: Color = '#22c55e'
const RED: Color = '#ef4444'
const FLASH_GREEN: Color = '#22c55e88'
const FLASH_RED: Color = '#ef444488'
const MUTED: Color = '#6b7686'
const FONT = 'Menlo'

const ROW_HEIGHT = 22
const HEADER_HEIGHT = 280
const TAPE_HEIGHT = 24
const TAPE_ITEM = 136
const PAD = 8
const SPARK = 16
const INDEX_BARS = 80
const CANDLES = 48
const CANDLE_HEIGHT = 110
const HEAT_COLS = 18
const HEAT_ROWS = 7

// Module-level counter of row updates, sampled once a second by <Stats>.
let updates = 0

const rand = (min: number, max: number) => min + Math.random() * (max - min)
const sign = (n: number): Color => (n >= 0 ? GREEN : RED)

/**
 * Calls `fn` at a fresh random delay each time, until unmounted. The callback is read through
 * a ref, so the render it causes does not throw the next timer away and start another.
 */
function useJitter(fn: () => void, min = 10, max = 100) {
  const latest = useRef(fn)

  latest.current = fn

  useEffect(() => {
    let id: ReturnType<typeof setTimeout>

    const loop = () => {
      id = setTimeout(
        () => {
          latest.current()
          loop()
        },
        rand(min, max)
      )
    }

    loop()

    return () => clearTimeout(id)
  }, [min, max])
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

function symbolOf(index: number) {
  const n = (index * 37 + 11) % 17_576

  return `${LETTERS[n % 26]}${LETTERS[Math.floor(n / 26) % 26]}${LETTERS[Math.floor(n / 676)]}`
}

interface Quote {
  hist: number[]
  open: number
  price: number
  tick: number
  up: boolean
  volume: number
}

function initQuote(): Quote {
  const price = rand(5, 500)

  return {
    hist: Array.from(
      {
        length: SPARK,
      },
      () => price
    ),
    open: price,
    price,
    tick: 0,
    up: true,
    volume: Math.floor(rand(1e4, 5e6)),
  }
}

function nextQuote(quote: Quote): Quote {
  const price = Math.max(1, quote.price * (1 + rand(-0.003, 0.003)))

  return {
    hist: [...quote.hist.slice(1), price],
    open: quote.open,
    price,
    tick: quote.tick + 1,
    up: price === quote.price ? Math.random() > 0.5 : price > quote.price,
    volume: quote.volume + Math.floor(rand(0, 900)),
  }
}

function volumeText(volume: number) {
  return volume >= 1e6
    ? `${(volume / 1e6).toFixed(2)}M`
    : `${(volume / 1e3).toFixed(1)}K`
}

/** Thin bars in a row, scaled to the min and max of `values`. */
function Bars({
  reference,
  gap,
  grow,
  height,
  values,
}: {
  reference: number
  gap: number
  /** Takes the room left in the row it is in. */
  grow?: boolean
  height: number
  values: number[]
}) {
  const min = Math.min(...values)
  const range = Math.max(Math.max(...values) - min, 1e-9)

  return (
    <View
      style={{
        alignItems: 'flex-end',
        flex: grow ? 1 : undefined,
        flexDirection: 'row',
        gap,
        height,
      }}
    >
      {values.map((value, index) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed-size ring of bars, position is the identity
          key={`bar${index}`}
          style={{
            background: sign(value - reference),
            flex: 1,
            height: 2 + ((value - min) / range) * (height - 2),
          }}
        />
      ))}
    </View>
  )
}

function Cell({
  text,
  width,
  color,
}: {
  color?: Color
  text: string
  width: number
}) {
  return (
    <Text
      style={{
        color: color ?? '#cbd5e1',
        fontFamily: FONT,
        fontSize: 11,
        textAlign: 'right',
        width,
      }}
    >
      {text}
    </Text>
  )
}

function Row({ index, width }: { index: number; width: number }) {
  const [quote, setQuote] = useState(initQuote)

  useJitter(() => {
    updates += 1
    setQuote(nextQuote)
  })

  const change = quote.price - quote.open
  const color = sign(change)
  const spread = quote.price * 0.0005

  return (
    <View
      style={{
        alignItems: 'center',
        borderColor: '#1a212b',
        borderBottomWidth: 1,
        flexDirection: 'row',
        gap: 8,
        height: ROW_HEIGHT,
        paddingX: 6,
        position: 'relative',
        width,
      }}
    >
      {quote.tick > 0 ? (
        <View
          animation={{
            duration: 400,
            from: {
              background: quote.up ? FLASH_GREEN : FLASH_RED,
            },
          }}
          key={quote.tick}
          style={{
            background: '#0000',
            inset: 0,
            position: 'absolute',
          }}
        />
      ) : null}
      <Text
        style={{
          color: '#e2e8f0',
          fontFamily: FONT,
          fontSize: 11,
          fontWeight: 700,
          width: 34,
        }}
      >
        {symbolOf(index)}
      </Text>
      <Cell color={color} text={quote.price.toFixed(2)} width={56} />
      <Cell
        color={color}
        text={`${change >= 0 ? '+' : ''}${change.toFixed(2)}`}
        width={52}
      />
      <Cell
        color={color}
        text={`${change >= 0 ? '+' : ''}${((change / quote.open) * 100).toFixed(2)}%`}
        width={56}
      />
      <Cell text={volumeText(quote.volume)} width={56} />
      <Cell
        color={MUTED}
        text={`${(quote.price - spread).toFixed(2)}/${(quote.price + spread).toFixed(2)}`}
        width={96}
      />
      <Bars
        gap={1}
        grow
        height={14}
        reference={quote.open}
        values={quote.hist}
      />
    </View>
  )
}

const MemoRow = memo(Row)

/** The headings over a column of rows, laid out as a row is. */
function Head({ width }: { width: number }) {
  return (
    <View
      style={{
        alignItems: 'center',
        borderColor: '#1f2937',
        borderBottomWidth: 1,
        flexDirection: 'row',
        gap: 8,
        height: ROW_HEIGHT,
        paddingX: 6,
        width,
      }}
    >
      <Text
        style={{
          color: MUTED,
          fontFamily: FONT,
          fontSize: 11,
          width: 34,
        }}
      >
        SYM
      </Text>
      <Cell color={MUTED} text="LAST" width={56} />
      <Cell color={MUTED} text="CHG" width={52} />
      <Cell color={MUTED} text="CHG%" width={56} />
      <Cell color={MUTED} text="VOL" width={56} />
      <Cell color={MUTED} text="BID/ASK" width={96} />
      <Text
        style={{
          color: MUTED,
          flex: 1,
          fontFamily: FONT,
          fontSize: 11,
          textAlign: 'right',
        }}
      >
        TREND
      </Text>
    </View>
  )
}

// --- Tape ---

// Twice over, so that when the first run has gone off the left the second is where it was.
const TAPE = ['a', 'b'].flatMap((run) =>
  Array.from(
    {
      length: 40,
    },
    (_, index) => {
      const change = rand(-4, 4)

      return {
        change,
        id: `tape${run}${index}`,
        text: `${symbolOf(index * 7 + 3)} ${rand(5, 500).toFixed(2)} ${change >= 0 ? '+' : ''}${change.toFixed(2)}%`,
      }
    }
  )
)
const TAPE_RUN = (TAPE.length / 2) * TAPE_ITEM

/** A ticker tape: one long row that an `animation` slides left for good. */
function Tape() {
  return (
    <View
      style={{
        borderColor: '#1f2937',
        borderBottomWidth: 1,
        height: TAPE_HEIGHT,
        overflow: 'hidden',
      }}
    >
      <View
        animation={{
          duration: 40_000,
          from: {
            marginLeft: 0,
          },
          repeat: true,
          to: {
            marginLeft: -TAPE_RUN,
          },
        }}
        style={{
          alignItems: 'center',
          flexDirection: 'row',
          height: TAPE_HEIGHT,
          width: TAPE_RUN * 2,
        }}
      >
        {TAPE.map((item) => (
          <Text
            key={item.id}
            style={{
              color: sign(item.change),
              fontFamily: FONT,
              fontSize: 11,
              width: TAPE_ITEM,
            }}
          >
            {item.text}
          </Text>
        ))}
      </View>
    </View>
  )
}

// --- Header ---

function Stats({ rows }: { rows: number }) {
  const [rate, setRate] = useState({ frames: 0, updates: 0 })

  useEffect(() => {
    let last = updates
    let frames = 0
    // Something moves all the time here. In another app this would draw frames for nothing.
    let next = requestAnimationFrame(function count() {
      frames += 1
      next = requestAnimationFrame(count)
    })

    const id = setInterval(() => {
      setRate({ frames, updates: updates - last })
      last = updates
      frames = 0
    }, 1000)

    return () => {
      cancelAnimationFrame(next)
      clearInterval(id)
    }
  }, [])

  return (
    <View
      style={{
        gap: 2,
      }}
    >
      <Text
        style={{
          color: '#f8fafc',
          fontSize: 18,
          fontWeight: 700,
        }}
      >
        Stocks benchmark
      </Text>
      <Text
        style={{
          color: GREEN,
          fontFamily: FONT,
          fontSize: 13,
        }}
      >
        {`${rate.updates} row updates/s, ${rate.frames} fps`}
      </Text>
      <Text
        style={{
          color: MUTED,
          fontFamily: FONT,
          fontSize: 13,
        }}
      >
        {`${rows} rows`}
      </Text>
    </View>
  )
}

function IndexChart({ base, name }: { base: number; name: string }) {
  const [series, setSeries] = useState(() => {
    const out = [base]

    for (let i = 1; i < INDEX_BARS; i += 1) {
      out.push(out[i - 1] * (1 + rand(-0.004, 0.004)))
    }

    return out
  })

  useJitter(
    () => {
      setSeries((prev) => [
        ...prev.slice(1),
        (prev.at(-1) ?? base) * (1 + rand(-0.004, 0.004)),
      ])
    },
    30,
    90
  )

  const last = series.at(-1) ?? base
  const color = sign(last - series[0])

  return (
    <View
      style={{
        flex: 1,
        gap: 4,
      }}
    >
      <Text
        style={{
          color,
          fontFamily: FONT,
          fontSize: 12,
        }}
      >
        {`${name}  ${last.toFixed(2)}`}
      </Text>
      <Bars gap={1} height={100} reference={series[0]} values={series} />
    </View>
  )
}

interface Candle {
  close: number
  high: number
  low: number
  open: number
}

function Candles() {
  const [candles, setCandles] = useState<Candle[]>(() => {
    const out: Candle[] = []
    let price = 100

    for (let i = 0; i < CANDLES; i += 1) {
      const close = price * (1 + rand(-0.02, 0.02))

      out.push({
        close,
        high: Math.max(price, close) * (1 + rand(0, 0.01)),
        low: Math.min(price, close) * (1 - rand(0, 0.01)),
        open: price,
      })
      price = close
    }

    return out
  })

  useJitter(
    () => {
      setCandles((prev) => {
        const last = prev.at(-1)

        if (!last) {
          return prev
        }
        const close = last.close * (1 + rand(-0.006, 0.006))

        // Mostly the live candle moves; now and then a new one opens.
        if (Math.random() < 0.12) {
          return [
            ...prev.slice(1),
            {
              close,
              high: Math.max(last.close, close),
              low: Math.min(last.close, close),
              open: last.close,
            },
          ]
        }

        return [
          ...prev.slice(0, -1),
          {
            ...last,
            close,
            high: Math.max(last.high, close),
            low: Math.min(last.low, close),
          },
        ]
      })
    },
    40,
    120
  )

  const min = Math.min(...candles.map((c) => c.low))
  const max = Math.max(...candles.map((c) => c.high))
  const y = (value: number) => ((max - value) / (max - min)) * CANDLE_HEIGHT

  return (
    <View
      style={{
        flex: 1,
        height: CANDLE_HEIGHT,
        position: 'relative',
      }}
    >
      {candles.map((candle, index) => {
        const color = sign(candle.close - candle.open)
        const top = y(Math.max(candle.open, candle.close))
        const bottom = y(Math.min(candle.open, candle.close))

        return (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed-size ring of candles, position is the identity
            key={`candle${index}`}
            style={{
              height: CANDLE_HEIGHT,
              left: `${(index / CANDLES) * 100}%`,
              position: 'absolute',
              top: 0,
              width: `${100 / CANDLES}%`,
            }}
          >
            <View
              style={{
                background: color,
                height: y(candle.low) - y(candle.high),
                left: '50%',
                position: 'absolute',
                top: y(candle.high),
                width: 1,
              }}
            />
            <View
              style={{
                background: color,
                height: Math.max(bottom - top, 1),
                left: 1,
                position: 'absolute',
                right: 1,
                top,
              }}
            />
          </View>
        )
      })}
    </View>
  )
}

function Breadth() {
  const [advancers, setAdvancers] = useState(0.5)

  useJitter(
    () => {
      setAdvancers((prev) =>
        Math.min(0.9, Math.max(0.1, prev + rand(-0.02, 0.02)))
      )
    },
    20,
    80
  )

  return (
    <View
      style={{
        gap: 4,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
        }}
      >
        <Text
          style={{
            color: GREEN,
            fontFamily: FONT,
            fontSize: 11,
          }}
        >
          {`ADV ${Math.round(advancers * 100)}%`}
        </Text>
        <Text
          style={{
            color: RED,
            fontFamily: FONT,
            fontSize: 11,
          }}
        >
          {`DEC ${Math.round((1 - advancers) * 100)}%`}
        </Text>
      </View>
      <View
        style={{
          flexDirection: 'row',
          height: 10,
        }}
      >
        <View
          style={{
            background: GREEN,
            flexGrow: advancers,
            flexShrink: 1,
            flexBasis: 0,
          }}
        />
        <View
          style={{
            background: RED,
            flexGrow: 1 - advancers,
            flexShrink: 1,
            flexBasis: 0,
          }}
        />
      </View>
    </View>
  )
}

/** A value in -1..1 as a colour: red through dark to green. */
function heat(value: number): Color {
  const strength = Math.round(Math.abs(value) * 200) + 30
  const hex = strength.toString(16).padStart(2, '0')

  return value >= 0 ? `#10${hex}30` : `#${hex}1030`
}

function HeatCell() {
  const [value, setValue] = useState(() => rand(-1, 1))

  useJitter(
    () => setValue((prev) => Math.max(-1, Math.min(1, prev + rand(-0.3, 0.3)))),
    80,
    400
  )

  return (
    <View
      style={{
        background: heat(value),
        borderRadius: 2,
        height: 13,
        width: 13,
      }}
    />
  )
}

const MemoHeatCell = memo(HeatCell)

const HEAT_ROW_IDS = Array.from(
  {
    length: HEAT_ROWS,
  },
  (_, row) => `heat${row}`
)
const HEAT_COL_IDS = Array.from(
  {
    length: HEAT_COLS,
  },
  (_, col) => `cell${col}`
)

function Heatmap() {
  return (
    <View
      style={{
        gap: 2,
      }}
    >
      {HEAT_ROW_IDS.map((rowId) => (
        <View
          key={rowId}
          style={{
            flexDirection: 'row',
            gap: 2,
          }}
        >
          {HEAT_COL_IDS.map((colId) => (
            <MemoHeatCell key={colId} />
          ))}
        </View>
      ))}
    </View>
  )
}

function Header({ rows }: { rows: number }) {
  return (
    <View
      style={{
        borderColor: '#1f2937',
        borderBottomWidth: 1,
        flexDirection: 'row',
        gap: 16,
        height: HEADER_HEIGHT,
        padding: PAD * 2,
      }}
    >
      <View
        style={{
          gap: 12,
          width: 290,
        }}
      >
        <Stats rows={rows} />
        <Breadth />
        <Heatmap />
      </View>
      <View
        style={{
          flex: 1,
          gap: 12,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            gap: 16,
          }}
        >
          <IndexChart base={5200} name="SPX" />
          <IndexChart base={18_300} name="NDX" />
          <IndexChart base={39_100} name="DJI" />
        </View>
        <Candles />
      </View>
    </View>
  )
}

function Screen() {
  const { height, width } = useWindowSize()
  const columns = Math.max(1, Math.floor(width / 560))
  const perColumn = Math.max(
    1,
    // Under the header and the tape, less the headings over each column.
    Math.floor((height - HEADER_HEIGHT - TAPE_HEIGHT - PAD * 2) / ROW_HEIGHT) -
      1
  )
  const columnWidth = Math.floor(
    (width - PAD * 2 - (columns - 1) * PAD) / columns
  )
  const columnIds = Array.from(
    {
      length: columns,
    },
    (_, column) => column
  )
  const rowIds = Array.from(
    {
      length: perColumn,
    },
    (_, row) => row
  )

  return (
    <View
      style={{
        background: '#0b0f14',
        height,
        width,
      }}
    >
      <Header rows={columns * perColumn} />
      <Tape />
      <View
        style={{
          flexDirection: 'row',
          gap: PAD,
          padding: PAD,
        }}
      >
        {columnIds.map((column) => (
          <View
            key={`column${column}`}
            style={{
              width: columnWidth,
            }}
          >
            <Head width={columnWidth} />
            {rowIds.map((row) => (
              <MemoRow
                index={column * perColumn + row}
                key={`row${row}`}
                width={columnWidth}
              />
            ))}
          </View>
        ))}
      </View>
    </View>
  )
}

function Stocks() {
  return (
    <App quitMode="lastWindowClosed">
      <Window minHeight={560} minWidth={900} state="maximized" title="Stocks">
        <Screen />
      </Window>
    </App>
  )
}

render(<Stocks />)
