import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

export default defineSchema({
  users: defineTable({}),
  messages: defineTable({
    room: v.string(),
    author: v.string(),
    body: v.string(),
  })
    .index('by_room', ['room'])
    .searchIndex('by_body', { searchField: 'body', filterFields: ['room'] }),
  files: defineTable({ name: v.string(), storageId: v.id('_storage') }),
  jobs: defineTable({ label: v.string(), done: v.boolean() }),
  ticks: defineTable({ count: v.number() }),
  stories: defineTable({ prompt: v.string(), streamId: v.string() }),
  colors: defineTable({
    name: v.string(),
    rgb: v.array(v.float64()),
  }).vectorIndex('by_rgb', { vectorField: 'rgb', dimensions: 3 }),
})
