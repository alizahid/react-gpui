// The app: a chat that is kept between runs, with tools, attachments, and a recipe
// written as an object.

import { useChat, experimental_useObject as useObject } from '@ai-sdk/react'
import type { ListHandle } from '@react-gpui/core'
import { Files, List, Text, View } from '@react-gpui/core'
import { File } from '@react-gpui/networking'
import { storage } from '@react-gpui/storage'
import { TextField } from '@react-gpui/ui'
import type { FileUIPart, UIMessage } from 'ai'
import {
  DefaultChatTransport,
  getToolName,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithToolCalls,
} from 'ai'
import { useRef, useState } from 'react'
import { toFilePart } from './attach'
import { recipeSchema, SERVER } from './shared'
import { Bar, Button, colors } from './ui'

const transport = new DefaultChatTransport({
  api: `${SERVER}/api/chat`,
})

type Part = UIMessage['parts'][number]

function ToolPart({
  part,
  answer,
}: {
  part: Extract<Part, { toolCallId: string }>
  answer: (output: string) => void
}) {
  const name = getToolName(part)
  const asking = name === 'confirm' && part.state === 'input-available'
  return (
    <View
      style={{
        padding: 6,
        gap: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: colors.border,
      }}
    >
      <Text style={{ color: colors.muted }}>{`${name}: ${part.state}`}</Text>
      {part.state === 'output-available' ? (
        <Text>{JSON.stringify(part.output)}</Text>
      ) : null}
      {asking ? (
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <Text>{(part.input as { message: string }).message}</Text>
          <Button label="Yes" onPress={() => answer('yes')} />
          <Button label="No" onPress={() => answer('no')} />
        </View>
      ) : null}
    </View>
  )
}

export function Chat() {
  const [input, setInput] = useState('')
  const [files, setFiles] = useState<FileUIPart[]>([])
  const list = useRef<ListHandle>(null)
  const {
    messages,
    sendMessage,
    setMessages,
    addToolOutput,
    regenerate,
    stop,
    status,
    error,
  } = useChat({
    id: 'main',
    transport,
    messages: storage.get<UIMessage[]>('messages'),
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
    onToolCall({ toolCall }) {
      if (toolCall.toolName === 'getLocation') {
        addToolOutput({
          tool: 'getLocation',
          toolCallId: toolCall.toolCallId,
          output: 'Lisbon',
        })
      }
    },
    onFinish: (event) => storage.set('messages', event.messages),
  })
  const busy = status === 'submitted' || status === 'streaming'

  const send = () => {
    if (busy || !(input.trim() || files.length)) {
      return
    }
    sendMessage({ text: input, files })
    setInput('')
    setFiles([])
  }

  const attach = async () => {
    const chosen = await Files.pick({ multiple: true })
    const picked = await Promise.all(
      chosen.map(({ path }) => toFilePart(new File(path)))
    )
    setFiles((before) => [...before, ...picked])
  }

  return (
    <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
      {messages.length ? (
        // It begins at its end, and stays there as an answer is written unless it is scrolled.
        <View style={{ flex: 1, minHeight: 0 }}>
          <List
            alignment="bottom"
            count={messages.length}
            estimatedItemHeight={48}
            itemKey={(index) => messages[index].id}
            ref={list}
            renderItem={(at) => {
              const message = messages[at]

              return (
                <View
                  style={{
                    padding: 8,
                    marginBottom: 8,
                    gap: 4,
                    borderRadius: 8,
                    background:
                      message.role === 'user' ? colors.border : colors.surface,
                  }}
                >
                  {message.parts.map((part, index) => {
                    const key = `${message.id}-${index}`
                    if (part.type === 'text') {
                      return <Text key={key}>{part.text}</Text>
                    }
                    if (part.type === 'reasoning') {
                      return (
                        <Text key={key} style={{ color: colors.muted }}>
                          {part.text}
                        </Text>
                      )
                    }
                    if (part.type === 'file') {
                      return <Text key={key}>{`[file] ${part.filename}`}</Text>
                    }
                    return isToolUIPart(part) ? (
                      <ToolPart
                        answer={(output) =>
                          addToolOutput({
                            tool: getToolName(part),
                            toolCallId: part.toolCallId,
                            output,
                          })
                        }
                        key={key}
                        part={part}
                      />
                    ) : null
                  })}
                </View>
              )
            }}
            style={{ flex: 1, minHeight: 0 }}
          />
          <Bar target={list} />
        </View>
      ) : (
        <Text style={{ flex: 1, color: colors.muted }}>
          Try: stream, slow, weather, location, confirm, fail, midfail, drop.
        </Text>
      )}
      {error ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Text style={{ color: colors.bad }}>{error.message}</Text>
          <Button label="Retry" onPress={() => regenerate()} />
        </View>
      ) : null}
      {files.length ? (
        <Text style={{ color: colors.muted }}>
          {files.map((file) => file.filename).join(', ')}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 6 }}>
        <TextField
          onChange={(event) => setInput(event.value)}
          onSubmit={send}
          placeholder="Message"
          style={{
            flex: 1,
            padding: 6,
            borderWidth: 1,
            borderRadius: 6,
            borderColor: colors.border,
          }}
          value={input}
        />
        <Button label="Attach" onPress={attach} />
        <Button label={busy ? 'Stop' : 'Send'} onPress={busy ? stop : send} />
        <Button
          label="Clear"
          onPress={() => {
            setMessages([])
            storage.delete('messages')
          }}
        />
      </View>
    </View>
  )
}

export function Recipe() {
  const { object, submit, isLoading, stop, error } = useObject({
    api: `${SERVER}/api/object`,
    schema: recipeSchema,
  })
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Button
          label={isLoading ? 'Stop' : 'Write a recipe'}
          onPress={isLoading ? stop : () => submit('dinner')}
        />
        <Text>{object?.name ?? ''}</Text>
      </View>
      {error ? (
        <Text style={{ color: colors.bad }}>{error.message}</Text>
      ) : null}
      <Text style={{ color: colors.muted }}>
        {[...(object?.ingredients ?? []), ...(object?.steps ?? [])].join(' · ')}
      </Text>
    </View>
  )
}
