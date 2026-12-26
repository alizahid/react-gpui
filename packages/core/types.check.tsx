// The types' self-check, part of `tsc`: what the windows an app has said it has allow, and what
// they refuse.

import type { OpenedWindow, WindowHandle, WindowId, WindowProps } from './src'
import { openWindow, useWindow, View, Window } from './src'

declare module './src/windows' {
  interface Windows {
    main: () => void
    rename: (params: { name: string }) => string
    settings: () => void
    tabs: (params?: { tab: string }) => void
  }
}

const ref = () => undefined

export function Shell({ children, ...props }: WindowProps) {
  return (
    <Window {...props}>
      <View>{children}</View>
    </Window>
  )
}

export const right = [
  <Window id="main" initial key="main" title="Main" />,
  <Window id="tabs" initial key="tabs" />,
  <Window id="rename" key="rename" title={({ name }) => name.trim()} />,
  <Window key="plain" ref={ref} title="Plain" />,
]

export const wrong = [
  // @ts-expect-error there is no such window
  <Window id="nope" key="id" />,
  // @ts-expect-error only a window with an `id` waits to be opened
  <Window initial key="initial" />,
  // @ts-expect-error nothing gives it the name it is opened with
  <Window id="rename" initial key="params" />,
  // @ts-expect-error there can be several, or none
  <Window id="main" key="ref" ref={ref} />,
  // @ts-expect-error it is opened with nothing
  <Window key="title" title={() => 'Plain'} />,
  // @ts-expect-error it is opened with a `name`
  <Window id="rename" key="name" title={({ nam }) => nam} />,
]

export async function opens(id: WindowId, yes: boolean) {
  openWindow('main')
  openWindow(yes ? 'main' : 'settings')
  openWindow('tabs')
  openWindow('tabs', { tab: 'general' })

  // @ts-expect-error there is no such window
  openWindow('nope')
  // @ts-expect-error it takes a name
  openWindow('rename')
  // @ts-expect-error it takes a name
  openWindow('rename', { nam: 'Ada' })
  // @ts-expect-error it takes nothing
  openWindow('main', { name: 'Ada' })
  // @ts-expect-error one of the two takes a name
  openWindow(yes ? 'main' : 'rename')
  // @ts-expect-error one of them takes a name
  openWindow(id)

  const name: string | undefined = await openWindow('rename', { name: 'Ada' })
  // @ts-expect-error it answers with a string
  const count: number | undefined = await openWindow('rename', { name: 'Ada' })

  return [name, count]
}

export const useRename = (): OpenedWindow<'rename'> => useWindow('rename')

export function Rename() {
  const { close, minimize, params } = useWindow('rename')
  const main = useWindow('main')
  const any: WindowHandle = useWindow('rename')

  minimize()
  any.close()
  close()
  close(params.name.toUpperCase())
  // @ts-expect-error it answers with a string
  close(1)
  // @ts-expect-error it answers with nothing
  main.close('main')
  // @ts-expect-error it is opened with a `name`
  close(params.nam)

  return (
    <View onClick={main.close}>
      {/* @ts-expect-error the event is no answer */}
      <View onClick={close} />
    </View>
  )
}
