import { StyleSheet, Text, View } from '@react-gpui/core'
import type { DockLayout } from '@react-gpui/ui'
import {
  Dock,
  DockContent,
  DockDropIndicator,
  DockHandle,
  DockPanel,
  DockTab,
  DockTabClose,
  DockTabList,
  Textarea,
} from '@react-gpui/ui'
import { useContext, useState } from 'react'
import { Button, Card, Colors, spacing } from './kit'

const initial: DockLayout = {
  bottom: { panels: ['terminal'], size: 110 },
  center: {
    children: [{ panels: ['main.rs', 'view.rs'] }, { panels: ['notes.md'] }],
    orientation: 'horizontal',
  },
  left: { open: true, panels: ['files', 'search'], size: 160 },
}

const tools = [
  { id: 'files', text: 'src, tests, Cargo.toml', title: 'Files' },
  { id: 'search', text: 'Nothing found yet', title: 'Search' },
  { id: 'terminal', text: '$ cargo build', title: 'Terminal' },
]

const styles = StyleSheet.create({
  text: { flex: 1, padding: spacing.sm },
})

/** Panels to drag about, split and close, as in a code editor. */
export function Docks() {
  const colors = useContext(Colors)
  const [layout, setLayout] = useState(initial)
  const [open, setOpen] = useState(['main.rs', 'view.rs', 'notes.md'])
  const [opened, setOpened] = useState(0)

  return (
    <Card
      title="a dock: drag a tab to an edge, to another bar, or between two others"
      wide
    >
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button
          label={layout.left?.open ? 'Hide the side' : 'Show the side'}
          onPress={() =>
            setLayout(({ left, ...rest }) => ({
              ...rest,
              left: left && { ...left, open: !left.open },
            }))
          }
        />
        <Button
          label="Open a file"
          onPress={() => {
            setOpened(opened + 1)
            setOpen([...open, `new ${opened + 1}`])
          }}
        />
        <Button label="Put all back" onPress={() => setLayout(initial)} />
      </View>
      <Dock
        empty={
          <>
            <Text style={{ color: colors.muted, margin: 'auto' }}>
              No file is open
            </Text>
            <DockDropIndicator
              style={{ background: colors.brand, opacity: 0.3 }}
            />
          </>
        }
        layout={layout}
        onChange={(event) => setLayout(event.layout)}
        renderGroup={(group) => (
          <>
            <DockTabList
              style={{ background: colors.surface, overflowX: 'scroll' }}
            >
              {group.panels.map((panel) => (
                <DockTab
                  dragPreview={
                    <Text
                      style={{
                        background: colors.border,
                        color: colors.text,
                        paddingX: 12,
                        paddingY: 6,
                      }}
                    >
                      {panel.title}
                    </Text>
                  }
                  key={panel.id}
                  panel={panel.id}
                  style={{
                    background: {
                      default: '#0000',
                      ':hover': colors.border,
                      ':selected': colors.background,
                    },
                    borderBottomWidth: 1,
                    borderColor: {
                      default: colors.border,
                      ':focus-visible': colors.brand,
                      ':selected': colors.background,
                    },
                    color: { default: colors.muted, ':selected': colors.text },
                    flexShrink: 0,
                    gap: spacing.sm,
                    height: 32,
                    opacity: { default: 1, ':dragging': 0.5 },
                    paddingX: 12,
                  }}
                >
                  <Text>{panel.title}</Text>
                  <DockTabClose
                    aria-label={`Close ${panel.title}`}
                    style={{
                      background: { ':hover': colors.border },
                      borderRadius: 4,
                      height: 16,
                      width: 16,
                    }}
                  >
                    <Text>×</Text>
                  </DockTabClose>
                </DockTab>
              ))}
              <DockDropIndicator
                style={{ background: colors.brand, width: 2 }}
              />
            </DockTabList>
            <DockContent style={{ background: colors.background }}>
              <DockDropIndicator
                style={{ background: colors.brand, opacity: 0.3 }}
              />
            </DockContent>
          </>
        )}
        renderHandle={() => (
          <DockHandle
            aria-label="Resize"
            style={{
              background: {
                default: colors.border,
                ':dragging': colors.brand,
                ':focus-visible': colors.brand,
                ':hover': colors.brand,
              },
              flexBasis: 4,
            }}
          />
        )}
        style={{
          borderColor: colors.border,
          borderRadius: 8,
          borderWidth: 1,
          height: 380,
          overflow: 'hidden',
        }}
      >
        {tools.map(({ id, text, title }) => (
          <DockPanel id={id} key={id} title={title}>
            <Text style={[styles.text, { color: colors.muted }]}>{text}</Text>
          </DockPanel>
        ))}
        {open.map((file) => (
          <DockPanel
            id={file}
            key={file}
            onClose={() => setOpen(open.filter((other) => other !== file))}
            title={file}
          >
            <Textarea
              aria-label={file}
              defaultValue={`This is ${file}`}
              style={[styles.text, { color: colors.text }]}
            />
          </DockPanel>
        ))}
      </Dock>
    </Card>
  )
}
