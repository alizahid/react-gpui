import type { Style, UniformListHandle, ViewHandle } from '@react-gpui/core'
import { Text, UniformList, View } from '@react-gpui/core'
import type { VirtualListHandle } from '@react-gpui/ui'
import { Scrollbar, ScrollbarThumb, VirtualList } from '@react-gpui/ui'
import { useContext, useRef } from 'react'
import { Button, Card, Colors } from './kit'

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
  const thumb: Style = {
    borderRadius: 4,
    background: {
      default: colors.muted,
      ':dragging': colors.brand,
      ':hover': { default: colors.text, ':dragging': colors.brand },
    },
  }

  return (
    <Card title="scrollbars" wide>
      <View style={{ flexDirection: 'row', gap: 16 }}>
        {/* Beside a view, and always there. `scrollbar={false}` leaves out the view's own. */}
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', gap: 4 }}>
          <View
            ref={text}
            scrollbar={false}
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
          <Scrollbar
            mode="always"
            style={{
              width: 12,
              padding: 2,
              borderRadius: 6,
              background: colors.border,
            }}
            target={text}
          >
            <ScrollbarThumb style={thumb} />
          </Scrollbar>
        </View>
        {/* Over a list, while it scrolls. */}
        <View style={{ flex: 1, minWidth: 0 }}>
          <UniformList
            count={10_000}
            ref={rows}
            renderItem={(index) => (
              <Text style={{ paddingX: 12, paddingY: 4 }}>Row {index}</Text>
            )}
            scrollbar={false}
            style={box}
          />
          <Scrollbar
            style={{
              position: 'absolute',
              top: 2,
              right: 2,
              bottom: 2,
              width: 8,
            }}
            target={rows}
          >
            <ScrollbarThumb style={thumb} />
          </Scrollbar>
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
        scrollbar={false}
        style={{ height: 48 }}
      />
      {/* Along the bottom, and only while the pointer is on it. */}
      <Scrollbar
        mode="hover"
        orientation="horizontal"
        style={{ height: 8 }}
        target={strip}
      >
        <ScrollbarThumb style={thumb} />
      </Scrollbar>
      <Button
        label="Item 2500"
        onPress={() => strip.current?.scrollToItem(2500, 'center')}
      />
    </Card>
  )
}
