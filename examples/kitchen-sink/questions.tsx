import type { Style } from '@react-gpui/core'
import { Text, View } from '@react-gpui/core'
import type {
  QuestionnaireAnswers,
  QuestionnaireItemDefinition,
} from '@react-gpui/ui'
import {
  Button,
  CalendarDay,
  CalendarDays,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeek,
  CalendarWeekday,
  CalendarWeekdays,
  DatePicker,
  DatePickerPopup,
  DatePickerTrigger,
  DatePickerValue,
  ProgressIndicator,
  ProgressTrack,
  Questionnaire,
  QuestionnaireChoice,
  QuestionnaireChoiceIndicator,
  QuestionnaireChoices,
  QuestionnaireError,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireNext,
  QuestionnairePrevious,
  QuestionnaireProgress,
  QuestionnaireSkip,
  QuestionnaireSubmit,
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
        <CalendarPrevious aria-label="The month before" style={arrow}>
          <Text>‹</Text>
        </CalendarPrevious>
        <CalendarHeading
          style={{
            fontWeight: 600,
          }}
        />
        <CalendarNext aria-label="The month after" style={arrow}>
          <Text>›</Text>
        </CalendarNext>
      </View>
      <CalendarDays
        style={{
          rowGap: 4,
        }}
      >
        <CalendarWeekdays>
          <CalendarWeekday
            style={{
              width: 36,
              alignItems: 'center',
              color: colors.muted,
              fontSize: 12,
            }}
          />
        </CalendarWeekdays>
        <CalendarWeek>
          <CalendarDay
            style={{
              ...cell,
              width: 36,
            }}
          />
        </CalendarWeek>
      </CalendarDays>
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
      <DatePicker
        defaultMonth="2026-12"
        min="2026-12-01"
        onChange={(event) => setDate(event.value)}
        onOpenChange={(event) => setOpen(event.open)}
        open={open}
        value={date}
      >
        <DatePickerTrigger
          aria-label="Due"
          style={{
            ...field,
            width: 200,
          }}
        >
          <DatePickerValue
            placeholder={
              <Text
                style={{
                  color: colors.muted,
                }}
              >
                When it is due
              </Text>
            }
          />
        </DatePickerTrigger>
        <DatePickerPopup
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
        </DatePickerPopup>
      </DatePicker>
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
    <DatePicker<true> defaultValue={['2026-12-24', '2027-01-02']} range>
      <DatePickerTrigger
        aria-label="Stay"
        style={{
          ...field,
          alignSelf: 'flex-start',
        }}
      >
        <DatePickerValue>
          {(start, end) => `from ${start} until ${end}`}
        </DatePickerValue>
      </DatePickerTrigger>
      <DatePickerPopup
        align="start"
        aria-label="The first and the last night"
        offset={4}
        style={popup}
      >
        <Month />
      </DatePickerPopup>
    </DatePicker>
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
    <Questionnaire
      items={items}
      onSubmit={(event) => setAnswers(event.value)}
      shortcuts="letters"
      style={{
        gap: spacing.md,
        color: colors.text,
      }}
    >
      <QuestionnaireProgress>
        <ProgressTrack
          style={{
            height: 4,
            borderRadius: 2,
            background: colors.border,
          }}
        >
          <ProgressIndicator
            style={{
              borderRadius: 2,
              background: colors.brand,
            }}
          />
        </ProgressTrack>
      </QuestionnaireProgress>
      <QuestionnaireItem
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
            <QuestionnaireChoices
              style={{
                gap: spacing.sm,
              }}
            >
              {(choice) => (
                <QuestionnaireChoice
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
                  <QuestionnaireChoiceIndicator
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
                </QuestionnaireChoice>
              )}
            </QuestionnaireChoices>
            <QuestionnaireInput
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
            <QuestionnaireError
              style={{
                color: '#f87171',
              }}
            />
          </>
        )}
      </QuestionnaireItem>
      <View
        style={{
          flexDirection: 'row',
          gap: spacing.sm,
        }}
      >
        <QuestionnairePrevious style={action}>
          <Text>Back</Text>
        </QuestionnairePrevious>
        <View
          style={{
            flex: 1,
          }}
        />
        <QuestionnaireSkip style={action}>
          <Text>Skip</Text>
        </QuestionnaireSkip>
        <QuestionnaireNext style={action}>
          <Text>Next</Text>
        </QuestionnaireNext>
        <QuestionnaireSubmit
          style={{
            ...action,
            background: colors.brand,
          }}
        >
          <Text>Send</Text>
        </QuestionnaireSubmit>
      </View>
    </Questionnaire>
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
