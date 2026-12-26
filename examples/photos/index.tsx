import type { KeyEvent, MouseEvent, ViewHandle } from '@react-gpui/core'
import {
  App,
  Files,
  openWindow,
  render,
  Text,
  useWindow,
  useWindowSize,
  View,
  Window,
} from '@react-gpui/core'
import type { Photo } from 'photos-module'
import { generate, list } from 'photos-module'
import type { ReactNode } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Bench, Checks, COUNT } from './checks'
import type { PicturesHandle } from './gallery'
import {
  Button,
  colors,
  Grid,
  heightFor,
  name,
  neighbour,
  Preview,
  places,
  Strip,
  Thumb,
} from './gallery'

declare module '@react-gpui/core' {
  interface Windows {
    photo: (photo: Photo) => void
  }
}

const SIDEBAR = 160
const ALBUMS = ['Favorites', 'Rejects']

function Gallery() {
  const window = useWindowSize()
  const [library, setLibrary] = useState<Photo[]>([])
  const [albums, setAlbums] = useState<Record<string, Set<string>>>({})
  const [album, setAlbum] = useState('')
  const [selected, setSelected] = useState(() => new Set<string>())
  const [cursor, setCursor] = useState(0)
  const [preview, setPreview] = useState(
    process.env.PUBLIC_PREVIEW !== undefined
  )
  const [zoom, setZoom] = useState(1)
  const [status, setStatus] = useState('')
  const keyboard = useRef<ViewHandle>(null)
  const grid = useRef<PicturesHandle>(null)
  const strip = useRef<PicturesHandle>(null)

  const photos = useMemo(
    () =>
      album
        ? library.filter((photo) => albums[album]?.has(photo.path))
        : library,
    [library, albums, album]
  )
  const width = window.width - SIDEBAR
  const columns = Math.max(2, Math.floor(width / 180))
  const layout = useMemo(() => {
    const column = width / columns
    return places(
      photos.map((photo) => heightFor(photo, column)),
      columns
    )
  }, [photos, width, columns])

  const add = async (paths: string[]) => {
    const started = performance.now()
    try {
      const found = await list(paths)
      setLibrary((last) => {
        const known = new Set(last.map((photo) => photo.path))
        return [...last, ...found.filter((photo) => !known.has(photo.path))]
      })
      setStatus(
        `${found.length} listed in ${Math.round(performance.now() - started)} ms`
      )
    } catch (error) {
      setStatus(String(error))
    }
  }
  const testSet = async () => {
    setStatus('Writing the test set…')
    await add([await generate(COUNT)])
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on opening
  useEffect(() => {
    keyboard.current?.focus()
    if (process.env.PUBLIC_PAGE === 'gallery') {
      testSet().catch(console.error)
    }
  }, [])

  const go = (index: number, extend = false) => {
    const photo = photos[index]
    if (!photo) {
      return
    }
    setCursor(index)
    setSelected((last) =>
      extend ? new Set([...last, photo.path]) : new Set([photo.path])
    )
    grid.current?.scrollToItem(index)
    strip.current?.scrollToItem(index)
  }

  const pick = (index: number, { modifiers }: MouseEvent) => {
    const photo = photos[index]
    if (modifiers.shift) {
      const [from, to] = [cursor, index].sort((a, b) => a - b)
      setSelected(new Set(photos.slice(from, to + 1).map((item) => item.path)))
    } else if (modifiers.meta) {
      setCursor(index)
      setSelected((last) => {
        const next = new Set(last)
        if (!next.delete(photo.path)) {
          next.add(photo.path)
        }
        return next
      })
    } else {
      go(index)
    }
  }

  const open = (index: number) => {
    go(index)
    setZoom(1)
    setPreview(true)
  }
  const close = () => {
    setPreview(false)
    keyboard.current?.focus()
  }

  const keys = ({ key, modifiers }: KeyEvent) => {
    if (key === 'left' || key === 'right' || key === 'up' || key === 'down') {
      go(neighbour(layout, cursor, key), modifiers.shift)
    } else if (key === 'home' || key === 'end') {
      go(key === 'home' ? 0 : photos.length - 1)
    } else if (key === 'a' && modifiers.meta) {
      setSelected(new Set(photos.map((photo) => photo.path)))
    } else if (key === 'escape') {
      setSelected(new Set())
    } else if ((key === 'enter' || key === 'space') && photos[cursor]) {
      open(cursor)
    }
  }

  const put = (into: string, dragged: string) => {
    const paths = selected.has(dragged) ? [...selected] : [dragged]
    setAlbums((last) => ({
      ...last,
      [into]: new Set([...(last[into] ?? []), ...paths]),
    }))
  }

  const shown = photos[cursor]
  const pictures = {
    onOpen: open,
    onPick: pick,
    photos,
    selected,
  }

  return (
    <View
      onDropFiles={({ paths }) => add(paths)}
      style={{
        flex: 1,
        minHeight: 0,
        flexDirection: 'row',
        color: colors.text,
        background: {
          default: colors.background,
          ':drag-accept': '#16243d',
        },
      }}
    >
      <View
        style={{
          width: SIDEBAR,
          padding: 8,
          gap: 6,
          background: colors.surface,
        }}
      >
        <Button
          label="Open folder…"
          onPress={async () => {
            const chosen = await Files.pick({
              directories: true,
              multiple: true,
            })
            if (chosen.length) {
              await add(chosen.map(({ path }) => path))
            }
          }}
        />
        <Button label={`Test set (${COUNT})`} onPress={testSet} />
        <Button
          label="Clear"
          onPress={() => {
            setLibrary([])
            setAlbums({})
            setSelected(new Set())
            setCursor(0)
          }}
        />
        {['', ...ALBUMS].map((into) => (
          <View
            accept="photo"
            key={into}
            onClick={() => {
              setAlbum(into)
              setCursor(0)
            }}
            onDrop={into ? ({ value }) => put(into, String(value)) : undefined}
            style={{
              padding: 6,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: {
                default: album === into ? colors.brand : '#0000',
                ':drag-accept': '#22c55e',
              },
            }}
          >
            <Text>
              {into || 'All'} (
              {into ? (albums[into]?.size ?? 0) : library.length})
            </Text>
          </View>
        ))}
        <View style={{ flex: 1 }} />
        <Text style={{ color: colors.muted, fontSize: 11 }}>
          {photos.length} shown, {selected.size} selected
        </Text>
        <Text style={{ color: colors.muted, fontSize: 11 }}>{status}</Text>
        {shown ? (
          <Text style={{ color: colors.muted, fontSize: 11 }}>
            {name(shown.path)}
          </Text>
        ) : null}
      </View>
      <View
        focusable
        onKeyDown={keys}
        ref={keyboard}
        style={{ flex: 1, minWidth: 0 }}
      >
        <Grid {...pictures} columns={columns} ref={grid} width={width} />
        <Strip {...pictures} ref={strip} />
      </View>
      {preview && shown ? (
        <Preview
          onClose={close}
          onMove={(by) => {
            const next = cursor + by
            if (photos[next]) {
              go(next)
              setZoom(1)
            }
          }}
          onPopOut={() => openWindow('photo', shown)}
          photo={shown}
          zoom={zoom}
          zoomTo={setZoom}
        />
      ) : null}
    </View>
  )
}

/** What is in the window a photo is popped out to. */
function Popped() {
  const { params: photo } = useWindow('photo')

  return (
    <View style={{ flex: 1, background: '#000000' }}>
      <Thumb fit="contain" photo={photo} />
    </View>
  )
}

function Root() {
  const [extra, setExtra] = useState<ReactNode>(null)
  const [page, setPage] = useState(process.env.PUBLIC_PAGE ?? 'checks')

  let content = <Gallery />
  if (page === 'checks') {
    content = <Checks done={() => setPage('gallery')} window={setExtra} />
  } else if (page === 'bench') {
    content = <Bench />
  }

  return (
    <App quitMode="lastWindowClosed">
      {/* PUBLIC_X and PUBLIC_Y place the window, to measure it out of the way. */}
      <Window
        height={700}
        title="Photos"
        width={1000}
        x={Number(process.env.PUBLIC_X) || undefined}
        y={Number(process.env.PUBLIC_Y) || undefined}
      >
        {content}
      </Window>
      {/* One for each photo, which comes to the front when it is popped out again. */}
      <Window id="photo" title={({ path }) => name(path)}>
        <Popped />
      </Window>
      {extra}
    </App>
  )
}

render(<Root />)
