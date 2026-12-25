// The real reconciler, against a stand-in for the host: what each check has to go by.

import assert from 'node:assert/strict'

interface Node {
  children: number[]
  kind: string
  parent?: number
  props: Record<string, unknown>
  text?: string
}

export const nodes = new Map<number, Node>()
const soon = globalThis.setImmediate
let commits = 0

/** The time here goes on only as a check says so, by `wait`, and not by how fast a machine is. */
let now = 0
const timers: { at: number; id: number }[] = []

performance.now = () => now

const take = (id: number) => {
  const { parent } = nodes.get(id) ?? {}
  const around = parent === undefined ? undefined : nodes.get(parent)

  if (around) {
    around.children = around.children.filter((child) => child !== id)
  }
}

const put = (parent: number, id: number, before?: number) => {
  take(id)

  const around = nodes.get(parent) ?? { children: [], kind: '', props: {} }
  const at =
    before === undefined
      ? around.children.length
      : around.children.indexOf(before)

  around.children.splice(at, 0, id)
  nodes.set(parent, around)
  Object.assign(nodes.get(id) as Node, { parent })
}

const change = ([command, id, given, before]: [
  string,
  number,
  // biome-ignore lint/suspicious/noExplicitAny: what it is depends on the command
  any,
  number | undefined,
]) => {
  if (command === 'create') {
    nodes.set(id, { children: [], kind: given, props: {} })
  } else if (command === 'props') {
    Object.assign(nodes.get(id) as Node, { props: given })
  } else if (command === 'text') {
    Object.assign(nodes.get(id) as Node, { text: given })
  } else if (command === 'append' || command === 'insert') {
    put(id, given, before)
  } else if (command === 'remove') {
    take(given)
  }
}

;(globalThis as Record<string, unknown>).__host = (
  op: string,
  payload?: string
) => {
  const data = payload === undefined ? undefined : JSON.parse(payload)

  if (op === 'runtime') {
    return JSON.stringify({ platform: 'macos', theme: 'dark' })
  }
  if (op === 'draws') {
    return 'true'
  }
  if (
    op === 'log' &&
    data.level === 'error' &&
    !data.message.startsWith('Error: not this')
  ) {
    throw new Error(data.message)
  }
  if (op === 'timer') {
    timers.push({ at: now + (data.ms ?? 0), id: data.id })
  }
  if (op === 'openUrl') {
    opened.push(data)
  }
  // Every call to the Rust half is noted, and answered with its own name.
  if (op === 'native') {
    asked.push(data)
    soon(() => dispatch('native', { id: data.id, value: data.method }))
  }
  if (op === 'commit') {
    commits += 1
    data.forEach(change)
  }
}

export const opened: unknown[] = []
/** What Rust was asked with `callAsync`. It is answered by `dispatch('native', { id, value })`. */
export const asked: { id: number; method: string; payload: object }[] = []

export const dispatch = (kind: string, payload: unknown) =>
  (
    globalThis as unknown as {
      __dispatch: (kind: string, payload: string) => void
    }
  ).__dispatch(kind, JSON.stringify(payload))

export const { render, Text } = await import('@react-gpui/core')
export const { useState } = await import('react')
export const ui = await import('../src/index')

/** Lets React finish, which takes a few turns after each thing that it is told. */
const quiet = async () => {
  for (let before = commits, turns = 0; turns < 10; turns += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one turn after the other is the point
    await new Promise((resolve) => soon(resolve))

    if (before !== commits) {
      before = commits
      turns = 0
    }
  }
}

/** Lets time go by, with each timer that comes to its end on the way. */
export const wait = async (ms: number) => {
  const end = now + ms

  await quiet()

  while (true) {
    timers.sort((one, other) => one.at - other.at)

    if (!(timers[0] && timers[0].at <= end)) {
      break
    }

    const { at, id } = timers.shift() as { at: number; id: number }

    now = Math.max(now, at)
    dispatch('timer', id)
    // biome-ignore lint/performance/noAwaitInLoops: the next may be asked for by this one
    await quiet()
  }

  now = end
}

export const settle = () => wait(0)

/** The one node with this `aria-label` that is there now. */
export const find = (label: string) => {
  const there = (id: number, node: Node): boolean =>
    node.parent === undefined ||
    ((nodes.get(node.parent)?.children.includes(id) ?? false) &&
      there(node.parent, nodes.get(node.parent) as Node))

  for (const [id, node] of nodes) {
    if (node.props['aria-label'] === label && there(id, node)) {
      return { id, ...node }
    }
  }
}

export const props = (label: string) => find(label)?.props

/** The text there is in a node. */
export const text = (label: string) => {
  const written = (id: number): string => {
    const { children = [], text: own } = nodes.get(id) ?? {}

    return [own, ...children.map(written)].join('')
  }

  return written(find(label)?.id as number)
}

/** What Rust sends when something is done to a control. */
export const send = async (label: string, type: string, sent?: object) => {
  dispatch('event', { id: find(label)?.id, sent, type })
  await settle()
}

/** Draws a frame, as JavaScript hears of it: just before. */
export const frame = async () => {
  dispatch('frame', null)
  await settle()
}

export const told: unknown[] = []
export const tell = (event: object, app: { openUrl?: unknown }) => {
  assert.equal(typeof app.openUrl, 'function')
  told.push(event)
}
export const heard = () => told.splice(0)
