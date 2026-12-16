import { Text } from '@react-gpui/core'
import { useEffect } from 'react'

export default function Lazy({ done }: { done: () => void }) {
  useEffect(done, [done])
  return <Text>lazy component</Text>
}
