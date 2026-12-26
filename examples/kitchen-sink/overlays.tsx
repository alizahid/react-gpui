import type { Animation, Style } from '@react-gpui/core'
import { Text, View } from '@react-gpui/core'
import {
  AlertDialog,
  Button,
  Dialog,
  HoverCard,
  Popover,
  Sheet,
  TextField,
  Tooltip,
} from '@react-gpui/ui'
import type { ReactNode } from 'react'
import { useContext, useState } from 'react'
import { Card, Colors, spacing } from './kit'

// An overlay is styled as anything is, so an app has one of each of these.
const appear: Animation = {
  duration: 150,
  easing: 'ease-out-quint',
  from: {
    opacity: 0,
  },
}

function useLooks() {
  const colors = useContext(Colors)
  const pressed: Style = {
    alignSelf: 'flex-start',
    paddingX: spacing.md,
    paddingY: spacing.sm,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: {
      default: colors.border,
      ':focus-visible': colors.brand,
      ':open': colors.brand,
    },
    background: {
      default: colors.background,
      ':hover': colors.border,
    },
    cursor: 'pointing-hand',
    color: colors.text,
    lineHeight: 20,
  }
  const popup: Style = {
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
    // What floats over the window is still inside its trigger's card, and the colour is its own.
    color: colors.text,
    opacity: 1,
  }
  const danger: Style = {
    ...pressed,
    background: {
      default: '#b91c1c',
      ':hover': '#dc2626',
    },
    borderColor: {
      default: '#b91c1c',
      ':focus-visible': '#ffffff',
    },
    color: '#ffffff',
  }
  const backdrop: Style = {
    background: '#00000080',
    opacity: 1,
  }

  return { backdrop, danger, popup, pressed }
}

function Field({ label }: { label: string }) {
  const colors = useContext(Colors)

  return (
    <TextField
      aria-label={label}
      placeholder={label}
      placeholderColor={colors.muted}
      style={{
        padding: spacing.sm,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: {
          default: colors.border,
          ':focus': colors.brand,
        },
      }}
    />
  )
}

function Row({ children }: { children: ReactNode }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: spacing.sm,
      }}
    >
      {children}
    </View>
  )
}

function Rename({ children }: { children?: ReactNode }) {
  const { popup, pressed } = useLooks()

  return (
    <Popover.Root>
      <Popover.Trigger style={pressed}>
        <Text>Popover</Text>
      </Popover.Trigger>
      <Popover.Popup
        align="start"
        animation={appear}
        aria-label="Rename"
        offset={6}
        style={{
          ...popup,
          width: 220,
        }}
      >
        {/* The keyboard goes to the first thing in it, and back to the trigger as it closes. */}
        <Field label="A new name" />
        {children}
        <Popover.Close style={pressed}>
          <Text>Done</Text>
        </Popover.Close>
      </Popover.Popup>
    </Popover.Root>
  )
}

/** A button, and what it is for. A screen reader is told that with the button. */
function Hinted({
  disabled,
  label,
  text,
}: {
  disabled?: boolean
  label: string
  text: string
}) {
  const { pressed } = useLooks()
  const colors = useContext(Colors)

  return (
    <Tooltip.Root>
      <Tooltip.Trigger>
        <Button
          disabled={disabled}
          style={{
            ...pressed,
            opacity: {
              ':disabled': 0.5,
            },
          }}
        >
          <Text>{label}</Text>
        </Button>
      </Tooltip.Trigger>
      <Tooltip.Popup
        animation={appear}
        offset={6}
        style={{
          paddingX: spacing.sm,
          paddingY: 4,
          borderRadius: 6,
          background: colors.text,
          opacity: 1,
        }}
      >
        <Text
          style={{
            color: colors.background,
            fontSize: 13,
          }}
        >
          {text}
        </Text>
      </Tooltip.Popup>
    </Tooltip.Root>
  )
}

function Hovers() {
  const colors = useContext(Colors)
  const { popup } = useLooks()

  return (
    <Row>
      {/* Once one tooltip has opened, the next opens at once. */}
      <Hinted label="Save" text="Saves the file" />
      <Hinted disabled label="Undo" text="There is nothing to undo" />
      <HoverCard.Root>
        <HoverCard.Trigger>
          <Text
            style={{
              color: colors.brand,
            }}
          >
            @react-gpui/ui
          </Text>
        </HoverCard.Trigger>
        <HoverCard.Popup
          animation={appear}
          offset={6}
          style={{
            ...popup,
            width: 240,
          }}
        >
          <Text>Behaviour with no looks</Text>
          <Text
            style={{
              color: colors.muted,
              fontSize: 13,
            }}
          >
            This stays while the pointer is on it, so what is in it can be
            pressed.
          </Text>
        </HoverCard.Popup>
      </HoverCard.Root>
    </Row>
  )
}

/** It says what the press comes to, and a press beside it is not an answer. */
function Remove({ onRemove }: { onRemove: () => void }) {
  const colors = useContext(Colors)
  const { backdrop, danger, popup, pressed } = useLooks()

  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger style={danger}>
        <Text>Alert</Text>
      </AlertDialog.Trigger>
      <AlertDialog.Backdrop animation={appear} style={backdrop} />
      <AlertDialog.Popup
        animation={appear}
        style={{
          ...popup,
          width: 320,
        }}
      >
        <AlertDialog.Title
          style={{
            fontWeight: 600,
          }}
        >
          Delete the project?
        </AlertDialog.Title>
        <AlertDialog.Description
          style={{
            color: colors.muted,
          }}
        >
          You cannot undo this.
        </AlertDialog.Description>
        <Row>
          {/* The first has the keyboard as it opens, so Return changes nothing. */}
          <AlertDialog.Cancel style={pressed}>
            <Text>Cancel</Text>
          </AlertDialog.Cancel>
          <AlertDialog.Action onClick={onRemove} style={danger}>
            <Text>Delete</Text>
          </AlertDialog.Action>
        </Row>
      </AlertDialog.Popup>
    </AlertDialog.Root>
  )
}

function Dialogs() {
  const colors = useContext(Colors)
  const [removed, setRemoved] = useState(0)
  const { backdrop, popup, pressed } = useLooks()
  const remove = <Remove onRemove={() => setRemoved(removed + 1)} />

  return (
    <Row>
      <Dialog.Root>
        <Dialog.Trigger style={pressed}>
          <Text>Dialog</Text>
        </Dialog.Trigger>
        <Dialog.Backdrop animation={appear} style={backdrop} />
        <Dialog.Popup
          animation={appear}
          style={{
            ...popup,
            width: 360,
          }}
        >
          <Dialog.Title
            style={{
              fontWeight: 600,
            }}
          >
            Project
          </Dialog.Title>
          <Dialog.Description
            style={{
              color: colors.muted,
            }}
          >
            Tab stays in here, and Escape closes what is in front.
          </Dialog.Description>
          <Field label="Name" />
          <Row>
            <Rename>{remove}</Rename>
            {remove}
            <Dialog.Close style={pressed}>
              <Text>Close</Text>
            </Dialog.Close>
          </Row>
        </Dialog.Popup>
      </Dialog.Root>
      {remove}
      <Sheet.Root>
        <Sheet.Trigger style={pressed}>
          <Text>Sheet</Text>
        </Sheet.Trigger>
        <Sheet.Backdrop animation={appear} style={backdrop} />
        <Sheet.Popup
          animation={{
            ...appear,
            from: {
              marginRight: -280,
            },
          }}
          style={{
            ...popup,
            width: 280,
            marginRight: 0,
            paddingTop: 48,
            borderRadius: 0,
          }}
        >
          <Sheet.Title
            style={{
              fontWeight: 600,
            }}
          >
            Settings
          </Sheet.Title>
          <Sheet.Description
            style={{
              color: colors.muted,
            }}
          >
            They are only for this window.
          </Sheet.Description>
          <Field label="Your name" />
          <Sheet.Close style={pressed}>
            <Text>Done</Text>
          </Sheet.Close>
        </Sheet.Popup>
      </Sheet.Root>
      <Text
        style={{
          color: colors.muted,
        }}
      >
        {removed} deleted
      </Text>
    </Row>
  )
}

export function Overlays() {
  return (
    <Card title="overlays">
      <Hovers />
      <Rename />
      <Dialogs />
    </Card>
  )
}
