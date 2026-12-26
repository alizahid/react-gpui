// A list beside the person chosen from it, who has a profile and a form to edit them.

import { Alert, Text, View } from '@react-gpui/core'
import {
  Link,
  Outlet,
  Redirect,
  useBlocker,
  useGlobalParams,
  useLocalParams,
  usePath,
  useRouter,
} from '@react-gpui/router'
import { TextField } from '@react-gpui/ui'
import { useEffect, useState } from 'react'
import type { Person as Someone } from './data'
import { usePeople } from './data'
import { Button, styles } from './ui'

/** The layout of `/people`: the list, and whatever is under it. */
export function People() {
  const { people } = usePeople()
  const { sort = 'name' } = useLocalParams<'/people'>()
  const router = useRouter()
  // The layout's own params have no `id`, which is the screen's under it.
  const chosen = useGlobalParams<'/people/:id'>().id
  const sorted = [...people].sort((a, b) => a[sort].localeCompare(b[sort]))

  return (
    <>
      <View style={styles.list}>
        <View style={styles.toolbar}>
          <Button
            label={`By ${sort}`}
            // The sort is a param of this screen, so changing it goes nowhere.
            onPress={() =>
              router.setParams<'/people'>({
                sort: sort === 'name' ? 'role' : 'name',
              })
            }
          />
        </View>
        {sorted.map((person) => (
          <Link
            key={person.id}
            params={{ id: person.id, sort }}
            style={styles.item(person.id === chosen)}
            to="/people/:id"
          >
            <Text>{person.name}</Text>
            <Text style={styles.muted}>{person.role}</Text>
          </Link>
        ))}
      </View>
      <Outlet />
    </>
  )
}

export function Nobody() {
  return (
    <View style={styles.pane}>
      <Text style={styles.muted}>Choose a person.</Text>
    </View>
  )
}

/** The layout of one person: their name, the tabs, and the tab that is open. */
export function Person() {
  const { id, sort } = useLocalParams<'/people/:id'>()
  const { people } = usePeople()
  const router = useRouter()
  const editing = usePath() === '/people/:id/edit'
  const person = people.find((one) => one.id === id)

  if (!person) {
    return <Redirect to="/people" />
  }

  const next = people[(people.indexOf(person) + 1) % people.length]

  return (
    <View style={styles.pane}>
      <Text style={styles.title}>{person.name}</Text>
      <View style={styles.toolbar}>
        <Link
          params={{ id, sort }}
          style={styles.item(!editing)}
          to="/people/:id"
        >
          <Text>Profile</Text>
        </Link>
        <Link
          params={{ id, sort }}
          style={styles.item(editing)}
          to="/people/:id/edit"
        >
          <Text>Edit</Text>
        </Link>
        <Button label="Back" onPress={() => router.back()} />
        <Button
          label="Next person"
          onPress={() =>
            next &&
            router.navigate({
              to: '/people/:id',
              params: { id: next.id, sort },
            })
          }
        />
      </View>
      <Outlet />
    </View>
  )
}

export function Profile() {
  const { id } = useLocalParams<'/people/:id'>()
  const person = usePeople().people.find((one) => one.id === id)

  return (
    <Text>
      {person?.name} is number {id}, and works as {person?.role}.
    </Text>
  )
}

export function Edit() {
  const { id } = useLocalParams<'/people/:id/edit'>()
  const person = usePeople().people.find((one) => one.id === id)

  // A form of its own for each person, or one's draft would be shown for the next.
  return person ? <Form key={id} person={person} /> : null
}

function Form({ person }: { person: Someone }) {
  const { rename } = usePeople()
  const [name, setName] = useState(person.name)
  const changed = name !== person.name
  // Only leaving the form is held: sorting the list changes the query, and not the path.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      changed && currentLocation.pathname !== nextLocation.pathname
  )

  useEffect(() => {
    if (blocker.state !== 'blocked') {
      return
    }

    Alert.alert({
      buttons: ['Discard', 'Cancel'],
      level: 'warning',
      message: `Discard the changes to ${person.name}?`,
    }).then((answer) => (answer === 0 ? blocker.proceed() : blocker.reset()))
  }, [blocker, person.name])

  return (
    <View style={styles.form}>
      <TextField
        onChange={(event) => setName(event.value)}
        style={styles.input}
        value={name}
      />
      <Button label="Save" onPress={() => rename(person.id, name)} />
      <Text style={styles.muted}>
        {changed ? 'Not saved. Leave to be asked first.' : 'Saved.'}
      </Text>
    </View>
  )
}
