// The app itself: one todo list, shown by each library side by side. Each column queries,
// mutates, pages and listens in that library's own way, over one server.

import {
  ApolloProvider,
  useMutation,
  useQuery,
  useSubscription,
} from '@apollo/client/react'
import { Text, View } from '@react-gpui/core'
import { Input } from '@react-gpui/ui'
import { useState } from 'react'
import {
  Provider,
  useMutation as useUrqlMutation,
  useQuery as useUrqlQuery,
  useSubscription as useUrqlSubscription,
} from 'urql'
import * as apolloOps from './apollo'
import type { Todo } from './documents'
import { colors } from './harness'
import { Button } from './ui'
import * as urqlOps from './urql'

const LIST = 'board'

interface Props {
  error?: string
  more?: () => void
  onAdd: (title: string) => void
  onToggle: (todo: Todo) => void
  tick?: number
  title: string
  todos: Todo[]
}

function Column({ error, more, onAdd, onToggle, tick, title, todos }: Props) {
  const [draft, setDraft] = useState('')
  return (
    <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Text style={{ fontSize: 14, fontWeight: 700, flex: 1 }}>{title}</Text>
        <Text
          style={{ color: colors.muted }}
        >{`live tick ${tick ?? '…'}`}</Text>
      </View>
      {error ? <Text style={{ color: colors.bad }}>{error}</Text> : null}
      <Input
        onChange={(event) => setDraft(event.value)}
        onSubmit={({ value }) => {
          if (value.trim()) {
            onAdd(value.trim())
            setDraft('')
          }
        }}
        placeholder="Add a todo"
        style={{
          padding: 6,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 6,
        }}
        value={draft}
      />
      <View style={{ flex: 1, gap: 2, overflow: 'scroll' }}>
        {todos.map((todo) => (
          <View
            key={todo.id}
            onClick={() => onToggle(todo)}
            style={{
              padding: 4,
              borderRadius: 4,
              background: { default: colors.surface, ':hover': colors.border },
            }}
          >
            <Text style={{ color: todo.done ? colors.muted : colors.text }}>
              {`${todo.done ? '☑' : '☐'} ${todo.title}`}
            </Text>
          </View>
        ))}
        {more ? <Button label="Load more" onPress={more} /> : null}
      </View>
    </View>
  )
}

function ApolloColumn() {
  const { data, error, fetchMore } = useQuery(apolloOps.PAGE, {
    variables: { first: 5, list: LIST },
  })
  const [add] = useMutation(apolloOps.ADD, { refetchQueries: [apolloOps.PAGE] })
  const [setDone] = useMutation(apolloOps.SET_DONE)
  const tick = useSubscription(apolloOps.TICKS, {
    variables: { key: 'board-apollo' },
  })
  const info = data?.page.pageInfo
  return (
    <Column
      error={error?.message}
      more={
        info?.hasNextPage
          ? () => fetchMore({ variables: { after: info.endCursor } })
          : undefined
      }
      onAdd={(title) => add({ variables: { list: LIST, title } })}
      onToggle={({ id, done }) => setDone({ variables: { done: !done, id } })}
      tick={tick.data?.ticks}
      title="Apollo Client"
      todos={data?.page.edges.map((edge) => edge.node) ?? []}
    />
  )
}

function UrqlColumn() {
  const [after, setAfter] = useState<string | null>(null)
  const [{ data, error }, refetch] = useUrqlQuery({
    query: urqlOps.PAGE,
    variables: { after, first: 5, list: LIST },
  })
  const [, add] = useUrqlMutation(urqlOps.ADD)
  const [, setDone] = useUrqlMutation(urqlOps.SET_DONE)
  const [tick] = useUrqlSubscription({
    query: urqlOps.TICKS,
    variables: { key: 'board-urql' },
  })
  const info = data?.page.pageInfo
  return (
    <Column
      error={error?.message}
      more={info?.hasNextPage ? () => setAfter(info.endCursor) : undefined}
      onAdd={async (title) => {
        await add({ list: LIST, title })
        refetch({ requestPolicy: 'network-only' })
      }}
      onToggle={({ id, done }) => setDone({ done: !done, id })}
      tick={tick.data?.ticks}
      title="urql"
      todos={data?.page.edges.map((edge) => edge.node) ?? []}
    />
  )
}

export function Board() {
  return (
    <View style={{ flex: 1, flexDirection: 'row', gap: 16 }}>
      <ApolloProvider client={apolloOps.apollo}>
        <ApolloColumn />
      </ApolloProvider>
      <Provider value={urqlOps.urql}>
        <UrqlColumn />
      </Provider>
    </View>
  )
}
