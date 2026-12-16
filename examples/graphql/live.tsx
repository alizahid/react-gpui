// biome-ignore-all lint/style/useDefaultParameterLast: urql calls the handler with these
// Live vehicles from Entur, Norway's public transport: a public endpoint, so nothing here
// is checked. urql listens over WebSocket; Apollo takes one snapshot over HTTP.

import type { TypedDocumentNode } from '@apollo/client'
import {
  ApolloClient,
  ApolloLink,
  gql,
  HttpLink,
  InMemoryCache,
} from '@apollo/client'
import { useQuery } from '@apollo/client/react'
import { Text, View } from '@react-gpui/core'
import { createClient as createWsClient } from 'graphql-ws'
import { useState } from 'react'
import { Client, Provider, subscriptionExchange, useSubscription } from 'urql'
import { colors } from './harness'
import { Button } from './ui'

const URL_HTTP = 'https://api.entur.io/realtime/v2/vehicles/graphql'
const URL_WS = 'wss://api.entur.io/realtime/v2/vehicles/subscriptions'
/** Entur asks every client to name itself. */
const HEADERS = { 'ET-Client-Name': 'react-gpui-example' }
/** How many vehicles are kept, and shown. */
const KEEP = 40

interface Vehicle {
  lastUpdated: string | null
  location: { latitude: number; longitude: number } | null
  vehicleId: string | null
}

const FIELDS = 'vehicleId location { latitude longitude } lastUpdated'

/** React Native's WebSocket takes headers, which a browser's does not. */
class NamedSocket extends WebSocket {
  constructor(url: string, protocols?: string | string[]) {
    // biome-ignore lint/suspicious/noExplicitAny: the third argument is React Native's
    super(url, protocols, ...([{ headers: HEADERS }] as any))
  }
}

const ws = createWsClient({ url: URL_WS, webSocketImpl: NamedSocket })

const live = new Client({
  exchanges: [
    subscriptionExchange({
      forwardSubscription: (request) => ({
        subscribe: (sink) => ({
          unsubscribe: ws.subscribe(
            { ...request, query: request.query ?? '' },
            sink
          ),
        }),
      }),
    }),
  ],
  url: URL_HTTP,
})

const snapshot = new ApolloClient({
  cache: new InMemoryCache(),
  link: ApolloLink.from([new HttpLink({ headers: HEADERS, uri: URL_HTTP })]),
})

const SNAPSHOT = gql(`{ vehicles { ${FIELDS} } }`) as TypedDocumentNode<{
  vehicles: Vehicle[]
}>

interface Feed {
  latest: Vehicle[]
  messages: number
  updates: number
}

/** The newest `KEEP` vehicles, one row for each. The rest of a message is let go. */
function merge(
  feed: Feed = { latest: [], messages: 0, updates: 0 },
  data: { vehicles: Vehicle[] }
): Feed {
  // A message can name a vehicle more than once: its last word wins.
  const rows = new Map<string | null, Vehicle>()
  for (const each of [
    ...data.vehicles.slice(-KEEP).reverse(),
    ...feed.latest,
  ]) {
    if (!rows.has(each.vehicleId)) {
      rows.set(each.vehicleId, each)
    }
  }
  return {
    latest: [...rows.values()].slice(0, KEEP),
    messages: feed.messages + 1,
    updates: feed.updates + data.vehicles.length,
  }
}

function Vehicles() {
  const [paused, setPaused] = useState(false)
  const [{ data, error }] = useSubscription(
    { pause: paused, query: `subscription { vehicles { ${FIELDS} } }` },
    merge
  )
  const all = useQuery(SNAPSHOT, { client: snapshot, fetchPolicy: 'no-cache' })

  return (
    <View style={{ flex: 1, gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Text style={{ fontSize: 14, fontWeight: 700 }}>
          Entur vehicles, live
        </Text>
        <Text style={{ color: colors.muted }}>
          {`${data?.messages ?? 0} messages, ${data?.updates ?? 0} updates · snapshot: ${all.loading ? 'loading' : (all.data?.vehicles.length ?? 'none')}`}
        </Text>
        <Button
          label={paused ? 'Resume' : 'Pause'}
          onPress={() => setPaused(!paused)}
        />
      </View>
      {error || all.error ? (
        <Text style={{ color: colors.bad }}>
          {(error ?? all.error)?.message}
        </Text>
      ) : null}
      <View style={{ flex: 1, gap: 2, overflow: 'scroll' }}>
        {data?.latest.map((each) => (
          <View key={each.vehicleId} style={{ flexDirection: 'row', gap: 8 }}>
            <Text style={{ width: 260 }}>{each.vehicleId ?? 'unknown'}</Text>
            <Text style={{ width: 200 }}>
              {each.location
                ? `${each.location.latitude.toFixed(4)}, ${each.location.longitude.toFixed(4)}`
                : 'no location'}
            </Text>
            <Text style={{ color: colors.muted }}>
              {each.lastUpdated ?? ''}
            </Text>
          </View>
        ))}
      </View>
    </View>
  )
}

export function Live() {
  return (
    <Provider value={live}>
      <Vehicles />
    </Provider>
  )
}
