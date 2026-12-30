// Sounds, a music player, and videos that play as they come into view.
//
// `PUBLIC_PAGE=videos PUBLIC_VOLUME=0 bun dev` starts on that section, and silent.

import { App, render, Text, View, Window } from '@react-gpui/core'
import { Tabs } from '@react-gpui/ui'
import { Music, NowPlaying } from './music'
import { Sounds } from './sounds'
import { styles } from './ui'
import { Videos } from './videos'

const sections = [
  { Section: Sounds, name: 'sounds', title: 'Sounds' },
  { Section: Music, name: 'music', title: 'Music' },
  { Section: Videos, name: 'videos', title: 'Videos' },
]

render(
  <App quitMode="lastWindowClosed">
    <Window
      height={760}
      minHeight={560}
      minWidth={760}
      title="Media"
      width={920}
    >
      <Tabs.Root
        defaultValue={process.env.PUBLIC_PAGE ?? 'sounds'}
        style={styles.app}
      >
        <View style={styles.header}>
          <Tabs.List aria-label="Sections" style={styles.tabs}>
            {sections.map(({ name, title }) => (
              <Tabs.Tab key={name} style={styles.button} value={name}>
                <Text>{title}</Text>
              </Tabs.Tab>
            ))}
          </Tabs.List>
          <NowPlaying />
        </View>
        {sections.map(({ name, Section }) => (
          <Tabs.Panel key={name} style={styles.panel} value={name}>
            <Section />
          </Tabs.Panel>
        ))}
      </Tabs.Root>
    </Window>
  </App>
)
