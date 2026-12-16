const NOT_IN_ID = /[^a-z0-9 -]/gu

/** What a link to a heading names. */
export const idOf = (heading: string) =>
  heading.toLowerCase().replace(NOT_IN_ID, '').replaceAll(' ', '-')
