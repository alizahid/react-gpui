import { StyleSheet, Svg, Text, View } from '@react-gpui/core'
import type { TreeHandle } from '@react-gpui/ui'
import {
  Scrollbar,
  ScrollbarThumb,
  Tree,
  TreeItem,
  TreeItemTrigger,
} from '@react-gpui/ui'
import { useContext, useRef, useState } from 'react'
import { Button, Card, Colors, spacing } from './kit'

interface Entry {
  children?: Entry[]
  disabled?: boolean
  id: string
  name: string
}

const entry = (id: string, rest?: Partial<Entry>): Entry => ({
  id,
  name: id.slice(id.lastIndexOf('/') + 1),
  ...rest,
})

const project: Entry[] = [
  entry('src', {
    children: [
      entry('src/ui', {
        children: [entry('src/ui/button.rs'), entry('src/ui/tree.rs')],
      }),
      entry('src/lib.rs'),
      entry('src/main.rs'),
    ],
  }),
  // A hundred thousand, of which only the ones near those that show are rendered.
  entry('packages', {
    children: Array.from({ length: 1000 }, (_, at) =>
      entry(`packages/package ${at}`, {
        children: Array.from({ length: 99 }, (__, file) =>
          entry(`packages/package ${at}/file ${file}`)
        ),
      })
    ),
  }),
  // Nothing is in it until it is opened.
  entry('remote', { children: [] }),
  entry('target', { children: [], disabled: true }),
  entry('Cargo.toml'),
  entry('readme.md'),
]

const styles = StyleSheet.create({
  row: {
    height: 28,
    gap: 6,
    paddingRight: spacing.sm,
    borderWidth: 1,
    borderRadius: 6,
  },
  arrow: {
    width: 16,
    height: 16,
    opacity: { default: 1, ':disabled': 0 },
  },
})

/** The files of a project. */
export function Trees() {
  const colors = useContext(Colors)
  const tree = useRef<TreeHandle>(null)
  const [items, setItems] = useState(project)
  const [chosen, setChosen] = useState(['src/lib.rs'])

  const load = (id: string) => {
    const files = [1, 2, 3].map((at) => entry(`${id}/file ${at}`))

    setTimeout(
      () =>
        setItems((last) =>
          last.map((item) =>
            item.id === id ? { ...item, children: files } : item
          )
        ),
      800
    )
  }

  return (
    <Card title="A tree of a hundred thousand files" wide>
      <View style={{ height: 260, flexDirection: 'row', gap: 4 }}>
        <Tree
          aria-label="Files"
          defaultExpanded={['src']}
          items={items}
          itemText={({ name }) => name}
          multiple
          onExpandedChange={({ opened }) => {
            if (opened.includes('remote')) {
              load('remote')
            }
          }}
          onSelect={(event) => setChosen(event.selected)}
          ref={tree}
          renderItem={({ depth, item, open, selected }) => (
            <TreeItem
              style={[
                styles.row,
                {
                  paddingLeft: 6 + depth * 18,
                  color: { default: colors.text, ':disabled': colors.muted },
                  background: selected
                    ? colors.brand
                    : { default: '#0000', ':hover': colors.border },
                  borderColor: {
                    default: '#0000',
                    ':highlighted': colors.text,
                  },
                },
              ]}
            >
              <TreeItemTrigger style={styles.arrow}>
                <Svg
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  viewBox="0 0 24 24"
                >
                  <path d={open ? 'm6 9 6 6 6-6' : 'm9 6 6 6-6 6'} />
                </Svg>
              </TreeItemTrigger>
              <Text>{item.name}</Text>
              {open && item.children?.length === 0 && (
                <Text style={{ opacity: 0.6 }}>Loading</Text>
              )}
            </TreeItem>
          )}
          scrollbar={false}
          selected={chosen}
          style={{ flex: 1 }}
        />
        <Scrollbar mode="always" style={{ width: 8 }} target={tree}>
          <ScrollbarThumb
            style={{ borderRadius: 4, background: colors.border }}
          />
        </Scrollbar>
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button
          label="Go to file 50 of package 500"
          onPress={() => {
            setChosen(['packages/package 500/file 50'])
            tree.current?.reveal('packages/package 500/file 50', 'center')
          }}
        />
        <Text style={{ color: colors.muted, alignSelf: 'center' }}>
          {chosen.length === 1 ? chosen[0] : `${chosen.length} selected`}
        </Text>
      </View>
    </Card>
  )
}
