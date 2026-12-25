import { Text, View } from '@react-gpui/core'
import { Button as Pressable, Toast, ToastStack } from '@react-gpui/ui'
import { useContext, useRef, useState } from 'react'
import { Button, Card, Colors, spacing } from './kit'

interface Message {
  id: number
  text: string
  urgent?: boolean
}

// The app keeps the list. A toast it takes out is still seen on its way out.
function useToasts() {
  const [toasts, setToasts] = useState<Message[]>([])
  const last = useRef(0)

  return {
    close: (id: number) =>
      setToasts((all) => all.filter((toast) => toast.id !== id)),
    show: (text: string, urgent?: boolean) => {
      last.current += 1

      const id = last.current

      setToasts((all) => [...all, { id, text, urgent }])
    },
    toasts,
  }
}

export function Toasts() {
  const colors = useContext(Colors)
  const { close, show, toasts } = useToasts()

  return (
    <Card title="toasts">
      <View
        style={{
          flexDirection: 'row',
          gap: spacing.sm,
        }}
      >
        <Button
          label="Save"
          onPress={() => show(`Saved ${new Date().toLocaleTimeString()}.`)}
        />
        <Button
          label="Fail"
          onPress={() => show('The disk is full. Nothing was saved.', true)}
        />
      </View>
      <ToastStack
        offset={spacing.md}
        style={{
          width: 320,
          gap: spacing.sm,
        }}
      >
        {toasts.map(({ id, text, urgent }) => (
          <Toast
            key={id}
            onClose={() => close(id)}
            role={urgent ? 'Alert' : 'Status'}
            spring={{
              damping: 30,
              from: {
                opacity: 0,
                top: 48,
              },
              stiffness: 300,
            }}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.md,
              top: 0,
              opacity: 1,
              padding: spacing.md,
              background: colors.surface,
              borderWidth: 1,
              borderColor: {
                default: urgent ? '#ef4444' : colors.border,
                ':focus-visible': colors.brand,
              },
              borderRadius: 10,
            }}
            timeout={urgent ? undefined : 4000}
          >
            <Text
              style={{
                flex: 1,
                color: colors.text,
              }}
            >
              {text}
            </Text>
            <Pressable
              aria-label="Close"
              onClick={() => close(id)}
              style={{
                padding: spacing.sm,
              }}
            >
              <Text
                style={{
                  color: colors.muted,
                }}
              >
                ✕
              </Text>
            </Pressable>
          </Toast>
        ))}
      </ToastStack>
    </Card>
  )
}
