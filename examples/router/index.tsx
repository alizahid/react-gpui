import { App, render, Text, View, Window } from '@react-gpui/core'
import { useGlobalParams, usePath } from '@react-gpui/router'
import { PeopleProvider, usePeople } from './data'
import { router } from './routes'
import { styles } from './ui'

// Outside the router, the hooks still say where the app is.
function Team() {
  const { id } = useGlobalParams<'/people/:id'>()
  const person = usePeople().people.find((one) => one.id === id)
  const path = usePath()

  return (
    <Window
      height={600}
      minHeight={400}
      minWidth={640}
      title={person ? `Team: ${person.name}` : 'Team'}
      width={900}
    >
      <View style={styles.window}>
        <router.Router />
        <Text style={styles.status}>{path}</Text>
      </View>
    </Window>
  )
}

render(
  <App>
    <PeopleProvider>
      <Team />
    </PeopleProvider>
  </App>
)
