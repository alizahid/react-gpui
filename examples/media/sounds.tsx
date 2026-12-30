import { playSound } from '@react-gpui/audio'
import { Notifications, Text, View } from '@react-gpui/core'
// An import gives the path of the file. One in `assets` can be named by its path too.
import tap from './assets/tap.wav'
import { Button, styles, VOLUME } from './ui'

export function Sounds() {
  return (
    <View style={styles.sounds}>
      <Text style={styles.title}>Sounds</Text>
      <Button
        label="Tap"
        onClick={() => playSound(tap, { volume: VOLUME * 0.5 })}
      />
      <Button
        label="Done"
        onClick={() => playSound('assets/done.mp3', { volume: VOLUME })}
      />
      <Button
        label="Message, with a notification"
        onClick={() => {
          playSound('assets/message.m4a', { volume: VOLUME })
          Notifications.show({
            body: 'The videos are ready to watch.',
            tag: 'message',
            title: 'A message',
          })
        }}
      />
      <Text style={styles.quiet}>
        They play over each other and over the music. macOS shows the
        notification only once the app is packaged.
      </Text>
    </View>
  )
}
