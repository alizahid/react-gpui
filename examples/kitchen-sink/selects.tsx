import type { Color } from '@react-gpui/core'
import { Text, View } from '@react-gpui/core'
import {
  Button,
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxPopup,
  ComboboxTrigger,
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectItemIndicator,
  SelectPopup,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@react-gpui/ui'
import { useContext, useState } from 'react'
import { Card, Colors, spacing } from './kit'

const cities = {
  'Far away': ['Cairo', 'Lima', 'Osaka', 'Perth', 'Quito'],
  Near: ['Amsterdam', 'Berlin', 'Bern', 'Dublin', 'Lisbon', 'Oslo', 'Paris'],
}
const all = Object.values(cities).flat()

const box = (border: Color, brand: Color) =>
  ({
    width: 220,
    minHeight: 34,
    paddingX: spacing.sm,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: {
      default: border,
      ':open': brand,
      ':focus-within': brand,
    },
    borderRadius: 8,
  }) as const

export function Selects() {
  const colors = useContext(Colors)
  const [tags, setTags] = useState(['Oslo'])
  const popup = {
    padding: 4,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    background: colors.background,
    color: colors.text,
  } as const
  const item = {
    paddingX: spacing.sm,
    paddingY: 6,
    gap: spacing.sm,
    borderRadius: 4,
    background: {
      ':highlighted': colors.brand,
    },
    color: {
      ':highlighted': '#fff',
    },
    opacity: {
      ':disabled': 0.4,
    },
  } as const
  const mark = {
    marginLeft: 'auto',
    opacity: {
      default: 0,
      ':selected': 1,
    },
  } as const

  return (
    <Card title="one of a list, by name or by typing">
      <Select defaultValue="Berlin">
        <SelectTrigger
          aria-label="City"
          style={box(colors.border, colors.brand)}
        >
          <SelectValue
            placeholder="A city"
            style={{
              flex: 1,
              color: colors.text,
            }}
          />
          <Text
            style={{
              color: colors.muted,
            }}
          >
            ▾
          </Text>
        </SelectTrigger>
        <SelectPopup aria-label="Cities" offset={4} style={popup}>
          {Object.entries(cities).map(([where, names], index) => (
            <SelectGroup key={where}>
              {index > 0 && (
                <SelectSeparator
                  style={{
                    height: 1,
                    marginY: 4,
                    background: colors.border,
                  }}
                />
              )}
              <SelectGroupLabel
                style={{
                  paddingX: spacing.sm,
                  paddingY: 4,
                  color: colors.muted,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                  }}
                >
                  {where}
                </Text>
              </SelectGroupLabel>
              {names.map((name) => (
                <SelectItem
                  disabled={name === 'Perth'}
                  key={name}
                  style={item}
                  value={name}
                >
                  <Text>{name}</Text>
                  <SelectItemIndicator style={mark}>
                    <Text>✓</Text>
                  </SelectItemIndicator>
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectPopup>
      </Select>
      <Combobox style={box(colors.border, colors.brand)}>
        <ComboboxInput
          aria-label="City by name"
          placeholder="Type a city"
          style={{
            flex: 1,
            color: colors.text,
          }}
        />
        <ComboboxTrigger aria-label="Cities">
          <Text
            style={{
              color: colors.muted,
            }}
          >
            ▾
          </Text>
        </ComboboxTrigger>
        <ComboboxPopup aria-label="Cities" offset={4} style={popup}>
          {all.map((name) => (
            <ComboboxItem key={name} style={item} value={name}>
              <Text>{name}</Text>
            </ComboboxItem>
          ))}
          <ComboboxEmpty style={{ padding: spacing.sm }}>
            <Text>There is no such city here</Text>
          </ComboboxEmpty>
        </ComboboxPopup>
      </Combobox>
      <Combobox
        multiple
        onChange={(event) => setTags(event.value)}
        style={[
          box(colors.border, colors.brand),
          {
            flexWrap: 'wrap',
            paddingY: 4,
            gap: 4,
          },
        ]}
        value={tags}
      >
        {tags.map((tag) => (
          <View
            key={tag}
            style={{
              flexDirection: 'row',
              gap: 4,
              paddingX: 6,
              borderRadius: 4,
              background: colors.border,
              color: colors.text,
            }}
          >
            <Text>{tag}</Text>
            <Button
              aria-label={`Not ${tag}`}
              onClick={() => setTags(tags.filter((other) => other !== tag))}
            >
              <Text>×</Text>
            </Button>
          </View>
        ))}
        <ComboboxInput
          aria-label="Cities by name"
          placeholder="Add a city"
          style={{
            flex: 1,
            minWidth: 80,
            color: colors.text,
          }}
        />
        <ComboboxPopup
          aria-label="Cities"
          offset={4}
          style={[popup, { maxHeight: 180 }]}
        >
          {all.map((name) => (
            <ComboboxItem key={name} style={item} value={name}>
              <Text>{name}</Text>
              <ComboboxItemIndicator style={mark}>
                <Text>✓</Text>
              </ComboboxItemIndicator>
            </ComboboxItem>
          ))}
        </ComboboxPopup>
      </Combobox>
    </Card>
  )
}
