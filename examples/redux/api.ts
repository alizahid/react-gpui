import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react'

export const SERVER = 'http://127.0.0.1:4326'

export interface Todo {
  done: boolean
  id: number
  title: string
}

export interface Row {
  body: string
  id: number
  title: string
}

/** The sockets the feed has open, so a check can ask the server to drop one. */
export const feeds = new Map<string, WebSocket>()

export const api = createApi({
  baseQuery: fetchBaseQuery({ baseUrl: SERVER }),
  tagTypes: ['Todo'],
  endpoints: (build) => ({
    getTodos: build.query<Todo[], void>({
      query: () => '/todos',
      providesTags: ['Todo'],
    }),
    addTodo: build.mutation<Todo, string>({
      query: (title) => ({ url: '/todos', method: 'POST', body: { title } }),
      invalidatesTags: ['Todo'],
    }),
    patchTodo: build.mutation<true, Partial<Todo> & { id: number }>({
      query: ({ id, ...body }) => ({
        url: `/todos/${id}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Todo'],
      // Optimistic: shown at once, taken back if the server refuses.
      async onQueryStarted({ id, ...change }, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          api.util.updateQueryData('getTodos', undefined, (draft) => {
            Object.assign(draft.find((todo) => todo.id === id) ?? {}, change)
          })
        )
        try {
          await queryFulfilled
        } catch {
          patch.undo()
        }
      },
    }),
    stamp: build.query<{ n: number }, string>({
      query: (key) => `/stamp?key=${key}`,
    }),
    flaky: build.query<{ count: number }, string>({
      query: (key) => `/flaky?key=${key}&fail=1`,
    }),
    slow: build.query<string, { key: string; ms: number; timeout?: number }>({
      query: ({ key, ms, timeout }) => ({
        url: `/slow?key=${key}&ms=${ms}`,
        timeout,
      }),
    }),
    big: build.query<Row[], number>({
      query: (n) => `/big?n=${n}`,
    }),
    pages: build.infiniteQuery<
      { items: number[]; next: number | null },
      void,
      number
    >({
      infiniteQueryOptions: {
        initialPageParam: 0,
        getNextPageParam: (last) => last.next ?? undefined,
      },
      query: ({ pageParam }) => `/page?page=${pageParam}`,
    }),
    // Streaming: a cache entry that a WebSocket writes into for as long as it is used.
    feed: build.query<number[], string>({
      queryFn: () => ({ data: [] }),
      keepUnusedDataFor: 0,
      async onCacheEntryAdded(
        room,
        { updateCachedData, cacheDataLoaded, cacheEntryRemoved }
      ) {
        let removed = false
        let timer: number | undefined
        const open = () => {
          const socket = new WebSocket(
            `${SERVER.replace('http', 'ws')}/ws?room=${room}`
          )
          feeds.set(room, socket)
          socket.onmessage = (event) =>
            updateCachedData((draft) => {
              draft.push(JSON.parse(event.data as string).n)
              draft.splice(0, draft.length - 100)
            })
          socket.onclose = () => {
            if (!removed) {
              timer = setTimeout(open, 100)
            }
          }
        }
        await cacheDataLoaded
        open()
        await cacheEntryRemoved
        removed = true
        clearTimeout(timer)
        feeds.get(room)?.close()
        feeds.delete(room)
      },
    }),
  }),
})

export const { useGetTodosQuery, useAddTodoMutation, usePatchTodoMutation } =
  api
