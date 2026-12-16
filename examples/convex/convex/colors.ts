import { v } from 'convex/values'
import { internal } from './_generated/api'
import type { Doc } from './_generated/dataModel'
import { action, internalMutation, internalQuery } from './_generated/server'

const PALETTE = {
  red: [1, 0, 0],
  orange: [1, 0.6, 0],
  green: [0, 1, 0],
  teal: [0, 0.8, 0.8],
  blue: [0, 0, 1],
}

export const seed = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (await ctx.db.query('colors').first()) {
      return
    }
    await Promise.all(
      Object.entries(PALETTE).map(([name, rgb]) =>
        ctx.db.insert('colors', { name, rgb })
      )
    )
  },
})

export const byIds = internalQuery({
  args: { ids: v.array(v.id('colors')) },
  handler: async (ctx, { ids }) => {
    const rows = await Promise.all(ids.map((id) => ctx.db.get(id)))
    return rows.filter((row): row is Doc<'colors'> => row !== null)
  },
})

/** Vector search only runs in actions. */
export const nearest = action({
  args: { rgb: v.array(v.float64()) },
  handler: async (ctx, { rgb }): Promise<string[]> => {
    await ctx.runMutation(internal.colors.seed, {})
    const hits = await ctx.vectorSearch('colors', 'by_rgb', {
      vector: rgb,
      limit: 3,
    })
    const rows = await ctx.runQuery(internal.colors.byIds, {
      ids: hits.map((hit) => hit._id),
    })
    return rows.map((row) => row.name)
  },
})
