import type { Style, UniformListHandle, ViewHandle } from '@react-gpui/core'
import { Text, UniformList, View } from '@react-gpui/core'
import type { VirtualListHandle } from '@react-gpui/ui'
import { VirtualList } from '@react-gpui/ui'
import { useContext, useRef } from 'react'
import { Bar, Button, Card, Colors } from './kit'

const words = 'A scrollbar goes beside what it scrolls, or over it. '.repeat(20)

/** Items of different widths, known before they are drawn. */
const widthOf = (index: number) => 72 + (index % 4) * 20

export function Scrollbars() {
  const colors = useContext(Colors)
  const text = useRef<ViewHandle>(null)
  const rows = useRef<UniformListHandle>(null)
  const strip = useRef<VirtualListHandle>(null)
  const box: Style = {
    height: 160,
    borderWidth: 1,
    borderColor: colors.border,
  }

  return (
    <Card title="scrollbars" wide>
      <View style={{ flexDirection: 'row', gap: 16 }}>
        {/* Beside a view, and always there. */}
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', gap: 4 }}>
          <View
            ref={text}
            style={{
              ...box,
              flex: 1,
              minWidth: 0,
              overflowY: 'scroll',
              padding: 12,
            }}
          >
            <Text>{words}</Text>
          </View>
          <Bar
            mode="always"
            style={{
              width: 12,
              padding: 2,
              borderRadius: 6,
              background: colors.border,
            }}
            target={text}
          />
        </View>
        {/* Over a list, while it scrolls. */}
        <View style={{ flex: 1, minWidth: 0 }}>
          <UniformList
            count={10_000}
            ref={rows}
            renderItem={(index) => (
              <Text style={{ paddingX: 12, paddingY: 4 }}>Row {index}</Text>
            )}
            style={box}
          />
          <Bar target={rows} />
        </View>
      </View>
      {/* A row of five thousand, of which the ones near those that show are rendered. */}
      <VirtualList
        count={5000}
        itemSize={widthOf}
        orientation="horizontal"
        ref={strip}
        renderItem={(index) => (
          <View
            style={{
              flex: 1,
              marginRight: 8,
              padding: 8,
              borderRadius: 8,
              background: colors.border,
            }}
          >
            <Text>{index}</Text>
          </View>
        )}
        // A wheel that turns up and down is for the page.
        style={{ height: 48, restrictScrollToAxis: true }}
      />
      {/* Along the bottom, and only while the pointer is on it. */}
      <Bar
        mode="hover"
        orientation="horizontal"
        style={{ height: 8 }}
        target={strip}
      />
      <Button
        label="Item 2500"
        onPress={() => strip.current?.scrollToItem(2500, 'center')}
      />
    </Card>
  )
}
