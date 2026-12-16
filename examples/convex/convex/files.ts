import { v } from 'convex/values'
import { mutation, query } from './_generated/server'

export const uploadUrl = mutation({
  args: {},
  handler: (ctx) => ctx.storage.generateUploadUrl(),
})

export const save = mutation({
  args: { name: v.string(), storageId: v.id('_storage') },
  handler: (ctx, args) => ctx.db.insert('files', args),
})

export const list = query({
  args: {},
  handler: async (ctx) => {
    const files = await ctx.db.query('files').order('desc').take(20)
    return await Promise.all(
      files.map(async (file) => {
        const meta = await ctx.db.system.get(file.storageId)
        return {
          ...file,
          url: await ctx.storage.getUrl(file.storageId),
          size: meta?.size,
          type: meta?.contentType,
        }
      })
    )
  },
})

export const remove = mutation({
  args: { id: v.id('files') },
  handler: async (ctx, { id }) => {
    const file = await ctx.db.get(id)
    if (file) {
      await ctx.storage.delete(file.storageId)
      await ctx.db.delete(id)
    }
  },
})
