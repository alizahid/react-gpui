import { Text, View } from '@react-gpui/core'
import {
  NumberInput,
  NumberInputDecrement,
  NumberInputField,
  NumberInputIncrement,
  OtpCell,
  OtpInput,
  TimeField,
  TimeFieldSegment,
} from '@react-gpui/ui'
import type { ReactNode } from 'react'
import { useContext, useState } from 'react'
import { Card, Colors, spacing } from './kit'

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  const colors = useContext(Colors)

  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: spacing.md,
      }}
    >
      <Text
        style={{
          width: 80,
          color: colors.muted,
        }}
      >
        {label}
      </Text>
      {children}
    </View>
  )
}

export function Typed() {
  const colors = useContext(Colors)
  const [copies, setCopies] = useState<number | null>(1)
  const [code, setCode] = useState('')
  const [sent, setSent] = useState('')
  const [time, setTime] = useState<string | null>('09:30')
  const button = {
    width: 32,
    height: 32,
    color: colors.text,
    background: {
      ':hover': colors.border,
    },
    opacity: {
      ':disabled': 0.3,
    },
  } as const
  const segment = {
    paddingX: 3,
    color: {
      ':selected': '#fff',
    },
    background: {
      ':selected': colors.brand,
    },
    borderRadius: 4,
  } as const

  return (
    <Card title="a number, a code and a time" wide>
      <Labelled label="Copies">
        <NumberInput
          max={20}
          min={1}
          onChange={(event) => setCopies(event.value)}
          style={{
            flexDirection: 'row',
            borderWidth: 1,
            borderColor: {
              default: colors.border,
              ':focus-within': colors.brand,
            },
            borderRadius: 8,
          }}
          value={copies}
        >
          <NumberInputDecrement aria-label="Fewer" style={button}>
            <Text>−</Text>
          </NumberInputDecrement>
          <NumberInputField
            aria-label="Copies"
            style={{
              width: 48,
              color: colors.text,
              textAlign: 'center',
            }}
          />
          <NumberInputIncrement aria-label="More" style={button}>
            <Text>+</Text>
          </NumberInputIncrement>
        </NumberInput>
      </Labelled>
      <Labelled label="Code">
        <OtpInput
          aria-label="Code"
          length={6}
          onChange={(event) => setCode(event.value)}
          onComplete={(event) => {
            setSent(event.value)
            setCode('')
          }}
          style={{
            gap: spacing.sm,
          }}
          value={code}
        >
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <OtpCell
              index={index}
              key={index}
              style={{
                width: 32,
                height: 40,
                alignItems: 'center',
                justifyContent: 'center',
                color: colors.text,
                borderWidth: 1,
                borderColor: {
                  default: colors.border,
                  ':selected': colors.brand,
                },
                borderRadius: 8,
              }}
            />
          ))}
        </OtpInput>
        <Text
          style={{
            color: colors.muted,
          }}
        >
          {sent ? `Sent ${sent}` : 'Any six digits'}
        </Text>
      </Labelled>
      <Labelled label="Time">
        <TimeField
          aria-label="Time"
          onChange={(event) => setTime(event.value)}
          style={{
            paddingX: spacing.md,
            paddingY: spacing.sm,
            color: colors.text,
            borderWidth: 1,
            borderColor: {
              default: colors.border,
              ':focus': colors.brand,
            },
            borderRadius: 8,
          }}
          value={time}
        >
          <TimeFieldSegment part="hour" style={segment} />
          <Text>:</Text>
          <TimeFieldSegment part="minute" style={segment} />
          <TimeFieldSegment part="period" style={segment} />
        </TimeField>
        <Text
          style={{
            color: colors.muted,
          }}
        >
          {time ?? 'None'}
        </Text>
      </Labelled>
    </Card>
  )
}
