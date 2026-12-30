import type { AudioRepeat, AudioTrack } from '@react-gpui/audio'
import {
  createAudioPlayer,
  useAudioProgress,
  useAudioState,
} from '@react-gpui/audio'
import { Image, Text, View } from '@react-gpui/core'
import { Button as Pressable } from '@react-gpui/ui'
import { Button, Line, SeekBar, styles, VOLUME } from './ui'

const songs: AudioTrack[] = [
  { file: 'harbour.m4a', title: 'Harbour' },
  { file: 'lanterns.mp3', title: 'Lanterns' },
  { file: 'slow-rain.m4a', title: 'Slow Rain' },
].map(({ file, title }) => ({
  album: 'Soft Chords',
  artist: 'ffmpeg',
  artwork: `assets/${file.split('.')[0]}.jpg`,
  src: `assets/${file}`,
  title,
}))

// The current song goes first, so that every other one is still to come.
const shuffled = (current?: AudioTrack) =>
  songs
    .map((song) => ({
      at: song.src === current?.src ? -1 : Math.random(),
      song,
    }))
    .sort((a, b) => a.at - b.at)
    .map(({ song }) => song)

// Not in a component, so it plays on while another section shows.
const music = createAudioPlayer(songs)

music.setVolume(VOLUME)

const repeats: Record<AudioRepeat, { label: string; next: AudioRepeat }> = {
  all: { label: 'Repeat: all', next: 'one' },
  off: { label: 'Repeat: off', next: 'all' },
  one: { label: 'Repeat: this song', next: 'off' },
}

// Apart, so that only this renders as the song goes on.
function Progress() {
  const { duration, position } = useAudioProgress(music)

  return (
    <SeekBar duration={duration} onSeek={music.seekTo} position={position} />
  )
}

/** What plays, for the header. */
export function NowPlaying() {
  const { playing, track } = useAudioState(music)

  return (
    <View style={styles.row}>
      <Text style={styles.quiet}>{track?.title}</Text>
      <Button
        icon={playing ? 'pause' : 'play'}
        label={playing ? 'Pause the music' : 'Play the music'}
        onClick={playing ? music.pause : music.play}
      />
    </View>
  )
}

export function Music() {
  const { buffering, error, playing, queue, repeat, track, volume } =
    useAudioState(music)

  return (
    <View style={styles.music}>
      <View style={styles.songs}>
        {queue.map(({ artist, id, title }) => (
          <Pressable
            key={id}
            onClick={() => {
              music.skipTo(id)
              music.play()
            }}
            style={[
              styles.button,
              styles.song,
              id === track?.id && styles.current,
            ]}
          >
            <Text>{title}</Text>
            <Text style={styles.quiet}>{artist}</Text>
          </Pressable>
        ))}
        <Button
          label="Shuffle"
          onClick={() => music.setQueue(shuffled(track))}
        />
        <Button label="In order" onClick={() => music.setQueue(songs)} />
      </View>
      <View style={styles.player}>
        {track?.artwork ? (
          <Image objectFit="cover" src={track.artwork} style={styles.artwork} />
        ) : null}
        <Text style={styles.title}>{track?.title ?? 'Nothing to play'}</Text>
        <View style={[styles.row, styles.controls]}>
          <Progress />
        </View>
        <View style={styles.row}>
          <Button icon="previous" label="Previous" onClick={music.previous} />
          <Button
            icon={playing ? 'pause' : 'play'}
            label={playing ? 'Pause' : 'Play'}
            onClick={playing ? music.pause : music.play}
            style={styles.main}
          />
          <Button icon="next" label="Next" onClick={music.next} />
        </View>
        <View style={[styles.row, styles.controls]}>
          <Text style={styles.quiet}>Volume</Text>
          <Line
            label="Volume"
            max={1}
            onChange={music.setVolume}
            value={volume}
          />
          <Button
            label={repeats[repeat].label}
            onClick={() => music.setRepeat(repeats[repeat].next)}
          />
        </View>
        <Text style={styles.quiet}>
          {error?.message ?? (buffering ? 'Loading' : '')}
        </Text>
      </View>
    </View>
  )
}
