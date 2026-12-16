import { ConvexError, v } from 'convex/values'
import { query } from './_generated/server'

/** Sends every kind of value back, to show each survives the trip both ways. */
export const echo = query({
  args: {
    big: v.int64(),
    bytes: v.bytes(),
    text: v.string(),
    nested: v.object({ list: v.array(v.union(v.number(), v.null())) }),
  },
  handler: (_ctx, args) => args,
})

export const fail = query({
  args: {},
  handler: () => {
    throw new ConvexError({ code: 'TEAPOT', cups: 0 })
  },
})
