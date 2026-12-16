// `bun check.ts` checks the JavaScript half against a stand-in for the Rust one.

import assert from 'node:assert/strict'
import { createStorage } from './src/store'

const calls: string[] = []
const storage = createStorage({
  call: <T>(method: string, payload?: unknown) => {
    calls.push(`${method} ${JSON.stringify(payload)}`)

    return (
      method === 'all'
        ? {
            theme: 'dark',
          }
        : undefined
    ) as T
  },
})
const seen: string[] = []
const stop = storage.subscribe('size', () => seen.push('size'))

// Nothing is read until something is asked for, and then everything is, once.
assert.deepEqual(calls, [])
assert.equal(storage.get('theme'), 'dark')
assert.equal(storage.get('toString'), undefined)
assert.deepEqual(calls, ['all undefined'])

// What is kept is what JSON makes of the value, and is the same object at every `get`.
const size = {
  at: new Date(0),
  width: 900,
}

storage.set('size', size)
size.width = 1
assert.deepEqual(storage.get('size'), {
  at: '1970-01-01T00:00:00.000Z',
  width: 900,
})
assert.equal(storage.get('size'), storage.get('size'))
assert.equal(
  calls.at(-1),
  'set {"key":"size","value":{"at":"1970-01-01T00:00:00.000Z","width":900}}'
)
assert.deepEqual(storage.keys().sort(), ['size', 'theme'])

// A key that is not set is not deleted again, and `undefined` deletes one that is.
storage.delete('never set')
storage.set('theme', undefined)
assert.equal(calls.at(-1), 'delete {"key":"theme"}')
assert.equal(calls.length, 3)
assert.equal(storage.get('theme'), undefined)

// Whoever listens to a key hears of each change to it, and of no other key's.
assert.deepEqual(seen, ['size'])
storage.clear()
assert.deepEqual(seen, ['size', 'size'])
stop()
storage.set('size', 2)
assert.deepEqual(seen, ['size', 'size'])
assert.deepEqual(storage.keys(), ['size'])

// A write that fails is thrown, and what was there before still is.
const full = createStorage({
  call: <T>(method: string) => {
    if (method !== 'all') {
      throw new Error('disk full')
    }

    return {
      theme: 'dark',
    } as T
  },
})

assert.throws(() => full.set('theme', 'light'), /disk full/u)
assert.throws(() => full.delete('theme'), /disk full/u)
assert.throws(() => full.clear(), /disk full/u)
assert.equal(full.get('theme'), 'dark')

console.log('storage: all checks passed')
