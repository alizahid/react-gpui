import { ConvexReactClient } from 'convex/react'

// The local deployment `bun run backend` starts, unless these are set in `.env.local`.
export const URL_CLOUD =
  process.env.PUBLIC_CONVEX_URL ?? 'http://127.0.0.1:3210'
export const URL_SITE =
  process.env.PUBLIC_CONVEX_SITE_URL ?? 'http://127.0.0.1:3211'

export const convex = new ConvexReactClient(URL_CLOUD, {
  unsavedChangesWarning: false,
})
