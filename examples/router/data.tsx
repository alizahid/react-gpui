import type { ReactNode } from 'react'
import { createContext, use, useState } from 'react'

export interface Person {
  id: number
  name: string
  role: string
}

const SEED: Person[] = [
  { id: 1, name: 'Ada Lovelace', role: 'Engineer' },
  { id: 2, name: 'Grace Hopper', role: 'Compiler lead' },
  { id: 3, name: 'Katherine Johnson', role: 'Analyst' },
  { id: 4, name: 'Alan Turing', role: 'Researcher' },
]

const People = createContext<{
  people: Person[]
  rename: (id: number, name: string) => void
}>({ people: [], rename: () => undefined })

export const usePeople = () => use(People)

export function PeopleProvider({ children }: { children: ReactNode }) {
  const [people, setPeople] = useState(SEED)
  const rename = (id: number, name: string) =>
    setPeople((all) =>
      all.map((person) => (person.id === id ? { ...person, name } : person))
    )

  return <People value={{ people, rename }}>{children}</People>
}
