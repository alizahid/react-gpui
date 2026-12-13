import structuredClone from '@ungap/structured-clone'

const g = globalThis as any

g.structuredClone ??= structuredClone
