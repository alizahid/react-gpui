// The `invariant` package's one function, which React Native's code imports.
export default function invariant(
  condition: unknown,
  format: string,
  ...args: unknown[]
): asserts condition {
  if (!condition) {
    let index = 0

    throw new Error(format.replace(/%s/gu, () => String(args[index++])))
  }
}
