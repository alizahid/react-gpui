// Every screen of the app, and what types each path and param.

import { createRouter } from '@react-gpui/router'
import { Edit, Nobody, People, Person, Profile } from './people'
import { About, General, Settings } from './settings'
import { Shell, Start } from './shell'

export const router = createRouter({
  '/': {
    layout: Shell,
    routes: {
      '/': Start,
      '/people': {
        layout: People,
        params: { sort: ['name', 'role'] },
        routes: {
          '/': Nobody,
          ':id': {
            layout: Person,
            params: { id: Number },
            routes: { '/': Profile, edit: Edit },
          },
        },
      },
      '/settings': {
        layout: Settings,
        routes: { '/': General, about: About },
      },
    },
  },
})

declare module '@react-gpui/router' {
  interface Register {
    routes: typeof router.routes
  }
}
