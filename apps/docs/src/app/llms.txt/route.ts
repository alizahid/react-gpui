import { index } from '~/lib/markdown'

export const dynamic = 'force-static'

export const GET = () => new Response(index())
