import { App, render, StyleSheet, Text, View, Window } from '@react-gpui/core'
import { Button } from '@react-gpui/ui'
import { useState } from 'react'

const styles = StyleSheet.create(({ theme }) => ({
  main: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    background: theme === 'dark' ? '#111111' : '#ffffff',
    color: theme === 'dark' ? '#ffffff' : '#111111',
  },
  button: {
    paddingX: 16,
    paddingY: 8,
    borderColor: {
      default: '#00000000',
      ':focus-visible': theme === 'dark' ? '#ffffff' : '#111111',
    },
    borderRadius: 8,
    borderWidth: 2,
    background: {
      default: '#2563eb',
      ':hover': '#1d4ed8',
      ':active': '#1e40af',
    },
    color: '#ffffff',
    cursor: 'pointing-hand',
  },
}))

function Counter() {
  const [count, setCount] = useState(0)

  return (
    <View style={styles.main}>
      <Text>Edit src/index.tsx and save to reload.</Text>
      <Button onClick={() => setCount(count + 1)} style={styles.button}>
        <Text>Pressed {count} times</Text>
      </Button>
    </View>
  )
}

render(
  <App>
    <Window height={400} title="Template Name" width={600}>
      <Counter />
    </Window>
  </App>
)
