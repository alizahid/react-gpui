// What the windows saw, for the checks to ask about.
export const seen = new Map<string, unknown>()

export const note = (key: string, value: unknown = true) => {
  seen.set(key, value)
}

/** Resolves with what was noted under `key` once it passes. */
export function until<T>(
  key: string,
  passes: (value: T) => boolean = () => true,
  ms = 3000
) {
  return new Promise<T>((resolve, reject) => {
    const started = Date.now()
    const look = () => {
      const value = seen.get(key) as T
      if (seen.has(key) && passes(value)) {
        resolve(value)
      } else if (Date.now() - started > ms) {
        reject(
          new Error(`${key} is ${JSON.stringify(seen.get(key)) ?? 'unseen'}`)
        )
      } else {
        setTimeout(look, 20)
      }
    }
    look()
  })
}
