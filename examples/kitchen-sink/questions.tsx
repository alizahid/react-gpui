import type { Style } from '@react-gpui/core'
import { Text, View } from '@react-gpui/core'
import type {
  QuestionnaireAnswers,
  QuestionnaireItemDefinition,
} from '@react-gpui/ui'
import {
  Button,
  Calendar,
  DatePicker,
  Progress,
  Questionnaire,
} from '@react-gpui/ui'
import { useContext, useState } from 'react'
import { Card, Colors, spacing } from './kit'

/** What the parts of a date picker look like, whichever of the two it is. */
function useLooks() {
  const colors = useContext(Colors)
  const chosen = {
    ':in-range': `${colors.brand}55`,
    ':selected': colors.brand,
  } as const
  const cell = {
    height: 32,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: {
      default: '#0000',
      ':focus-visible': colors.text,
    },
    color: {
      default: colors.text,
      ':outside': colors.muted,
      ':today': colors.brand,
      ':selected': '#ffffff',
    },
    opacity: {
      ':disabled': 0.4,
    },
    background: {
      default: '#0000',
      ...chosen,
      ':hover': {
        default: colors.border,
        ...chosen,
      },
    },
  } satisfies Style
  const field = {
    height: 36,
    paddingX: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: {
      default: colors.border,
      ':focus-visible': colors.brand,
      ':open': colors.brand,
    },
    background: colors.background,
    cursor: 'pointing-hand',
    color: colors.text,
  } satisfies Style
  const popup = {
    gap: spacing.sm,
    padding: spacing.md,
    background: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    boxShadow: [
      {
        color: '#00000055',
        offset: {
          x: 0,
          y: 8,
        },
        blurRadius: 24,
        spreadRadius: 0,
        inset: false,
      },
    ],
    color: colors.text,
  } satisfies Style

  return { cell, colors, field, popup }
}

/** The month, between what goes to the ones beside it, and its days. */
function Month() {
  const { cell, colors } = useLooks()
  const arrow = {
    ...cell,
    width: 32,
  }

  return (
    <>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Calendar.Previous aria-label="The month before" style={arrow}>
          <Text>‹</Text>
        </Calendar.Previous>
        <Calendar.Heading
          style={{
            fontWeight: 600,
          }}
        />
        <Calendar.Next aria-label="The month after" style={arrow}>
          <Text>›</Text>
        </Calendar.Next>
      </View>
      <Calendar.Days
        style={{
          rowGap: 4,
        }}
      >
        <Calendar.Weekdays>
          <Calendar.Weekday
            style={{
              width: 36,
              alignItems: 'center',
              color: colors.muted,
              fontSize: 12,
            }}
          />
        </Calendar.Weekdays>
        <Calendar.Week>
          <Calendar.Day
            style={{
              ...cell,
              width: 36,
            }}
          />
        </Calendar.Week>
      </Calendar.Days>
    </>
  )
}

/** A date the app keeps, so that it can be cleared and chosen by other things too. */
function Due() {
  const { colors, field, popup } = useLooks()
  const [date, setDate] = useState<string | null>(null)
  const [open, setOpen] = useState(false)

  return (
    <View
      style={{
        flexDirection: 'row',
        gap: spacing.sm,
      }}
    >
      <DatePicker.Root
        defaultMonth="2026-12"
        min="2026-12-01"
        onChange={(event) => setDate(event.value)}
        onOpenChange={(event) => setOpen(event.open)}
        open={open}
        value={date}
      >
        <DatePicker.Trigger
          aria-label="Due"
          style={{
            ...field,
            width: 200,
          }}
        >
          <DatePicker.Value
            placeholder="When it is due"
            placeholderColor={colors.muted}
          />
        </DatePicker.Trigger>
        <DatePicker.Popup
          align="start"
          aria-label="When it is due"
          offset={4}
          style={popup}
        >
          <Month />
          <Button
            onClick={() => {
              setDate('2026-12-31')
              setOpen(false)
            }}
            style={{
              ...field,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text>The end of the year</Text>
          </Button>
        </DatePicker.Popup>
      </DatePicker.Root>
      <Button
        disabled={date === null}
        onClick={() => setDate(null)}
        style={{
          ...field,
          justifyContent: 'center',
          opacity: {
            ':disabled': 0.4,
          },
        }}
      >
        <Text>Clear</Text>
      </Button>
    </View>
  )
}

/** Two dates, written another way. */
function Stay() {
  const { field, popup } = useLooks()

  return (
    <DatePicker.Root<true> defaultValue={['2026-12-24', '2027-01-02']} range>
      <DatePicker.Trigger
        aria-label="Stay"
        style={{
          ...field,
          alignSelf: 'flex-start',
        }}
      >
        <DatePicker.Value>
          {(start, end) => `from ${start} until ${end}`}
        </DatePicker.Value>
      </DatePicker.Trigger>
      <DatePicker.Popup
        align="start"
        aria-label="The first and the last night"
        offset={4}
        style={popup}
      >
        <Month />
      </DatePicker.Popup>
    </DatePicker.Root>
  )
}

const items: QuestionnaireItemDefinition[] = [
  {
    name: 'work',
    label: 'What do you make?',
    description: 'What you make most of the time',
    choices: [
      {
        value: 'apps',
        label: 'Apps for a desktop',
      },
      {
        value: 'sites',
        label: 'Web sites',
      },
      {
        value: 'games',
        label: 'Games',
        disabled: true,
      },
    ],
    input: 'Something else',
    required: true,
  },
  {
    name: 'systems',
    label: 'Which systems are they for?',
    description: 'As many as you like',
    multiple: true,
    choices: [
      {
        value: 'macos',
        label: 'macOS',
      },
      {
        value: 'windows',
        label: 'Windows',
      },
      {
        value: 'linux',
        label: 'Linux',
      },
    ],
  },
  {
    name: 'address',
    label: 'Where can we write to you?',
    input: 'Your address',
    required: true,
    validate: ({ text }) =>
      text.includes('@') ? undefined : 'There is no @ in it',
  },
]

/** Questions that are answered by the mouse, by letters or by the arrow keys and Return. */
function Survey() {
  const { colors, field } = useLooks()
  const [answers, setAnswers] = useState<QuestionnaireAnswers | null>(null)
  const action = {
    ...field,
    justifyContent: 'center',
  } satisfies Style

  if (answers) {
    return (
      <View
        style={{
          alignItems: 'flex-start',
          gap: spacing.md,
          color: colors.text,
        }}
      >
        {items.map(({ label, name }) => {
          const { choices, text } = answers[name]

          return (
            <Text key={name}>
              {`${label} ${[...choices, text].filter(Boolean).join(', ') || 'Skipped'}`}
            </Text>
          )
        })}
        <Button onClick={() => setAnswers(null)} style={action}>
          <Text>Again</Text>
        </Button>
      </View>
    )
  }

  return (
    <Questionnaire.Root
      items={items}
      onSubmit={(event) => setAnswers(event.value)}
      shortcuts="letters"
      style={{
        gap: spacing.md,
        color: colors.text,
      }}
    >
      <Questionnaire.Progress>
        <Progress.Track
          style={{
            height: 4,
            borderRadius: 2,
            background: colors.border,
          }}
        >
          <Progress.Indicator
            style={{
              borderRadius: 2,
              background: colors.brand,
            }}
          />
        </Progress.Track>
      </Questionnaire.Progress>
      <Questionnaire.Item
        animation={{
          duration: 150,
          from: {
            opacity: 0,
          },
        }}
        style={{
          gap: spacing.sm,
          opacity: 1,
        }}
      >
        {(item) => (
          <>
            <Text
              style={{
                fontSize: 18,
                fontWeight: 600,
              }}
            >
              {item.label}
            </Text>
            {item.description ? (
              <Text
                style={{
                  color: colors.muted,
                }}
              >
                {item.description}
              </Text>
            ) : null}
            <Questionnaire.Choices
              style={{
                gap: spacing.sm,
              }}
            >
              {(choice) => (
                <Questionnaire.Choice
                  style={{
                    ...field,
                    gap: spacing.sm,
                    borderColor: {
                      default: colors.border,
                      ':checked': colors.brand,
                      ':focus-visible': colors.text,
                    },
                    opacity: {
                      ':disabled': 0.4,
                    },
                  }}
                >
                  <Questionnaire.ChoiceIndicator
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: item.multiple ? 4 : 8,
                      borderWidth: {
                        default: 1,
                        ':checked': 5,
                      },
                      borderColor: {
                        default: colors.muted,
                        ':checked': colors.brand,
                      },
                    }}
                  />
                  <Text>{choice.label}</Text>
                  <Text
                    style={{
                      marginLeft: 'auto',
                      color: colors.muted,
                      fontSize: 12,
                    }}
                  >
                    {choice.shortcut}
                  </Text>
                </Questionnaire.Choice>
              )}
            </Questionnaire.Choices>
            <Questionnaire.Input
              placeholder={item.input}
              style={{
                ...field,
                alignItems: 'center',
                cursor: 'i-beam',
                borderColor: {
                  default: colors.border,
                  ':focus': colors.brand,
                  ':invalid': '#ef4444',
                },
              }}
            />
            <Questionnaire.Error
              style={{
                color: '#f87171',
              }}
            />
          </>
        )}
      </Questionnaire.Item>
      <View
        style={{
          flexDirection: 'row',
          gap: spacing.sm,
        }}
      >
        <Questionnaire.Previous style={action}>
          <Text>Back</Text>
        </Questionnaire.Previous>
        <View
          style={{
            flex: 1,
          }}
        />
        <Questionnaire.Skip style={action}>
          <Text>Skip</Text>
        </Questionnaire.Skip>
        <Questionnaire.Next style={action}>
          <Text>Next</Text>
        </Questionnaire.Next>
        <Questionnaire.Submit
          style={{
            ...action,
            background: colors.brand,
          }}
        >
          <Text>Send</Text>
        </Questionnaire.Submit>
      </View>
    </Questionnaire.Root>
  )
}

export function Questions() {
  return (
    <>
      <Card title="a date that is picked, and a range">
        <Due />
        <Stay />
      </Card>
      <Card title="questions one after another">
        <Survey />
      </Card>
    </>
  )
}
