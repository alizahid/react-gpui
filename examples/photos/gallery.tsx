// The pieces of the browser: a masonry grid, a filmstrip and a preview over them.

import type {
  KeyEvent,
  ListHandle,
  MouseEvent,
  ViewHandle,
} from '@react-gpui/core'
import {
  Anchored,
  Image,
  List,
  Text,
  useWindowSize,
  View,
} from '@react-gpui/core'
import type { Photo } from 'photos-module'
import type { Ref } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'

export const colors = {
  background: '#0f1115',
  surface: '#1a1d24',
  muted: '#8b93a3',
  text: '#e7e9ee',
  brand: '#4f8cff',
  bad: '#f87171',
} as const

export const GAP = 8
export const STRIP = 76

// Either slash: Windows' paths have both.
export const name = (path: string) =>
  path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)

/** The height of a picture for a width, kept within reason, 3:4 for one of no known shape. */
export const heightFor = (photo: Photo, width: number) =>
  Math.round(
    width *
      (photo.width
        ? Math.min(Math.max(photo.height / photo.width, 0.4), 2.5)
        : 0.75)
  )

/**
 * Where each picture is in the grid: the same rule as `<List masonryColumns>`, which does not
 * say where it put them, and the arrow keys need to know.
 */
export function places(heights: number[], columns: number) {
  const ends = new Array<number>(columns).fill(0)

  return heights.map((height) => {
    const column = ends.indexOf(Math.min(...ends))
    const top = ends[column]
    ends[column] = top + height + GAP
    return { column, middle: top + height / 2 }
  })
}

/** The picture an arrow key goes to from `index`. */
export function neighbour(
  grid: ReturnType<typeof places>,
  index: number,
  key: string
) {
  const from = grid[index]
  if (!from) {
    return 0
  }
  if (key === 'up' || key === 'down') {
    const step = key === 'up' ? -1 : 1
    for (let at = index + step; grid[at]; at += step) {
      if (grid[at].column === from.column) {
        return at
      }
    }
    return index
  }
  const column = from.column + (key === 'left' ? -1 : 1)
  let best = index
  let near = Number.POSITIVE_INFINITY
  for (const [at, spot] of grid.entries()) {
    const off = Math.abs(spot.middle - from.middle)
    if (spot.column === column && off < near) {
      best = at
      near = off
    }
  }
  return best
}

/** A picture in a box, or why there is none. */
export function Thumb({
  photo,
  fit = 'cover',
}: {
  photo: Photo
  fit?: 'cover' | 'contain'
}) {
  const [broken, setBroken] = useState(false)

  if (broken) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          background: colors.surface,
        }}
      >
        <Text style={{ color: colors.bad, fontSize: 11 }}>Can’t read</Text>
        <Text style={{ color: colors.muted, fontSize: 10 }}>
          {name(photo.path)}
        </Text>
      </View>
    )
  }

  return (
    <Image
      // Thumbnails are 2x the widest they are drawn; the preview is the whole file.
      maxPixelSize={fit === 'cover' ? 480 : undefined}
      objectFit={fit}
      onError={() => setBroken(true)}
      src={photo.path}
      style={{ width: '100%', height: '100%' }}
    />
  )
}

interface PicturesProps {
  onOpen?: (index: number) => void
  onPick?: (index: number, event: MouseEvent) => void
  onSeen?: (indices: number[]) => void
  photos: Photo[]
  ref?: Ref<ListHandle>
  selected?: Set<string>
}

function Cell({
  photo,
  index,
  selected,
  onPick,
  onOpen,
  height,
}: {
  height?: number
  index: number
  photo: Photo
} & Pick<PicturesProps, 'onOpen' | 'onPick' | 'selected'>) {
  const chosen = selected?.has(photo.path)
  const count = chosen ? (selected?.size ?? 1) : 1

  return (
    <View
      drag={photo.path}
      dragFiles={[photo.path]}
      dragPreview={
        <View
          style={{
            padding: 8,
            borderRadius: 6,
            background: colors.brand,
            color: '#ffffff',
          }}
        >
          <Text>{count > 1 ? `${count} photos` : name(photo.path)}</Text>
        </View>
      }
      dragType="photo"
      // Not focusable, so the keyboard stays with what is around the list: a cell is gone
      // once it scrolls away.
      focusable={false}
      onClick={(event) => {
        if (event.clickCount === 2) {
          onOpen?.(index)
        } else {
          onPick?.(index, event)
        }
      }}
      style={{
        width: '100%',
        height: height ?? '100%',
        borderWidth: 3,
        borderRadius: 6,
        overflow: 'hidden',
        borderColor: {
          default: chosen ? colors.brand : '#0000',
          ':hover': chosen ? colors.brand : colors.muted,
        },
      }}
    >
      <Thumb photo={photo} />
    </View>
  )
}

const seen =
  (report: PicturesProps['onSeen']) =>
  ({ viewableItems }: { viewableItems: { index: number }[] }) =>
    report?.(viewableItems.map((item) => item.index))

export function Grid({
  photos,
  width,
  columns,
  ref,
  onSeen,
  ...cell
}: PicturesProps & { columns: number; width: number }) {
  const column = (width - GAP * (columns + 1)) / columns
  const size = useCallback((photo: Photo) => heightFor(photo, column), [column])

  return (
    <List
      contentStyle={{ gap: GAP, padding: GAP }}
      data={photos}
      empty={
        <View style={{ flex: 1, alignItems: 'center', paddingTop: 80 }}>
          <Text style={{ color: colors.muted }}>
            Drop files or folders here
          </Text>
        </View>
      }
      itemSize={size}
      keyExtractor={(photo) => photo.path}
      masonryColumns={columns}
      onViewableItemsChanged={onSeen && seen(onSeen)}
      ref={ref}
      renderItem={({ item, index }) => (
        <Cell {...cell} index={index} photo={item} />
      )}
      style={{ flex: 1 }}
    />
  )
}

export function Strip({ photos, ref, onSeen, ...cell }: PicturesProps) {
  return (
    <List
      contentStyle={{ gap: GAP, paddingX: GAP, paddingY: 4 }}
      data={photos}
      horizontal
      itemSize={STRIP}
      keyExtractor={(photo) => photo.path}
      onViewableItemsChanged={onSeen && seen(onSeen)}
      ref={ref}
      renderItem={({ item, index }) => (
        <Cell {...cell} height={STRIP - 12} index={index} photo={item} />
      )}
      style={{ height: STRIP - 4, background: colors.surface }}
    />
  )
}

export function Button({
  label,
  onPress,
}: {
  label: string
  onPress: () => void
}) {
  return (
    <View
      onClick={onPress}
      style={{
        paddingX: 10,
        paddingY: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: { default: '#333a47', ':focus-visible': colors.brand },
        background: { default: colors.surface, ':hover': '#272c36' },
      }}
    >
      <Text>{label}</Text>
    </View>
  )
}

export interface PreviewProps {
  onClose: () => void
  onMove: (by: number) => void
  onPopOut?: () => void
  /** The size the picture is drawn at, each time it changes. */
  onSize?: (width: number) => void
  photo: Photo
  zoom: number
  zoomTo: (zoom: number) => void
}

/** The picture over the whole window. Zoom is a spring between its fitted size and twice it. */
export function Preview({
  photo,
  zoom,
  zoomTo,
  onClose,
  onMove,
  onPopOut,
  onSize,
}: PreviewProps) {
  const window = useWindowSize()
  const view = useRef<ViewHandle>(null)
  useEffect(() => {
    view.current?.focus()
  }, [])

  const width = photo.width || 400
  const height = photo.height || 300
  const fit = Math.min(
    (window.width - 40) / width,
    (window.height - 90) / height
  )
  const at = (times: number) => ({
    width: Math.round(width * fit * times),
    height: Math.round(height * fit * times),
  })

  const keys = ({ key }: KeyEvent) => {
    if (key === 'escape' || key === 'space') {
      onClose()
    } else if (key === 'left' || key === 'right') {
      onMove(key === 'left' ? -1 : 1)
    } else if (key === '=' || key === '+') {
      zoomTo(Math.min(zoom + 0.5, 4))
    } else if (key === '-') {
      zoomTo(Math.max(zoom - 0.5, 1))
    } else if (key === '0') {
      zoomTo(1)
    }
  }

  return (
    <Anchored
      position={{ x: 0, y: 0 }}
      style={{
        width: window.width,
        height: window.height,
        background: '#000000f2',
        color: colors.text,
      }}
    >
      <View
        animation={{ duration: 150, from: { opacity: 0 } }}
        focusable
        onKeyDown={keys}
        ref={view}
        style={{ flex: 1, opacity: 1 }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            padding: 8,
          }}
        >
          <Text style={{ flex: 1 }}>
            {name(photo.path)} · {photo.width} × {photo.height} ·{' '}
            {Math.round(photo.bytes / 1024)} KB · {zoom}×
          </Text>
          <Button label="−" onPress={() => zoomTo(Math.max(zoom - 0.5, 1))} />
          <Button label="+" onPress={() => zoomTo(Math.min(zoom + 0.5, 4))} />
          {onPopOut ? <Button label="Window" onPress={onPopOut} /> : null}
          <Button label="Close" onPress={onClose} />
        </View>
        <View style={{ flex: 1, minHeight: 0, overflow: 'scroll' }}>
          <View
            key={photo.path}
            onClick={() => zoomTo(zoom === 1 ? 2.5 : 1)}
            onLayout={onSize && ((event) => onSize(event.width))}
            spring={{
              phase: zoom - 1,
              damping: 28,
              stiffness: 220,
              from: at(1),
              to: at(2),
            }}
            style={{ ...at(1), margin: 'auto', flexShrink: 0 }}
          >
            <Thumb fit="contain" photo={photo} />
          </View>
        </View>
      </View>
    </Anchored>
  )
}
