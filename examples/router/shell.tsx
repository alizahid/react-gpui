// The root layout, with the sidebar, and where the app starts.

import { Text, View } from '@react-gpui/core'
import { Link, Outlet, Redirect, usePath } from '@react-gpui/router'
import { styles } from './ui'

export function Shell() {
  const path = usePath()

  return (
    <View style={styles.app}>
      <View style={styles.sidebar}>
        <Link style={styles.item(path.startsWith('/people'))} to="/people">
          <Text>People</Text>
        </Link>
        <Link style={styles.item(path.startsWith('/settings'))} to="/settings">
          <Text>Settings</Text>
        </Link>
      </View>
      <Outlet />
    </View>
  )
}

/** `/` has nothing of its own to show. */
export function Start() {
  return <Redirect to="/people" />
}
