import type {
  Application,
  FocusHandle,
  ImageProps,
  ObjectFit,
} from '@react-gpui/core'
import { native, requireNativeComponent } from '@react-gpui/core'
import type { ReactNode, Ref } from 'react'
import { useImperativeHandle, useRef, useState } from 'react'

/** A handler for an event, which gets the app too, as every handler does. */
type Handler<Event> = (event: Event, app: Application) => void

/**
 * Why a video does not play. `unsupported` is a kind of file the system does not play, or a system
 * it does not play on yet; `notFound` is no file there, or none at the URL; `network` is a server
 * that does not answer; and `decode` is a file that is damaged.
 */
export type VideoErrorCode = 'unsupported' | 'notFound' | 'network' | 'decode'

/** What `onLoad` is told. */
export interface VideoLoadEvent {
  /** How long it is, in seconds, and 0 for a stream that has no end. */
  duration: number
  /** Its own size, in pixels, the way up it is shown. 0 for a file with only sound. */
  height: number
  type: 'load'
  width: number
}

/** What `onPlayingChange` is told: whether it plays now. */
export interface VideoPlayingChangeEvent {
  playing: boolean
  type: 'playingChange'
}

/** What `onBufferingChange` is told: whether it waits now. */
export interface VideoBufferingChangeEvent {
  buffering: boolean
  type: 'bufferingChange'
}

/** What `onMutedChange` is told: whether it is to be muted. */
export interface VideoMutedChangeEvent {
  muted: boolean
  type: 'mutedChange'
}

/** What `onProgress` is told. */
export interface VideoProgressEvent {
  /** How far it is loaded from where it is, in seconds from the start. */
  buffered: number
  /** How long it is, in seconds, and 0 for a stream that has no end. */
  duration: number
  /** Where it is, in seconds. */
  position: number
  type: 'progress'
}

/** What `onEnd` is told. */
export interface VideoEndEvent {
  type: 'end'
}

/** What `onError` is told. */
export interface VideoErrorEvent {
  code: VideoErrorCode
  /** What the system says of it, for whoever makes the app and not for its users. */
  message: string
  type: 'error'
}

/** What a `<Video>` takes: all that an `<Image>` does, but for what is only for an image. */
export interface VideoProps
  extends Omit<
    ImageProps,
    'maxPixelSize' | 'objectFit' | 'onError' | 'onLoad' | 'ref' | 'src'
  > {
  /**
   * Whether it plays without being asked. `true` plays it once it has loaded. `'visible'` plays it
   * while it is in view, and of the ones with that in a window only the one that is most in view:
   * the one that plays is the one that is loaded, and it goes on from where it was when it is back.
   *
   * It is read for each `src`. After that a change to `'visible'` has it play by turns, and one
   * from `'visible'` to `false` pauses it.
   * @default false
   */
  autoPlay?: boolean | 'visible'
  /** Laid out over the video, as in a `<View>`. */
  children?: ReactNode
  /**
   * Whether it starts out muted, when it keeps that itself. `ref.setMuted()` changes it.
   * @default false
   */
  defaultMuted?: boolean
  /**
   * Starts again at the end, and `onEnd` is not called.
   * @default false
   */
  loop?: boolean
  /** Whether it is muted. Change it in `onMutedChange`, or use `defaultMuted`. */
  muted?: boolean
  /**
   * How the video, and its `poster`, fill a box that is not their shape. `contain` shows all of it;
   * `cover` fills the box and crops what does not fit; `fill` stretches it; `none` keeps its own
   * size and crops the rest; and `scale-down` is `none` for one that fits and `contain` for one
   * that does not.
   * @default 'contain'
   */
  objectFit?: ObjectFit
  /** When it begins to wait for more of the video, or for it to load, and when it no longer does. */
  onBufferingChange?: Handler<VideoBufferingChangeEvent>
  /** When it has come to its end. */
  onEnd?: Handler<VideoEndEvent>
  /** When it cannot be played. `ref.play()` tries it again. */
  onError?: Handler<VideoErrorEvent>
  /** When it is ready to play, once for each `src`. */
  onLoad?: Handler<VideoLoadEvent>
  /** When `ref.setMuted()` is called. */
  onMutedChange?: Handler<VideoMutedChangeEvent>
  /** When it starts or stops, whoever asked for that. It does not stop to buffer. */
  onPlayingChange?: Handler<VideoPlayingChangeEvent>
  /** Where it is: about four times a second while it plays, and after each pause and seek. */
  onProgress?: Handler<VideoProgressEvent>
  /**
   * How fast it plays. The pitch of its sound stays the same.
   * @default 1
   */
  playbackRate?: number
  /**
   * An image to show until there is a frame of the video, which is what an `<Image>` takes as its
   * `src`. Without one, the first frame is shown once it is loaded.
   */
  poster?: string
  ref?: Ref<VideoHandle>
  /**
   * What to play, which is what an `<Image>` takes as its `src`: an imported file, a path into the
   * app's `assets`, an `http` or `https` URL, or an absolute path on disk.
   */
  src: string
  /**
   * Where it starts, in seconds. It is read as the video loads, so that it can change after that.
   * @default 0
   */
  startAt?: number
  /**
   * How loud it is, from 0 to 1.
   * @default 1
   */
  volume?: number
}

/**
 * What a `ref` gives. What is asked before the video is loaded is done once it is. A video does not
 * take the keyboard, so `focus()` and `blur()` do nothing: its controls, or a focusable `<View>`
 * around it, are for that.
 */
export interface VideoHandle extends FocusHandle {
  /** Pauses it. With `autoPlay="visible"`, no other starts while it is in view. */
  pause: () => void
  /** Plays it, from the start if it is at its end. With `autoPlay="visible"`, it plays over any other. */
  play: () => void
  /** Goes to a place in it, in seconds. */
  seekTo: (position: number) => void
  /** Asks for it to be muted or not: `onMutedChange` is called, and without `muted` it is done. */
  setMuted: (muted: boolean) => void
}

const Native = requireNativeComponent<
  Omit<VideoProps, 'defaultMuted' | 'ref'> & { ref: Ref<FocusHandle> }
>('video.video')

/**
 * A video, which is styled, clipped and rounded as an `<Image>` is. It has no controls of its own:
 * put them in it, or anywhere else, and use its `ref`.
 */
export function Video({
  defaultMuted = false,
  muted,
  onMutedChange,
  ref,
  ...props
}: VideoProps) {
  const video = useRef<FocusHandle>(null)
  const [own, setOwn] = useState(defaultMuted)

  useImperativeHandle(ref, () => {
    const { blur, focus, id, scrollIntoView } = video.current as FocusHandle
    const ask = (method: string, payload?: object) => {
      native('video').callAsync(method, {
        id,
        ...payload,
      })
    }

    return {
      blur,
      focus,
      id,
      pause: () => ask('pause'),
      play: () => ask('play'),
      scrollIntoView,
      seekTo: (position) =>
        ask('seekTo', {
          position,
        }),
      // By way of Rust, which sends it back as an event, as every other is sent.
      setMuted: (next) =>
        ask('setMuted', {
          muted: next,
        }),
    }
  }, [])

  return (
    <Native
      {...props}
      muted={muted ?? own}
      onMutedChange={(event, app) => {
        setOwn(event.muted)
        onMutedChange?.(event, app)
      }}
      ref={video}
    />
  )
}
