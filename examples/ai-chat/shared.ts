// What the app and its server agree on.
import { z } from 'zod'

export const SERVER = 'http://127.0.0.1:4321'

export const recipeSchema = z.object({
  name: z.string(),
  ingredients: z.array(z.string()),
  steps: z.array(z.string()),
})

export const recipe: z.infer<typeof recipeSchema> = {
  name: 'Shakshuka',
  ingredients: ['4 eggs', '1 onion', '2 peppers', '400 g tomatoes', 'cumin'],
  steps: ['Fry the onion', 'Add the peppers', 'Simmer the sauce', 'Poach'],
}

export const REPLY =
  'Streaming works: each of these words arrives on its own — café, 日本語, 🎉.'
