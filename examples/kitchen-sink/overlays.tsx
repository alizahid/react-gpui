import type { Animation, Style } from '@react-gpui/core'
import { Text, View } from '@react-gpui/core'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBackdrop,
  AlertDialogCancel,
  AlertDialogDescription,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogDescription,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
  HoverCard,
  HoverCardPopup,
  HoverCardTrigger,
  Input,
  Popover,
  PopoverClose,
  PopoverPopup,
  PopoverTrigger,
  Sheet,
  SheetBackdrop,
  SheetClose,
  SheetDescription,
  SheetPopup,
  SheetTitle,
  SheetTrigger,
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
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
    <Input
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
    <Popover>
      <PopoverTrigger style={pressed}>
        <Text>Popover</Text>
      </PopoverTrigger>
      <PopoverPopup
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
        <PopoverClose style={pressed}>
          <Text>Done</Text>
        </PopoverClose>
      </PopoverPopup>
    </Popover>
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
    <Tooltip>
      <TooltipTrigger>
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
      </TooltipTrigger>
      <TooltipPopup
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
      </TooltipPopup>
    </Tooltip>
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
      <HoverCard>
        <HoverCardTrigger>
          <Text
            style={{
              color: colors.brand,
            }}
          >
            @react-gpui/ui
          </Text>
        </HoverCardTrigger>
        <HoverCardPopup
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
        </HoverCardPopup>
      </HoverCard>
    </Row>
  )
}

/** It says what the press comes to, and a press beside it is not an answer. */
function Remove({ onRemove }: { onRemove: () => void }) {
  const colors = useContext(Colors)
  const { backdrop, danger, popup, pressed } = useLooks()

  return (
    <AlertDialog>
      <AlertDialogTrigger style={danger}>
        <Text>Alert</Text>
      </AlertDialogTrigger>
      <AlertDialogBackdrop animation={appear} style={backdrop} />
      <AlertDialogPopup
        animation={appear}
        style={{
          ...popup,
          width: 320,
        }}
      >
        <AlertDialogTitle
          style={{
            fontWeight: 600,
          }}
        >
          Delete the project?
        </AlertDialogTitle>
        <AlertDialogDescription
          style={{
            color: colors.muted,
          }}
        >
          You cannot undo this.
        </AlertDialogDescription>
        <Row>
          {/* The first has the keyboard as it opens, so Return changes nothing. */}
          <AlertDialogCancel style={pressed}>
            <Text>Cancel</Text>
          </AlertDialogCancel>
          <AlertDialogAction onClick={onRemove} style={danger}>
            <Text>Delete</Text>
          </AlertDialogAction>
        </Row>
      </AlertDialogPopup>
    </AlertDialog>
  )
}

function Dialogs() {
  const colors = useContext(Colors)
  const [removed, setRemoved] = useState(0)
  const { backdrop, popup, pressed } = useLooks()
  const remove = <Remove onRemove={() => setRemoved(removed + 1)} />

  return (
    <Row>
      <Dialog>
        <DialogTrigger style={pressed}>
          <Text>Dialog</Text>
        </DialogTrigger>
        <DialogBackdrop animation={appear} style={backdrop} />
        <DialogPopup
          animation={appear}
          style={{
            ...popup,
            width: 360,
          }}
        >
          <DialogTitle
            style={{
              fontWeight: 600,
            }}
          >
            Project
          </DialogTitle>
          <DialogDescription
            style={{
              color: colors.muted,
            }}
          >
            Tab stays in here, and Escape closes what is in front.
          </DialogDescription>
          <Field label="Name" />
          <Row>
            <Rename>{remove}</Rename>
            {remove}
            <DialogClose style={pressed}>
              <Text>Close</Text>
            </DialogClose>
          </Row>
        </DialogPopup>
      </Dialog>
      {remove}
      <Sheet>
        <SheetTrigger style={pressed}>
          <Text>Sheet</Text>
        </SheetTrigger>
        <SheetBackdrop animation={appear} style={backdrop} />
        <SheetPopup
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
          <SheetTitle
            style={{
              fontWeight: 600,
            }}
          >
            Settings
          </SheetTitle>
          <SheetDescription
            style={{
              color: colors.muted,
            }}
          >
            They are only for this window.
          </SheetDescription>
          <Field label="Your name" />
          <SheetClose style={pressed}>
            <Text>Done</Text>
          </SheetClose>
        </SheetPopup>
      </Sheet>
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
