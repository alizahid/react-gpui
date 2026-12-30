import { List, Text, View } from '@react-gpui/core'
import { Dialog } from '@react-gpui/ui'
import type { VideoHandle } from '@react-gpui/video'
import { Video } from '@react-gpui/video'
import { useRef, useState } from 'react'
import { Button, SeekBar, styles, VOLUME } from './ui'

const clips = [
  { name: 'dusk', title: 'Dusk' },
  { name: 'fractal', title: 'Into the fractal' },
  { name: 'tall', title: 'Held upright' },
  { name: 'colony', title: 'Colony' },
  { name: 'clock', title: 'Counting' },
  { name: 'spiral', title: 'Spiral' },
  { name: 'clock-blue', title: 'Counting again' },
]

const posts = Array.from({ length: 40 }, (_, index) => {
  const { name, title } = clips[index % clips.length]

  return {
    id: index,
    poster: `assets/${name}.jpg`,
    title: `${index + 1}. ${title}`,
    video: `assets/${name}.mp4`,
  }
})

type Post = (typeof posts)[number]

// A row far from the view is unmounted, and its video with it. This is where it was.
const positions = new Map<number, number>()

interface Muting {
  muted: boolean
  setMuted: (muted: boolean) => void
}

function PostRow({
  covered,
  muted,
  onOpen,
  post,
  setMuted,
}: Muting & {
  covered: boolean
  onOpen: (post: Post) => void
  post: Post
}) {
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState('')

  return (
    <View style={styles.post}>
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Text>{post.title}</Text>
        <Text style={error ? styles.quiet : styles.accent}>
          {error || (playing ? 'Playing' : '')}
        </Text>
      </View>
      <Video
        aria-label={post.title}
        // What is drawn over a video does not stop it, so the feed waits for the dialog.
        autoPlay={covered ? false : 'visible'}
        loop
        muted={muted}
        onError={(event) => setError(event.message)}
        onPlayingChange={(event) => setPlaying(event.playing)}
        onProgress={(event) => positions.set(post.id, event.position)}
        poster={post.poster}
        src={post.video}
        startAt={positions.get(post.id)}
        style={[styles.video, { height: 342 }]}
        volume={VOLUME}
      >
        <View style={styles.row}>
          <Button
            icon="open"
            label={`Open ${post.title}`}
            onClick={() => onOpen(post)}
            style={styles.over}
          />
          <Button
            icon={muted ? 'muted' : 'sound'}
            label={muted ? 'Turn the sound on' : 'Turn the sound off'}
            onClick={() => setMuted(!muted)}
            style={styles.over}
          />
        </View>
      </Video>
    </View>
  )
}

/** One video with controls of its own. */
function Player({ muted, post, setMuted }: Muting & { post: Post }) {
  const video = useRef<VideoHandle>(null)
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [position, setPosition] = useState(positions.get(post.id) ?? 0)

  const toggle = () =>
    playing ? video.current?.pause() : video.current?.play()

  return (
    <>
      <Video
        aria-label={post.title}
        autoPlay
        muted={muted}
        onClick={toggle}
        onLoad={(event) => setDuration(event.duration)}
        onPlayingChange={(event) => setPlaying(event.playing)}
        onProgress={(event) => {
          setPosition(event.position)
          positions.set(post.id, event.position)
        }}
        poster={post.poster}
        ref={video}
        src={post.video}
        startAt={positions.get(post.id)}
        style={[styles.video, { height: 387 }]}
        volume={VOLUME}
      />
      <View style={styles.row}>
        <Button
          icon={playing ? 'pause' : 'play'}
          label={playing ? 'Pause' : 'Play'}
          onClick={toggle}
        />
        <SeekBar
          duration={duration}
          onSeek={(to) => {
            // Shown at once. The video says where it is only when it has got there.
            setPosition(to)
            video.current?.seekTo(to)
          }}
          position={position}
        />
        <Button
          icon={muted ? 'muted' : 'sound'}
          label={muted ? 'Turn the sound on' : 'Turn the sound off'}
          onClick={() => setMuted(!muted)}
        />
        <Dialog.Close style={styles.button}>
          <Text>Close</Text>
        </Dialog.Close>
      </View>
    </>
  )
}

export function Videos() {
  const [muted, setMuted] = useState(true)
  const [opened, setOpened] = useState<Post>()

  return (
    <>
      <List
        aria-label="Videos"
        count={posts.length}
        estimatedItemHeight={397}
        itemKey={(index) => posts[index].id}
        renderItem={(index) => (
          <PostRow
            covered={opened !== undefined}
            muted={muted}
            onOpen={setOpened}
            post={posts[index]}
            setMuted={setMuted}
          />
        )}
        style={styles.panel}
      />
      <Dialog.Root
        onChange={() => setOpened(undefined)}
        open={opened !== undefined}
      >
        <Dialog.Backdrop style={styles.backdrop} />
        <Dialog.Popup style={styles.popup}>
          <Dialog.Title style={styles.title}>{opened?.title}</Dialog.Title>
          {opened ? (
            <Player muted={muted} post={opened} setMuted={setMuted} />
          ) : null}
        </Dialog.Popup>
      </Dialog.Root>
    </>
  )
}
