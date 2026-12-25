// What can be checked from code, run on launch and printed to the console. And a benchmark:
// PUBLIC_PAGE=bench scrolls the grid through the whole test set and prints what it cost.
//
// Keep part of the window in sight: GPUI draws nothing for one that is wholly covered, so no
// image loads and nothing is laid out until it shows again.

import type { ViewHandle } from '@react-gpui/core'
import { Image, Text, useWindowSize, View, Window } from '@react-gpui/core'
import type { Photo } from 'photos-module'
import { footprint, generate, list } from 'photos-module'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import type { PicturesHandle } from './gallery'
import {
  Bar,
  Button,
  colors,
  Grid,
  heightFor,
  name,
  neighbour,
  Preview,
  places,
  Strip,
} from './gallery'

export const COUNT = 3000

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

function expect(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw new Error(message)
  }
}

type Stage = <T>(
  render: (done: (value: T) => void) => ReactNode,
  ms?: number
) => Promise<T>

interface Tools {
  root: string
  stage: Stage
  window: (node: ReactNode) => void
}

/** Loads each image, and says for each its size or why there is none. */
function load(stage: Stage, photos: Photo[]) {
  return stage<Map<string, string>>((done) => {
    const got = new Map<string, string>()
    const answer = (path: string, said: string) => {
      got.set(name(path), said)
      if (got.size === photos.length) {
        done(got)
      }
    }
    return (
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
        {photos.map((photo) => (
          <Image
            key={photo.path}
            onError={({ message }) => answer(photo.path, `error: ${message}`)}
            onLoad={(size) =>
              answer(photo.path, `${size.width}x${size.height}`)
            }
            src={photo.path}
            style={{ width: 80, height: 60 }}
          />
        ))}
      </View>
    )
  })
}

/** Reports what a list says it shows, after sending it somewhere. */
function Sent({
  photos,
  done,
  send,
  horizontal,
}: {
  done: (seen: number[]) => void
  horizontal?: boolean
  photos: Photo[]
  send: (list: PicturesHandle) => void
}) {
  const ref = useRef<PicturesHandle>(null)
  const last = useRef<number[]>([])
  // biome-ignore lint/correctness/useExhaustiveDependencies: once
  useEffect(() => {
    setTimeout(() => ref.current && send(ref.current), 300)
    setTimeout(() => done(last.current), 900)
  }, [])
  const onSeen = (indices: number[]) => {
    last.current = indices
  }

  return (
    <View style={{ width: 600, height: horizontal ? 80 : 400 }}>
      {horizontal ? (
        <Strip onSeen={onSeen} photos={photos} ref={ref} />
      ) : (
        <Grid
          columns={4}
          onSeen={onSeen}
          photos={photos}
          ref={ref}
          width={600}
        />
      )}
    </View>
  )
}

/** Zooms the preview from 1 to 2.5 and collects the widths it was laid out at. */
function Zooming({
  photo,
  done,
}: {
  done: (widths: number[]) => void
  photo: Photo
}) {
  const [zoom, zoomTo] = useState(1)
  const widths = useRef<number[]>([])
  // biome-ignore lint/correctness/useExhaustiveDependencies: once
  useEffect(() => {
    setTimeout(() => zoomTo(2.5), 400)
    setTimeout(() => done(widths.current), 1600)
  }, [])

  return (
    <Preview
      onClose={() => undefined}
      onMove={() => undefined}
      onSize={(width) => widths.current.push(width)}
      photo={photo}
      zoom={zoom}
      zoomTo={zoomTo}
    />
  )
}

function Focused({ done }: { done: (ok: boolean) => void }) {
  const ref = useRef<ViewHandle>(null)
  useEffect(() => {
    ref.current?.focus()
  }, [])
  return <View focusable onFocus={() => done(true)} ref={ref} />
}

function Sized({ done }: { done: (size: string) => void }) {
  const window = useWindowSize()
  return (
    <View
      onLayout={({ width, height }) =>
        done(`${width}x${height} in a ${window.width}x${window.height} window`)
      }
      style={{ flex: 1 }}
    />
  )
}

let library: Photo[] = []

const checks: Record<string, (tools: Tools) => Promise<string>> = {
  'native module: write the test set': async ({ root }) => root,
  'list a folder of thousands': async ({ root }) => {
    const started = performance.now()
    library = await list([root])
    const ms = Math.round(performance.now() - started)
    // The albums, 7 of `formats` plus big.bmp, and 6 broken ones.
    expect(library.length === COUNT + 14, `${library.length} listed`)
    return `${library.length} in ${ms} ms, over the JSON bridge`
  },
  'list files, folders and what is not there': async ({ root }) => {
    const found = await list([
      `${root}/formats`,
      `${root}/broken/notes.txt`,
      `${root}/not-there`,
    ])
    expect(found.length === 9, `${found.length} listed`)
    return 'a folder, a file named on its own, and a missing path left out'
  },
  'every format loads': async ({ root, stage }) => {
    const photos = await list([`${root}/formats`])
    const got = await load(stage, photos)
    const failed = [...got].filter(([, said]) => said.startsWith('error'))
    expect(!failed.length, failed.map((entry) => entry.join(' ')).join('; '))
    return [...got].map((entry) => entry.join(' ')).join(', ')
  },
  'broken files say so': async ({ root, stage }) => {
    const photos = await list([`${root}/broken`])
    const got = await load(stage, photos)
    // A JPEG cut short still decodes, as far as it goes: that is the decoder's way.
    const loaded = [...got].filter(
      ([file, said]) => !(file === 'truncated.jpg' || said.startsWith('error'))
    )
    for (const entry of got) {
      console.log(`  ${entry.join(' ')}`)
    }
    expect(
      !loaded.length,
      `loaded anyway: ${loaded.map((entry) => entry.join(' ')).join(', ')}`
    )
    return `${got.size - 1} errors, truncated.jpg: ${got.get('truncated.jpg')}`
  },
  'masonry renders only what is near': async ({ stage }) => {
    const seen = await stage<number[]>((done) => (
      <Sent done={done} photos={library} send={() => undefined} />
    ))
    expect(seen.length > 4 && seen.length < 60, `${seen.length} viewable`)
    return `${seen.length} of ${library.length} viewable`
  },
  'masonry scrollToItem': async ({ stage }) => {
    const seen = await stage<number[]>((done) => (
      <Sent done={done} photos={library} send={(it) => it.scrollToItem(2000)} />
    ))
    expect(seen.includes(2000), `shows ${seen[0]}..${seen.at(-1)}`)
    return `shows ${seen[0]}..${seen.at(-1)}`
  },
  'masonry to its end': async ({ stage }) => {
    const seen = await stage<number[]>((done) => (
      <Sent
        done={done}
        photos={library.slice(0, 200)}
        send={(it) => it.scrollTo({ y: Number.POSITIVE_INFINITY })}
      />
    ))
    expect(seen.includes(199), `shows ${seen[0]}..${seen.at(-1)}`)
    return 'reaches the last item'
  },
  'filmstrip scrolls sideways': async ({ stage }) => {
    const seen = await stage<number[]>((done) => (
      <Sent
        done={done}
        horizontal
        photos={library}
        send={(it) => it.scrollToItem(1500)}
      />
    ))
    expect(seen.includes(1500), `shows ${seen[0]}..${seen.at(-1)}`)
    return `shows ${seen[0]}..${seen.at(-1)}`
  },
  'arrow keys in a masonry': () => {
    // Two columns: 0 and 4 on the left, 1, 2 and 3 on the right.
    const grid = places([300, 100, 100, 100, 100], 2)
    const moves = [
      neighbour(grid, 0, 'down'),
      neighbour(grid, 3, 'up'),
      neighbour(grid, 0, 'right'),
      neighbour(grid, 4, 'left'),
      neighbour(grid, 0, 'up'),
    ].join()
    expect(moves === '4,2,2,4,0', `${grid.map((g) => g.column)} -> ${moves}`)
    return Promise.resolve('up, down, left and right')
  },
  'focus from code': async ({ stage }) => {
    await stage<boolean>((done) => <Focused done={done} />)
    return 'onFocus after ref.focus()'
  },
  'maxPixelSize decodes smaller': async ({ stage }) => {
    const photo = library.find((item) => item.path.endsWith('big.bmp'))
    expect(photo, 'no big.bmp')
    // With no size of its own an image is laid out at the size it was decoded at.
    const sizes = (maxPixelSize?: number) =>
      stage<string>((done) => {
        let file = ''
        let drawn = ''
        const both = () => file && drawn && done(`${drawn} of ${file}`)
        return (
          <View style={{ alignItems: 'flex-start' }}>
            <View
              key={maxPixelSize ?? 'full'}
              onLayout={({ width, height }) => {
                if (width > 0) {
                  drawn = `${Math.round(width)}x${Math.round(height)}`
                  both()
                }
              }}
            >
              <Image
                maxPixelSize={maxPixelSize}
                onLoad={({ width, height }) => {
                  file = `${width}x${height}`
                  both()
                }}
                src={photo.path}
              />
            </View>
          </View>
        )
      })
    const small = await sizes(320)
    expect(small === '320x213 of 3000x2000', small)
    const full = await sizes()
    expect(full === '3000x2000 of 3000x2000', full)
    return `${small}; without it ${full}`
  },
  'preview zoom is animated': async ({ stage }) => {
    const photo = library.find((item) => item.path.endsWith('big.bmp'))
    expect(photo, 'no big.bmp')
    const widths = await stage<number[]>(
      (done) => <Zooming done={done} photo={photo} />,
      20_000
    )
    const distinct = new Set(widths.map(Math.round))
    expect(distinct.size > 4, `laid out at ${[...distinct]}`)
    return `${distinct.size} sizes from ${Math.round(widths[0])} to ${Math.round(widths.at(-1) ?? 0)} px`
  },
  'a second window opens': async ({ window }) => {
    const size = await new Promise<string>((done, fail) => {
      setTimeout(() => fail(new Error('no layout in 5 s')), 5000)
      window(
        <Window height={240} title="Check window" width={320}>
          <Sized done={done} />
        </Window>
      )
    })
    window(null)
    return size
  },
  'images nothing shows are freed': async ({ root, stage }) => {
    // More than the host keeps spare: about 0.5 MB each, decoded.
    const folders = [1, 2, 3, 4].map((album) => `${root}/album-${album}`)
    const photos = (await list(folders)).slice(0, 600)
    await load(stage, photos)
    await sleep(300)
    const shown = footprint()
    // Something else on the stage: the images are unmounted.
    await stage<boolean>((done) => <Focused done={done} />)
    await sleep(1000)
    const hidden = footprint()
    const said = `${photos.length} images: ${shown.toFixed(0)} MB shown, ${hidden.toFixed(0)} once unmounted`
    expect(hidden < shown - 100, said)
    return said
  },
}

export function Checks({
  window,
  done,
}: {
  done: () => void
  window: Tools['window']
}) {
  const [results, setResults] = useState<[string, boolean, string][]>([])
  const [shown, setShown] = useState<ReactNode>(null)
  const view = useRef<ViewHandle>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on opening
  useEffect(() => {
    let turn = 0
    const stage: Stage = (render, ms = 15_000) =>
      new Promise((resolve, reject) => {
        turn += 1
        const timer = setTimeout(
          () => reject(new Error(`nothing in ${ms} ms`)),
          ms
        )
        setShown(
          <View key={turn}>
            {render((value) => {
              clearTimeout(timer)
              resolve(value)
            })}
          </View>
        )
      })

    const run = async () => {
      const root = await generate(COUNT)
      for (const [check, body] of Object.entries(checks)) {
        let line: [string, boolean, string]
        try {
          // biome-ignore lint/performance/noAwaitInLoops: one at a time, on one stage
          line = [check, true, await body({ root, stage, window })]
        } catch (error) {
          line = [check, false, String(error)]
        }
        setShown(null)
        console.log(
          `[check] ${line[1] ? 'PASS' : 'FAIL'} ${line[0]}: ${line[2]}`
        )
        setResults((last) => [...last, line])
      }
      console.log('[check] done')
    }
    run().catch((error) => console.log(`[check] FAIL setup: ${error}`))
  }, [])

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View
        ref={view}
        style={{
          flex: 1,
          padding: 12,
          gap: 4,
          overflow: 'scroll',
          background: colors.background,
          color: colors.text,
        }}
      >
        <View style={{ flexDirection: 'row' }}>
          <Button label="Open the gallery" onPress={done} />
        </View>
        {results.map(([check, ok, detail]) => (
          <View key={check} style={{ flexDirection: 'row', gap: 8 }}>
            <Text style={{ color: ok ? '#4ade80' : colors.bad }}>
              {ok ? 'PASS' : 'FAIL'}
            </Text>
            <Text style={{ flex: 1, minWidth: 0, fontSize: 12 }}>
              {check}: {detail}
            </Text>
          </View>
        ))}
        {shown}
      </View>
      <Bar target={view} />
    </View>
  )
}

const at = (sorted: number[], part: number) =>
  Math.round(sorted[Math.floor((sorted.length - 1) * part)] ?? 0)

/** Scrolls the whole grid, a third of a view at a time, and prints what that cost. */
export function Bench() {
  const window = useWindowSize()
  const [photos, setPhotos] = useState<Photo[]>([])
  const [said, setSaid] = useState('Writing the test set…')
  const grid = useRef<PicturesHandle>(null)
  const columns = Math.floor(window.width / 180)

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on opening
  useEffect(() => {
    const run = async () => {
      const found = await list([await generate(COUNT)])
      // The albums alone: all of one size, so the numbers are about number and not the odd one.
      const albums = found.filter((photo) => photo.path.includes('/album-'))
      const column = window.width / columns
      const total =
        albums.reduce((sum, photo) => sum + heightFor(photo, column), 0) /
        columns
      console.log(
        `[bench] ${albums.length} photos, ${Math.round(total)} px; empty ${footprint().toFixed(0)} MB`
      )
      setPhotos(albums)
      await sleep(1500)
      console.log(`[bench] first screen ${footprint().toFixed(0)} MB`)

      // A frame callback is a 16 ms timer here: a long gap is the main thread held up.
      const gaps: number[] = []
      let last = performance.now()
      let running = true
      const tick = (now: number) => {
        gaps.push(now - last)
        last = now
        if (running) {
          requestAnimationFrame(tick)
        }
      }
      requestAnimationFrame(tick)

      const started = performance.now()
      let report = 1
      for (let offset = 0; offset < total; offset += 250) {
        grid.current?.scrollTo({ y: offset })
        // biome-ignore lint/performance/noAwaitInLoops: that is the scrolling
        await sleep(50)
        if (offset >= (total * report) / 5) {
          const line = `[bench] ${report * 20}%: ${footprint().toFixed(0)} MB`
          console.log(line)
          setSaid(line)
          report += 1
        }
      }
      running = false
      await sleep(1000)
      const sorted = gaps.sort((a, b) => a - b)
      const line = `[bench] done in ${Math.round((performance.now() - started) / 1000)} s: ${footprint().toFixed(0)} MB, timer gaps p50 ${at(sorted, 0.5)} p95 ${at(sorted, 0.95)} p99 ${at(sorted, 0.99)} max ${at(sorted, 1)} ms over ${sorted.length}`
      console.log(line)
      setSaid(line)
    }
    run().catch((error) => console.log(`[bench] failed: ${error}`))
  }, [])

  return (
    <View
      style={{ flex: 1, background: colors.background, color: colors.text }}
    >
      <Text style={{ fontSize: 11 }}>{said}</Text>
      <Grid columns={columns} photos={photos} ref={grid} width={window.width} />
    </View>
  )
}
