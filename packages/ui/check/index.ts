// `bun check/index.ts` runs the components in the real reconciler. Each of these is a check of its
// own, and they share one app, so one is done before the next renders.

await import('./calendar')
await import('./charts')
await import('./color-picker')
await import('./controls')
await import('./date-picker')
await import('./dock')
await import('./editor')
await import('./fields')
await import('./layout')
await import('./overlays')
await import('./questionnaire')
await import('./scrolling')
await import('./select')
await import('./text')
await import('./toast')
await import('./tree')

process.stdout.write('ui is right\n')
process.exit(0)
