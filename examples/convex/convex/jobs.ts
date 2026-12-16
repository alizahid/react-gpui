import { v } from 'convex/values'
import { api, internal } from './_generated/api'
import { action, internalMutation, mutation, query } from './_generated/server'

export const list = query({
  args: {},
  handler: async (ctx) => ({
    jobs: await ctx.db.query('jobs').order('desc').take(8),
    ticks: (await ctx.db.query('ticks').first())?.count ?? 0,
  }),
})

export const schedule = mutation({
  args: { label: v.string(), delayMs: v.number() },
  handler: async (ctx, { label, delayMs }) => {
    const id = await ctx.db.insert('jobs', { label, done: false })
    await ctx.scheduler.runAfter(delayMs, internal.jobs.finish, { id })
    return id
  },
})

export const finish = internalMutation({
  args: { id: v.id('jobs') },
  handler: (ctx, { id }) => ctx.db.patch(id, { done: true }),
})

export const tick = internalMutation({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db.query('ticks').first()
    if (row) {
      await ctx.db.patch(row._id, { count: row.count + 1 })
    } else {
      await ctx.db.insert('ticks', { count: 1 })
    }
  },
})

/** An action that calls a mutation, as one that called another service first would. */
export const run = action({
  args: { label: v.string() },
  handler: async (ctx, { label }): Promise<string> => {
    await ctx.runMutation(api.jobs.schedule, { label, delayMs: 0 })
    return `ran ${label}`
  },
})
