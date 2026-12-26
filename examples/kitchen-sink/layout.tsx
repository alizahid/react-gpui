import { StyleSheet, Text, View } from '@react-gpui/core'
import type { GridArea } from '@react-gpui/ui'
import { GridLayout, NavStack, Presence, Resizable } from '@react-gpui/ui'
import { useContext, useState } from 'react'
import { Button, Card, Colors, spacing } from './kit'

const styles = StyleSheet.create({
  frame: {
    height: 220,
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
  },
  panel: {
    padding: spacing.md,
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
})

function Panels() {
  const colors = useContext(Colors)
  const [files, setFiles] = useState(true)
  const [size, setSize] = useState(200)
  const handle = {
    default: colors.border,
    ':hover': colors.muted,
    ':dragging': colors.brand,
    ':focus-visible': colors.brand,
  }

  return (
    <Card title="panels" wide>
      <View style={styles.row}>
        <Button
          label={files ? 'Hide the files' : 'Show the files'}
          onPress={() => setFiles(!files)}
        />
      </View>
      <Resizable.Root style={[styles.frame, { borderColor: colors.border }]}>
        <Resizable.Panel
          defaultSize={200}
          fixed
          maxSize="50%"
          minSize={120}
          onResize={(event) => setSize(event.size)}
          open={files}
          style={styles.panel}
        >
          <Text style={{ color: colors.muted }}>{`Files, ${size} pixels`}</Text>
        </Resizable.Panel>
        <Resizable.Handle
          aria-label="Width of the files"
          style={{ width: 5, background: handle }}
        />
        <Resizable.Panel>
          <Resizable.Root orientation="vertical">
            <Resizable.Panel minSize={60} style={styles.panel}>
              <Text style={{ color: colors.text }}>Text</Text>
            </Resizable.Panel>
            <Resizable.Handle
              aria-label="Height of the terminal"
              style={{ height: 5, background: handle }}
            />
            <Resizable.Panel
              defaultSize="35%"
              minSize={40}
              style={styles.panel}
            >
              <Text style={{ color: colors.muted }}>Terminal</Text>
            </Resizable.Panel>
          </Resizable.Root>
        </Resizable.Panel>
      </Resizable.Root>
    </Card>
  )
}

const boxes: GridArea[] = [
  { id: 'Orders', col: 0, row: 0, colSpan: 2, rowSpan: 3 },
  { id: 'Visitors', col: 2, row: 0, colSpan: 2, rowSpan: 2 },
  { id: 'Income', col: 4, row: 0, colSpan: 2, rowSpan: 4, minRowSpan: 2 },
  { id: 'Notes', col: 0, row: 3, colSpan: 4, rowSpan: 2 },
]

function Dashboard() {
  const colors = useContext(Colors)
  const [areas, setAreas] = useState(boxes)
  const [locked, setLocked] = useState(false)

  return (
    <Card title="a dashboard" wide>
      <View style={styles.row}>
        <Button
          label={locked ? 'Edit' : 'Done'}
          onPress={() => setLocked(!locked)}
        />
        <Button label="Reset" onPress={() => setAreas(boxes)} />
      </View>
      <GridLayout.Root
        areas={areas}
        cols={6}
        duration={150}
        locked={locked}
        onChange={(event) => setAreas(event.areas)}
        style={{ gap: spacing.sm }}
      >
        <GridLayout.Placeholder
          style={{ borderRadius: 8, background: colors.border }}
        />
        {areas.map(({ id }) => (
          <GridLayout.Item
            aria-label={id}
            id={id}
            key={id}
            style={{
              borderWidth: 1,
              borderRadius: 8,
              borderColor: {
                default: colors.border,
                ':dragging': colors.brand,
                ':focus-visible': colors.brand,
              },
              background: colors.background,
              opacity: { default: 1, ':dragging': 0.9 },
            }}
          >
            <GridLayout.DragHandle
              style={{
                padding: spacing.sm,
                cursor: locked ? 'arrow' : 'open-hand',
              }}
            >
              <Text style={{ color: colors.text }}>{id}</Text>
            </GridLayout.DragHandle>
            {locked ? null : (
              <GridLayout.ResizeHandle
                style={{ width: 16, height: 16, padding: 4 }}
              >
                <View
                  style={{
                    flex: 1,
                    borderRadius: 2,
                    background: colors.muted,
                  }}
                />
              </GridLayout.ResizeHandle>
            )}
          </GridLayout.Item>
        ))}
      </GridLayout.Root>
    </Card>
  )
}

function Note() {
  const colors = useContext(Colors)
  const [shown, setShown] = useState(true)

  return (
    <Card title="comes and goes">
      <View style={styles.row}>
        <Button
          label={shown ? 'Send it away' : 'Have it back'}
          onPress={() => setShown(!shown)}
        />
      </View>
      <Presence
        duration={400}
        present={shown}
        spring={{
          damping: 25,
          stiffness: 200,
          from: { left: -24, opacity: 0 },
          to: { left: 0, opacity: 1 },
        }}
        style={{
          padding: spacing.md,
          borderRadius: 8,
          background: {
            default: colors.background,
            ':exiting': colors.border,
          },
        }}
      >
        <Text style={{ color: colors.text }}>A note</Text>
      </Presence>
    </Card>
  )
}

function Folders() {
  const colors = useContext(Colors)
  const [path, setPath] = useState(['Home'])

  return (
    <Card title="a stack of pages">
      <NavStack.Root
        duration={400}
        style={[styles.frame, { height: 160, borderColor: colors.border }]}
      >
        {path.map((name, at) => (
          <NavStack.Page
            aria-label={name}
            // biome-ignore lint/suspicious/noArrayIndexKey: a page is known by how deep it is
            key={at}
            spring={{
              damping: 30,
              stiffness: 250,
              from: { left: '100%' },
              to: { left: '0%' },
              under: { left: '-30%' },
            }}
            style={{
              gap: spacing.md,
              padding: spacing.md,
              background: colors.background,
            }}
          >
            <Text style={{ color: colors.text }}>{name}</Text>
            <View style={styles.row}>
              <Button
                label="Open"
                onPress={() => setPath([...path, `Folder ${at + 1}`])}
              />
              {at > 0 && (
                <Button
                  label="Back"
                  onPress={() => setPath(path.slice(0, -1))}
                />
              )}
            </View>
          </NavStack.Page>
        ))}
      </NavStack.Root>
    </Card>
  )
}

export function LayoutCards() {
  return (
    <>
      <Panels />
      <Dashboard />
      <Note />
      <Folders />
    </>
  )
}
