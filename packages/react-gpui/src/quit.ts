import { call } from './host'

/** Quits the app. */
export const quit = () => call('quit')
