// The links, as tRPC's docs put them together.

import {
  createTRPCClient,
  createWSClient,
  httpBatchStreamLink,
  httpLink,
  httpSubscriptionLink,
  isNonJsonSerializable,
  splitLink,
  wsLink,
} from '@trpc/client'
import { createTRPCContext } from '@trpc/tanstack-react-query'
import type { AppRouter } from './router'

export const URL_HTTP = 'http://127.0.0.1:4324/trpc'
export const URL_WS = 'ws://127.0.0.1:4324'

export const { TRPCProvider, useTRPC } = createTRPCContext<AppRouter>()

/** The app's own client: batches stream back, files go alone, subscriptions use SSE. */
export const makeClient = () =>
  createTRPCClient<AppRouter>({
    links: [
      splitLink({
        condition: (op) => op.type === 'subscription',
        true: httpSubscriptionLink({ url: URL_HTTP }),
        false: splitLink({
          condition: (op) => isNonJsonSerializable(op.input),
          true: httpLink({ url: URL_HTTP }),
          false: httpBatchStreamLink({ url: URL_HTTP }),
        }),
      }),
    ],
  })

type WSOptions = Partial<Parameters<typeof createWSClient>[0]>

export const makeWS = (options: WSOptions = {}) => {
  const socket = createWSClient({
    url: URL_WS,
    retryDelayMs: () => 100,
    ...options,
  })

  return {
    socket,
    client: createTRPCClient<AppRouter>({
      links: [wsLink({ client: socket })],
    }),
  }
}
