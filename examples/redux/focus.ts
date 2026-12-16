// `setupListeners` listens on `window`, which has no events here. This tells it of the app's
// focus instead. There is nothing to say when the network is back, so that part is left out.

import { AppState } from '@react-gpui/core'
import { setupListeners } from '@reduxjs/toolkit/query'

export const setupAppListeners = (
  dispatch: Parameters<typeof setupListeners>[0]
) =>
  setupListeners(dispatch, (send, { onFocus, onFocusLost }) => {
    const listener = AppState.addEventListener('change', (state) => {
      send(state === 'active' ? onFocus() : onFocusLost())
    })

    return () => listener.remove()
  })
