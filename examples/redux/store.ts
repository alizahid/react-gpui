import type { PayloadAction } from '@reduxjs/toolkit'
import {
  combineReducers,
  configureStore,
  createAsyncThunk,
  createEntityAdapter,
  createListenerMiddleware,
  createSelector,
  createSlice,
} from '@reduxjs/toolkit'
import { useDispatch, useSelector } from 'react-redux'
import {
  FLUSH,
  PAUSE,
  PERSIST,
  PURGE,
  persistReducer,
  persistStore,
  REGISTER,
  REHYDRATE,
} from 'redux-persist'
import type { Row, Todo } from './api'
import { api, SERVER } from './api'
import { diskStorage } from './persist'

const counter = createSlice({
  name: 'counter',
  initialState: { value: 0, label: 'clicks', nonce: '' },
  reducers: {
    increment: (state) => {
      state.value += 1
    },
    renamed: (state, action: PayloadAction<string>) => {
      state.label = action.payload
    },
    marked: (state, action: PayloadAction<string>) => {
      state.nonce = action.payload
    },
  },
})

export const rowsAdapter = createEntityAdapter<Row>()

const rows = createSlice({
  name: 'rows',
  initialState: rowsAdapter.getInitialState(),
  reducers: {
    loaded: rowsAdapter.setAll,
    changed: rowsAdapter.updateOne,
    removed: rowsAdapter.removeOne,
  },
})

export const addOnServer = createAsyncThunk<
  Todo,
  string,
  { rejectValue: string }
>('todos/add', async (title, { rejectWithValue, signal }) => {
  const response = await fetch(`${SERVER}/todos`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title }),
    signal,
  })
  const body = await response.json()
  return response.ok ? body : rejectWithValue(body.message)
})

export const waitOnServer = createAsyncThunk(
  'todos/wait',
  async (key: string, { signal }) => {
    const response = await fetch(`${SERVER}/slow?key=${key}&ms=3000`, {
      signal,
    })
    return response.json()
  }
)

export const { increment, renamed, marked } = counter.actions
export const { loaded, changed, removed } = rows.actions

export const reducer = combineReducers({
  counter: counter.reducer,
  rows: rows.reducer,
  [api.reducerPath]: api.reducer,
})

export type State = ReturnType<typeof reducer>

export const selectValue = (state: State) => state.counter.value
export const rowSelectors = rowsAdapter.getSelectors(
  (state: State) => state.rows
)
export const selectEven = createSelector(rowSelectors.selectAll, (all) =>
  all.filter((row) => row.id % 2 === 0)
)

/** A store of its own, for a check. */
export function makeStore() {
  const listener = createListenerMiddleware()
  const store = configureStore({
    reducer,
    middleware: (defaults) =>
      defaults().prepend(listener.middleware).concat(api.middleware),
  })
  return { store, listener }
}

const persisted = persistReducer(
  {
    key: 'app',
    version: 1,
    storage: diskStorage,
    whitelist: ['counter'],
  },
  reducer
)

/** The app's store: the counter is kept on disk. */
export const store = configureStore({
  reducer: persisted,
  middleware: (defaults) =>
    defaults({
      serializableCheck: {
        ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER],
      },
    }).concat(api.middleware),
})

export const persistor = persistStore(store)

export const useAppSelector = useSelector.withTypes<State>()
export const useAppDispatch = useDispatch.withTypes<typeof store.dispatch>()
