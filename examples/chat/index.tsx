// A long chat: what a list of messages needs, on `<List>`.

import { App, render } from '@react-gpui/core'
import { Chat } from './chat'

render(
  <App quitMode="lastWindowClosed">
    <Chat />
  </App>
)
