// A launcher in the manner of Raycast. The home window is there because there is no global
// hotkey or menu bar icon to open the palette from.

import type { WindowHandle } from '@react-gpui/core'
import {
  App,
  app,
  Clipboard,
  MenuBar,
  render,
  Text,
  View,
  Window,
} from '@react-gpui/core'
import { useStorage } from '@react-gpui/storage'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Checks } from './checks'
import type { Command } from './commands'
import { search } from './commands'
import { Palette } from './palette'
import { note } from './probe'
import { Button, colors, page } from './ui'

// `PUBLIC_SHOW=palette bun run dev` starts with that open and no checks, to look at.
const SHOW = process.env.PUBLIC_SHOW

export interface State {
  actions: boolean
  confirm: boolean
  hud: string
  open: boolean
  preferences: boolean
  query: string
  selected: number
}

const closed: State = {
  actions: false,
  confirm: false,
  hud: '',
  open: false,
  preferences: false,
  query: '',
  selected: 0,
}

function Preferences({ onForget }: { onForget: () => void }) {
  return (
    <View
      onLayout={() => note('preferences.open')}
      style={{ ...page, padding: 20, gap: 12, alignItems: 'start' }}
    >
      <Text>A floating window: it stays above the others.</Text>
      <Button label="Forget recent commands" onPress={onForget} />
    </View>
  )
}

function Launcher() {
  const [state, setState] = useState<State>({
    ...closed,
    open: SHOW === 'palette' || SHOW === 'actions',
    actions: SHOW === 'actions',
    query: SHOW === 'actions' ? 'ghub' : '',
    preferences: SHOW === 'preferences',
    confirm: SHOW === 'confirm',
    hud: SHOW === 'hud' ? 'Copied to clipboard' : '',
  })
  const patch = useCallback(
    (next: Partial<State>) => setState((last) => ({ ...last, ...next })),
    []
  )
  const [recent, setRecent] = useStorage<string[]>('recent', [])
  const matches = useMemo(
    () => search(state.query, recent),
    [state.query, recent]
  )
  const home = useRef<WindowHandle>(null)

  const open = () => patch({ open: true, query: '', selected: 0 })
  const close = () => patch({ open: false })
  const move = (by: number) =>
    setState((last) => ({
      ...last,
      selected:
        (last.selected + by + matches.length) % Math.max(matches.length, 1),
    }))
  const run = (command: Command) => {
    setRecent((last) =>
      [command.id, ...last.filter((id) => id !== command.id)].slice(0, 5)
    )
    patch({ open: false, hud: command.title })
    command.run({
      app,
      openPreferences: () => patch({ preferences: true }),
      confirmQuit: () => patch({ confirm: true }),
    })
  }

  useEffect(() => {
    if (!state.hud || SHOW === 'hud') {
      return
    }
    const timer = setTimeout(() => patch({ hud: '' }), 1200)
    return () => clearTimeout(timer)
  }, [state.hud, patch])

  return (
    <App>
      {/* A menu's shortcut is taken before the field with the keyboard gets the key. */}
      <MenuBar
        items={[
          {
            label: 'Palette',
            items: [
              {
                label: 'Open Palette',
                meta: true,
                onClick: open,
                shortcut: 'k',
              },
              ...(state.open
                ? ([
                    'separator',
                    {
                      label: 'Next Command',
                      onClick: () => move(1),
                      shortcut: 'down',
                    },
                    {
                      label: 'Previous Command',
                      onClick: () => move(-1),
                      shortcut: 'up',
                    },
                    {
                      label: 'Copy Name',
                      meta: true,
                      onClick: () => {
                        const title = matches[state.selected]?.command.title
                        if (title) {
                          Clipboard.writeText(title)
                          patch({ open: false, hud: `Copied “${title}”` })
                        }
                      },
                      shortcut: 'enter',
                    },
                    {
                      label: 'Actions',
                      meta: true,
                      onClick: () => patch({ actions: !state.actions }),
                      shortcut: 'j',
                    },
                  ] as const)
                : []),
            ],
          },
        ]}
      />

      <Window height={520} ref={home} title="Palette" width={720}>
        <View style={{ ...page, padding: 16, gap: 12, fontSize: 13 }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button label="Open Palette (⌘K)" onPress={open} />
            <Button
              label="Preferences"
              onPress={() => patch({ preferences: true })}
            />
            <Button label="Quit…" onPress={() => patch({ confirm: true })} />
          </View>
          {SHOW ? (
            <Text>Showing: {SHOW}</Text>
          ) : (
            <Checks home={home} patch={patch} />
          )}
        </View>
      </Window>

      {state.open ? (
        <Window
          background="blurred"
          backgroundColor={colors.glass}
          height={420}
          kind="popUp"
          minimizable={false}
          movable={false}
          resizable={false}
          titlebarTransparent
          // There is no way to have no buttons, so they are put out of sight.
          trafficLights={{ x: -100, y: -100 }}
          width={640}
        >
          <Palette
            actions={state.actions}
            matches={matches}
            onActions={() => patch({ actions: !state.actions })}
            onClose={close}
            onQuery={(query) => patch({ query, selected: 0 })}
            onRun={run}
            onSelect={(selected) => patch({ selected })}
            query={state.query}
            selected={state.selected}
          />
        </Window>
      ) : null}

      {state.preferences ? (
        <Window
          height={160}
          kind="floating"
          onClose={() => patch({ preferences: false })}
          title="Preferences"
          width={380}
        >
          <Preferences onForget={() => setRecent([])} />
        </Window>
      ) : null}

      {state.confirm ? (
        <Window
          height={130}
          kind="dialog"
          onClose={() => patch({ confirm: false })}
          title="Quit Palette?"
          width={320}
        >
          <View
            focusable
            onKeyDown={({ key }) =>
              key === 'escape' && patch({ confirm: false })
            }
            onLayout={() => note('confirm.open')}
            style={{ ...page, padding: 20, gap: 16 }}
          >
            <Text>Quit Palette?</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button
                label="Cancel"
                onPress={() => patch({ confirm: false })}
              />
              <Button label="Quit" onPress={() => app.quit()} />
            </View>
          </View>
        </Window>
      ) : null}

      {state.hud ? (
        <Window
          background="transparent"
          focus={false}
          height={90}
          kind="popUp"
          movable={false}
          resizable={false}
          titlebarTransparent
          trafficLights={{ x: -100, y: -100 }}
          width={420}
        >
          <View
            onLayout={() => note('hud.open')}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
          >
            <View
              style={{
                paddingX: 16,
                paddingY: 10,
                borderRadius: 20,
                background: colors.background,
              }}
            >
              <Text style={{ color: colors.text }}>{state.hud}</Text>
            </View>
          </View>
        </Window>
      ) : null}
    </App>
  )
}

render(<Launcher />)
