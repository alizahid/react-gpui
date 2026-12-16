import type { Application, FocusHandle, WindowHandle } from '@react-gpui/core'
import {
  App,
  app,
  List,
  Menu,
  render,
  Text,
  TextBox,
  useTheme,
  View,
  Window,
} from '@react-gpui/core'
import { useStorage } from '@react-gpui/storage'
import { onSaved, readText, writeText } from 'notes-module'
import { useEffect, useRef, useState } from 'react'
import { Checks } from './checks'
import { Preview } from './markdown'
import type { Note } from './notes'
import { blank, dirty, find, SEED, titleOf } from './notes'
import { Button, styles } from './ui'

const SPACE = /\s+/u

type ThemeChoice = 'system' | 'light' | 'dark'

const THEMES: ThemeChoice[] = ['system', 'light', 'dark']
const SIZES = [12, 14, 16, 20]

function Editor({
  note,
  size,
  onChange,
  onRef,
}: {
  note: Note
  size: number
  onChange: (body: string) => void
  onRef?: (handle: FocusHandle | null) => void
}) {
  return (
    <TextBox
      // A field of its own for each note: one field kept across notes would undo into the
      // text of the note before.
      key={note.id}
      multiline
      onChange={(event) => onChange(event.value)}
      placeholder="Write in markdown"
      ref={onRef}
      style={[styles.editor, { fontSize: size }]}
      value={note.body}
    />
  )
}

function Notes() {
  const [notes, setNotes] = useStorage<Note[]>('notes', SEED)
  const [theme, chooseTheme] = useStorage<ThemeChoice>('theme', 'system')
  const [size, setSize] = useStorage('size', 14)
  const [preview, setPreview] = useStorage('preview', false)
  const [chosen, setChosen] = useState('welcome')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  // A window the user closes stays rendered, as there is no `onClose`, and opening it again
  // does nothing. So each time it is asked for it gets a new `key`, which opens a new one.
  const [detached, setDetached] = useState<Record<string, number>>({})
  const [settings, setSettings] = useState(0)
  const [main, setMain] = useState(0)
  const [checks, setChecks] = useState(1)
  const windows = useRef(new Map<string, WindowHandle>())
  const editor = useRef<FocusHandle>(null)
  const search = useRef<FocusHandle>(null)

  const shown = find(notes, query)
  const selected = notes.find((note) => note.id === chosen) ?? notes[0]
  const { setTheme, theme: resolved } = useTheme()

  useEffect(() => setTheme(theme), [theme, setTheme])
  useEffect(() => onSaved((path) => setStatus(`Saved ${path}`)), [])

  const patch = (id: string, changes: Partial<Note>) =>
    setNotes((all) =>
      all.map((note) => (note.id === id ? { ...note, ...changes } : note))
    )

  const add = (note: Note) => {
    setNotes((all) => [note, ...all])
    setChosen(note.id)
    setQuery('')
  }

  /** The note of the window a menu item or button is in: its own window's, or the chosen one. */
  const noteIn = (window: WindowHandle) => {
    const [id] =
      [...windows.current].find(([, handle]) => handle === window) ?? []

    return notes.find((note) => note.id === id) ?? selected
  }

  /** Whether it was written. Not if the save dialog was cancelled or the write failed. */
  const save = async (note: Note | undefined, as = false) => {
    if (!note) {
      return false
    }

    const path =
      !as && note.path
        ? note.path
        : await app.dialog.save({ name: `${titleOf(note.body)}.md` })

    if (!path) {
      return false
    }

    try {
      await writeText(path, note.body)
    } catch (error) {
      setStatus(String(error))

      return false
    }

    patch(note.id, { path, saved: note.body })

    return true
  }

  const open = async (paths: string[]) => {
    for (const path of paths) {
      const there = notes.find((note) => note.path === path)

      if (there) {
        setChosen(there.id)
        continue
      }

      try {
        // biome-ignore lint/performance/noAwaitInLoops: they are added in the order chosen
        add({ ...blank(await readText(path)), path })
      } catch (error) {
        setStatus(String(error))
      }
    }
  }

  /** Asks about unsaved changes, on the window that wants to lose them. Whether to go on. */
  const settle = async (note: Note, on: Application) => {
    if (!dirty(note)) {
      return true
    }

    const answer = await on.window.alert({
      buttons: ['Save', 'Discard', 'Cancel'],
      detail: 'Your changes will be lost if you don’t save them.',
      level: 'warning',
      message: `Save changes to “${titleOf(note.body)}”?`,
    })

    if (answer === 1) {
      patch(note.id, { body: note.saved })
    }

    return answer === 0 ? save(note) : answer === 1
  }

  const remove = async (note: Note | undefined, on: Application) => {
    if (note && (await settle(note, on))) {
      setNotes((all) => all.filter((other) => other.id !== note.id))
      setDetached(({ [note.id]: _gone, ...rest }) => rest)
    }
  }

  const detach = (id: string) =>
    setDetached((all) => ({ ...all, [id]: (all[id] ?? 0) + 1 }))

  // ponytail: only the app's own ways of closing ask. Command-W, the red button and Command-Q
  // cannot be intercepted; the draft is in storage all the same.
  const close = async (note: Note, on: Application) => {
    if (await settle(note, on)) {
      on.window.close()
      setDetached(({ [note.id]: _gone, ...rest }) => rest)
    }
  }

  const create = () => {
    add(blank())
    // Once the new field is there: its ref is not this one yet.
    setTimeout(() => editor.current?.focus(), 50)
  }

  const count = selected?.body.split(SPACE).filter(Boolean).length ?? 0

  return (
    <App>
      <Menu.Root>
        <Menu.Main label="File">
          <Menu.Item label="New Note" meta onClick={create} shortcut="n" />
          <Menu.Item
            label="Open…"
            meta
            onClick={async () =>
              open(await app.dialog.open({ multiple: true }))
            }
            shortcut="o"
          />
          <Menu.Separator />
          <Menu.Item
            label="Save"
            meta
            onClick={(_event, on) => save(noteIn(on.window))}
            shortcut="s"
          />
          <Menu.Item
            label="Save As…"
            meta
            onClick={(_event, on) => save(noteIn(on.window), true)}
            shift
            shortcut="s"
          />
          <Menu.Separator />
          <Menu.Item
            label="Open in New Window"
            meta
            onClick={() => selected && detach(selected.id)}
            shift
            shortcut="o"
          />
          <Menu.Item
            label="Delete Note"
            meta
            onClick={(_event, on) => remove(noteIn(on.window), on)}
            // With Shift: Command-Backspace is the text field's.
            shift
            shortcut="backspace"
          />
          <Menu.Separator />
          <Menu.Item
            label="Settings…"
            meta
            onClick={() => setSettings((n) => n + 1)}
            shortcut=","
          />
        </Menu.Main>
        <Menu.Main label="View">
          <Menu.Item
            checked={preview}
            label="Preview"
            meta
            onClick={() => setPreview(!preview)}
            shortcut="p"
          />
          <Menu.Item
            label="Search Notes"
            meta
            onClick={() => search.current?.focus()}
            shortcut="f"
          />
          <Menu.Sub label="Theme">
            {THEMES.map((name) => (
              <Menu.Item
                checked={theme === name}
                key={name}
                label={name}
                onClick={() => chooseTheme(name)}
              />
            ))}
          </Menu.Sub>
          <Menu.Separator />
          <Menu.Item
            label="Notes Window"
            onClick={() => setMain((n) => n + 1)}
          />
          <Menu.Item label="Checks" onClick={() => setChecks((n) => n + 1)} />
        </Menu.Main>
      </Menu.Root>

      <Window
        height={680}
        key={main}
        minHeight={400}
        minWidth={640}
        title={
          selected
            ? `${titleOf(selected.body)}${dirty(selected) ? ' — Edited' : ''}`
            : 'Notes'
        }
        width={1000}
      >
        <View
          onDropFiles={(event) => open(event.paths)}
          style={[styles.app, styles.columns]}
        >
          <View style={styles.sidebar}>
            <View
              onKeyDown={(event) => event.key === 'escape' && setQuery('')}
              style={styles.input}
            >
              <TextBox
                onChange={(event) => setQuery(event.value)}
                onSubmit={() => shown[0] && setChosen(shown[0].id)}
                placeholder="Search"
                ref={search}
                value={query}
              />
            </View>
            <List
              data={shown}
              empty={<Text style={styles.editor}>No notes</Text>}
              renderItem={({ item }) => (
                <View
                  onClick={() => setChosen(item.id)}
                  style={styles.item(item.id === selected?.id)}
                >
                  <Text style={styles.line}>
                    {dirty(item) ? '• ' : ''}
                    {titleOf(item.body)}
                  </Text>
                  <Text style={[styles.line, styles.muted]}>
                    {item.path ?? item.body.split('\n')[2] ?? ''}
                  </Text>
                </View>
              )}
              style={styles.pane}
            />
          </View>
          <View style={styles.pane}>
            <View style={styles.toolbar}>
              <Button label="New" onPress={create} />
              <Button
                label="Open…"
                onPress={async () =>
                  open(await app.dialog.open({ multiple: true }))
                }
              />
              <Button label="Save" onPress={() => save(selected)} />
              <Button label="Save As…" onPress={() => save(selected, true)} />
              <Button
                label="Own window"
                onPress={() => selected && detach(selected.id)}
              />
              <Button
                chosen={preview}
                label="Preview"
                onPress={() => setPreview(!preview)}
              />
              <Button
                label="Delete"
                onPress={(_event, on) => remove(selected, on)}
              />
              <Button
                label="Settings"
                onPress={() => setSettings((n) => n + 1)}
              />
            </View>
            <View style={styles.columns}>
              <View style={styles.pane}>
                {selected ? (
                  <Editor
                    note={selected}
                    onChange={(body) => patch(selected.id, { body })}
                    onRef={(handle) => {
                      editor.current = handle
                    }}
                    size={size}
                  />
                ) : null}
              </View>
              {preview && selected ? <Preview source={selected.body} /> : null}
            </View>
            <View style={styles.status}>
              <Text style={styles.line}>
                {count} words, {selected?.body.length ?? 0} characters,{' '}
                {resolved}. {status}
              </Text>
            </View>
          </View>
        </View>
      </Window>

      {Object.entries(detached).map(([id, generation]) => {
        const note = notes.find((other) => other.id === id)

        return note ? (
          <Window
            height={480}
            key={`${id}:${generation}`}
            ref={(handle) => {
              if (handle) {
                windows.current.set(id, handle)
              }
            }}
            title={`${titleOf(note.body)}${dirty(note) ? ' — Edited' : ''}`}
            width={520}
          >
            <View style={styles.app}>
              <View style={styles.toolbar}>
                <Button label="Save" onPress={() => save(note)} />
                <Button
                  label="Close"
                  onPress={(_event, on) => close(note, on)}
                />
              </View>
              <Editor
                note={note}
                onChange={(body) => patch(id, { body })}
                size={size}
              />
            </View>
          </Window>
        ) : null
      })}

      {settings ? (
        <Window
          height={240}
          key={`settings:${settings}`}
          minimizable={false}
          resizable={false}
          title="Settings"
          width={400}
        >
          <View style={[styles.app, styles.editor, { gap: 16 }]}>
            <View style={styles.row}>
              <Text>Theme</Text>
              {THEMES.map((name) => (
                <Button
                  chosen={theme === name}
                  key={name}
                  label={name}
                  onPress={() => chooseTheme(name)}
                />
              ))}
            </View>
            <View style={styles.row}>
              <Text>Font size</Text>
              {SIZES.map((value) => (
                <Button
                  chosen={size === value}
                  key={value}
                  label={String(value)}
                  onPress={() => setSize(value)}
                />
              ))}
            </View>
          </View>
        </Window>
      ) : null}

      {checks ? <Checks key={checks} onClose={() => setChecks(0)} /> : null}
    </App>
  )
}

render(<Notes />)
