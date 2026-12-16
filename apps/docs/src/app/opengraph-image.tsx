import { ImageResponse } from 'next/og'

import { description } from '~/lib/site'

export const alt = 'react-gpui'
export const contentType = 'image/png'
export const size = {
  height: 630,
  width: 1200,
}

/** What a link to any page shows where it is shared. */
export default function Image() {
  return new ImageResponse(
    <div
      style={{
        background: '#ffffff',
        color: '#000000',
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        justifyContent: 'flex-end',
        padding: 80,
        width: '100%',
      }}
    >
      <div
        style={{
          fontSize: 112,
        }}
      >
        react-gpui
      </div>
      <div
        style={{
          color: '#6b7280',
          fontSize: 40,
          marginTop: 24,
        }}
      >
        {description}
      </div>
    </div>,
    size
  )
}
