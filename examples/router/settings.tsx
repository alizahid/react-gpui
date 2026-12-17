// A layout with tabs of its own, which the sidebar knows nothing about.

import { Text, View } from '@react-gpui/core'
import { Link, Outlet, usePath } from '@react-gpui/router'
import { styles } from './ui'

export function Settings() {
  const about = usePath() === '/settings/about'

  return (
    <View style={styles.pane}>
      <Text style={styles.title}>Settings</Text>
      <View style={styles.toolbar}>
        <Link style={styles.item(!about)} to="/settings">
          <Text>General</Text>
        </Link>
        <Link style={styles.item(about)} to="/settings/about">
          <Text>About</Text>
        </Link>
      </View>
      <Outlet />
    </View>
  )
}

export function General() {
  return <Text>Nothing to set yet.</Text>
}

export function About() {
  return <Text>An example of @react-gpui/router.</Text>
}
