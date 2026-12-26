import type { ImageProps, ViewProps } from '@react-gpui/core'
import { Image, View } from '@react-gpui/core'
import { createContext, useContext, useLayoutEffect, useState } from 'react'

const Shown = createContext<[shown: boolean, show: (shown: boolean) => void]>([
  false,
  () => undefined,
])

/** A picture of someone, or what stands in for it: an `Avatar.Image` and an `Avatar.Fallback`. */
export function AvatarRoot({ children, style, ...props }: ViewProps) {
  return (
    <View
      {...props}
      style={[
        { alignItems: 'center', flexShrink: 0, justifyContent: 'center' },
        style,
      ]}
    >
      <Shown value={useState(false)}>{children}</Shown>
    </View>
  )
}

/**
 * The picture, which fills the avatar. Give it the avatar's `borderRadius`: GPUI does not cut off
 * what is past a round corner.
 */
export function AvatarImage({ onError, onLoad, style, ...props }: ImageProps) {
  const [, show] = useContext(Shown)
  const { src } = props
  // Which was loaded last. The host says so once for each, and not again for one that was hidden.
  const [last, setLast] = useState<string>()
  const loaded = last === src

  // One that is taken out is not there.
  useLayoutEffect(() => {
    show(loaded)

    return () => show(false)
  }, [loaded, show])

  return (
    <Image
      objectFit="cover"
      {...props}
      onError={(event, app) => {
        setLast(undefined)
        onError?.(event, app)
      }}
      onLoad={(event, app) => {
        setLast(src)
        onLoad?.(event, app)
      }}
      style={[
        {
          height: '100%',
          left: 0,
          position: 'absolute',
          top: 0,
          width: '100%',
        },
        style,
      ]}
    />
  )
}

/** What there is until the picture is loaded, and when there is none or it cannot be. */
export function AvatarFallback(props: ViewProps) {
  const [shown] = useContext(Shown)

  return shown ? null : <View {...props} />
}
