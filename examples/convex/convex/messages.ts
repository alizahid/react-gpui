import { RateLimiter, SECOND } from '@convex-dev/rate-limiter'
import { paginationOptsValidator } from 'convex/server'
import { v } from 'convex/values'
import { components } from './_generated/api'
import { mutation, query } from './_generated/server'

const limiter = new RateLimiter(components.rateLimiter, {
  send: { kind: 'token bucket', rate: 2, period: SECOND, capacity: 30 },
})

export const list = query({
  args: { room: v.string(), paginationOpts: paginationOptsValidator },
  handler: (ctx, { room, paginationOpts }) =>
    ctx.db
      .query('messages')
      .withIndex('by_room', (q) => q.eq('room', room))
      .order('desc')
      .paginate(paginationOpts),
})

export const send = mutation({
  args: { room: v.string(), author: v.string(), body: v.string() },
  handler: async (ctx, args) => {
    await limiter.limit(ctx, 'send', { key: args.author, throws: true })
    return await ctx.db.insert('messages', args)
  },
})

export const search = query({
  args: { room: v.string(), text: v.string() },
  handler: (ctx, { room, text }) =>
    ctx.db
      .query('messages')
      .withSearchIndex('by_body', (q) =>
        q.search('body', text).eq('room', room)
      )
      .take(10),
})

export const clear = mutation({
  args: { room: v.string() },
  handler: async (ctx, { room }) => {
    const rows = await ctx.db
      .query('messages')
      .withIndex('by_room', (q) => q.eq('room', room))
      .take(500)
    await Promise.all(rows.map((row) => ctx.db.delete(row._id)))
  },
})
