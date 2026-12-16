// The operations both libraries run. A typed `gql` of either takes them.

export interface Todo {
  done: boolean
  id: string
  title: string
}

export interface Page {
  page: {
    edges: { cursor: string; node: Todo }[]
    pageInfo: { endCursor: string | null; hasNextPage: boolean }
  }
}

export const TODOS = `query Todos($list: String!) {
  todos(list: $list) { id title done }
}`
export const PAGE = `query Page($list: String!, $first: Int!, $after: String) {
  page(list: $list, first: $first, after: $after) {
    edges { cursor node { id title done } }
    pageInfo { endCursor hasNextPage }
  }
}`
export const ADD = `mutation Add($list: String!, $title: String!) {
  addTodo(list: $list, title: $title) { id title done }
}`
export const SET_DONE = `mutation SetDone($id: ID!, $done: Boolean!, $ms: Int) {
  setDone(id: $id, done: $done, ms: $ms) { id title done }
}`
export const UPLOAD = 'mutation Upload($file: File!) { upload(file: $file) }'
export const WHOAMI = 'query WhoAmI { whoami }'
export const FAIL = 'query Fail { fail }'
export const PARTIAL = 'query Partial { partial { good bad } }'
export const SLOW = `query Slow($key: String!, $ms: Int!) {
  slow(key: $key, ms: $ms)
}`
export const BIG =
  'query Big($count: Int!) { big(count: $count) { id title done } }'
export const COUNTDOWN =
  'subscription Countdown($from: Int!) { countdown(from: $from) }'
export const TICKS = 'subscription Ticks($key: String!) { ticks(key: $key) }'
export const WHOAMI_STREAM = 'subscription WhoAmIStream { whoami }'
export const FAILING = 'subscription Failing { failing }'
export const TODO_ADDED = `subscription TodoAdded($list: String!) {
  todoAdded(list: $list) { id title done }
}`
