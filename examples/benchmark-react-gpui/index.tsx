import { App, render, Text, View, Window } from '@react-gpui/core'

render(
  <App>
    <Window height={400} title="Hello" width={600}>
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          background: '#ffffff',
          color: '#000000',
        }}
      >
        <Text>Hello, world!</Text>
      </View>
    </Window>
  </App>
)
