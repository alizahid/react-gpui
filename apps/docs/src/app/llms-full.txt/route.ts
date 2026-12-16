import { everything } from '~/lib/markdown'

export const dynamic = 'force-static'

export const GET = () => new Response(everything())
