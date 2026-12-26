import type {
  FocusHandle,
  ListHandle,
  MouseEvent,
  Style,
  Theme,
  UniformListHandle,
  ViewHandle,
} from '@react-gpui/core'
import {
  Alert,
  Anchored,
  App,
  Clipboard,
  checkerboard,
  Files,
  Image,
  List,
  linearColorStop,
  linearGradient,
  MenuBar,
  patternSlash,
  platform,
  render,
  StyleSheet,
  Svg,
  Text,
  UniformList,
  useTheme,
  useTrafficLights,
  useWindowSize,
  View,
  Window,
} from '@react-gpui/core'
import { storage, useStorage } from '@react-gpui/storage'
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
  Avatar,
  AvatarFallback,
  AvatarImage,
  Checkbox,
  CheckboxIndicator,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  Input,
  Link,
  Pagination,
  Popover,
  PopoverClose,
  PopoverPopup,
  Progress,
  ProgressIndicator,
  ProgressTrack,
  paginate,
  Radio,
  RadioGroup,
  RadioIndicator,
  Slider,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
  Switch,
  SwitchThumb,
  SwitchTrack,
  Tab,
  TabList,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TabPanel,
  Tabs,
  Textarea,
  Toggle,
  ToggleGroup,
  Toolbar,
} from '@react-gpui/ui'
import type { ReactNode } from 'react'
import { useContext, useEffect, useRef, useState } from 'react'
import logo from '~/assets/logo.svg'
import { Charts } from './charts'
import { Docks } from './dock'
import { CodeEditor } from './editor'
import { Bar, Button, Card, Colors, spacing, themes } from './kit'
import { LayoutCards } from './layout'
import { Overlays } from './overlays'
import { Pickers } from './pickers'
import { Questions } from './questions'
import { Scrollbars } from './scrollbars'
import { Selects } from './selects'
import { Answers } from './text'
import { Toasts } from './toasts'
import { Trees } from './trees'
import { Typed } from './typed'

// What a tooltip shows is any node. GPUI waits, puts it by the pointer and takes it away again;
// how it looks is the app's, so an app has one of these.
function Tip({ children }: { children: ReactNode }) {
  const colors = useContext(Colors)

  return (
    <View
      style={{
        paddingX: spacing.sm,
        paddingY: 4,
        background: colors.background,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 6,
        boxShadow: [
          {
            color: '#00000066',
            offset: {
              x: 0,
              y: 2,
            },
            blurRadius: 8,
            spreadRadius: 0,
            inset: false,
          },
        ],
      }}
    >
      {/* It is drawn over the window, not inside what it is on, so it takes no colour from that. */}
      <Text
        style={{
          color: colors.text,
          fontSize: 13,
        }}
      >
        {children}
      </Text>
    </View>
  )
}

function Tooltips() {
  const [presses, setPresses] = useState(0)

  return (
    <Card title="tooltips">
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: spacing.sm,
        }}
      >
        <Button
          label="Save"
          onPress={() => undefined}
          tooltip={<Tip>Shows once the pointer has rested here</Tip>}
        />
        {/* A disabled view still shows its tooltip, which can say why it is disabled. */}
        <Button
          disabled
          label="Undo"
          onPress={() => undefined}
          tooltip={<Tip>Nothing to undo</Tip>}
        />
        {/* The wait is half a second unless `tooltipDelay` says otherwise. */}
        <Text
          style={{
            underline: {
              thickness: 1,
              wavy: false,
            },
          }}
          tooltip={<Tip>No wait</Tip>}
          tooltipDelay={0}
        >
          At once
        </Text>
        {/* An interactive tooltip stays while the pointer is in it, so what is in it can be pressed. */}
        <Text
          style={{
            underline: {
              thickness: 1,
              wavy: false,
            },
          }}
          tooltip={
            <Button
              label={`Pressed ${presses}`}
              onPress={() => setPresses(presses + 1)}
            />
          }
          tooltipVariant="interactive"
        >
          Interactive
        </Text>
      </View>
    </Card>
  )
}

const sizes = ['Small', 'Medium', 'Large']

// An <Anchored> shows over the rest of the window. It is there while it is rendered, so what
// opens and closes it is state.
const icons = {
  Add: 'M12 5v14M5 12h14',
  Done: 'M5 12l5 5L20 7',
  Close: 'M6 6l12 12M18 6L6 18',
  More: 'M6 9l6 6 6-6',
  Less: 'M6 15l6-6 6 6',
  Some: 'M5 12h14',
}

// An icon is an `<Svg>` with SVG's own elements inside it, as they are in an `.svg` file.
function Icon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <Svg
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={2}
      style={{
        width: size,
        height: size,
      }}
      viewBox="0 0 24 24"
    >
      <path d={d} />
    </Svg>
  )
}

function Icons() {
  const colors = useContext(Colors)

  return (
    <Card title="svg">
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: spacing.sm,
        }}
      >
        {Object.entries(icons).map(([label, d]) => (
          <View
            key={label}
            // An `<Svg>` with no colour of its own is the colour text is there, so the icon
            // and the label both follow this.
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingX: spacing.sm,
              paddingY: 6,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: colors.border,
              color: {
                default: colors.muted,
                ':hover': colors.brand,
              },
            }}
          >
            <Icon d={d} />
            <Text>{label}</Text>
          </View>
        ))}
      </View>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
        }}
      >
        {/* Without a size in its style it is as big as its `viewBox`. Only the shape of the
            drawing is used, so the two circles are one colour whatever their `fill` says. */}
        <Svg
          style={{
            color: {
              default: colors.brand,
              ':hover': colors.text,
            },
          }}
          viewBox="0 0 32 32"
        >
          <circle cx="16" cy="16" fill="red" r="14" />
          <circle cx="16" cy="16" fill="blue" fillOpacity={0.4} r="8" />
        </Svg>
      </View>
    </Card>
  )
}

// A `<View group>` is a group. What is inside it has `:group-hover` and `:group-active`: the
// pointer being on the group, and a button being held on it, anywhere in it. A group with a
// name can be meant from inside another group: `:group-hover(tasks)`.
function Groups() {
  const colors = useContext(Colors)
  const [done, setDone] = useState<string[]>([])

  return (
    <Card title="group">
      <View group="tasks">
        {['Write the report', 'Send it', 'Rest'].map((task) => (
          <View
            aria-toggled={done.includes(task)}
            group
            key={task}
            onClick={() =>
              setDone((last) =>
                last.includes(task)
                  ? last.filter((item) => item !== task)
                  : [...last, task]
              )
            }
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingX: spacing.sm,
              paddingY: 6,
              borderRadius: 6,
              cursor: 'pointing-hand',
              background: {
                ':focus-visible': colors.border,
                ':hover': colors.border,
              },
            }}
          >
            <Text
              style={{
                // Every label lights up while the pointer is anywhere on the list.
                color: {
                  default: colors.muted,
                  ':group-hover(tasks)': colors.text,
                },
                ...(done.includes(task)
                  ? {
                      strikethrough: {
                        thickness: 1,
                      },
                    }
                  : {}),
              }}
            >
              {task}
            </Text>
            {/* The tick of a task that is not done shows only while the pointer is on its row. */}
            <View
              style={{
                opacity: {
                  default: done.includes(task) ? 1 : 0,
                  ':group-hover': 1,
                },
                color: {
                  default: colors.brand,
                  ':group-active': colors.text,
                },
              }}
            >
              <Icon d={icons.Done} />
            </View>
          </View>
        ))}
      </View>
    </Card>
  )
}

const columns = ['To do', 'Done']

// A `<View drag>` can be dragged, and a view with an `onDrop` takes what is dropped on it. Files
// dragged in from outside the app go to a view with an `onDropFiles`.
function DragAndDrop() {
  const colors = useContext(Colors)
  const [tasks, setTasks] = useState([
    {
      name: 'Write the report',
      column: 'To do',
    },
    {
      name: 'Send it',
      column: 'To do',
    },
    {
      name: 'Rest',
      column: 'Done',
    },
  ])
  const [dropped, setDropped] = useState<string[]>([])
  // Where over the board the pointer has a task, from the board's `onDragMove`.
  const [at, setAt] = useState<string>()
  const chip: Style = {
    paddingX: spacing.sm,
    paddingY: 6,
    borderRadius: 6,
    background: colors.border,
  }

  return (
    <Card title="drag and drop">
      <View
        accept="task"
        // Called for every move of a drag, over the board or not: it says where the board is.
        onDragMove={({ bounds, x, y }) => {
          const inside =
            x >= bounds.x &&
            x < bounds.x + bounds.width &&
            y >= bounds.y &&
            y < bounds.y + bounds.height

          setAt(
            inside
              ? `${Math.round(x - bounds.x)}, ${Math.round(y - bounds.y)}`
              : undefined
          )
        }}
        style={{
          flexDirection: 'row',
          gap: spacing.sm,
        }}
      >
        {columns.map((column) => (
          <View
            // It takes tasks alone, and wears `:drag-accept` while one is over it.
            accept="task"
            // A group, so its title can follow a drag over any part of it.
            group
            key={column}
            onDrop={(event) =>
              setTasks((last) =>
                last.map((task) =>
                  task === event.value
                    ? {
                        ...task,
                        column,
                      }
                    : task
                )
              )
            }
            style={{
              flexGrow: 1,
              flexBasis: 0,
              gap: 6,
              padding: spacing.sm,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: {
                default: colors.border,
                ':drag-accept': colors.brand,
              },
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <View
                // Lit while anything is dragged over its column. A drag style changes a box
                // and not text, so it is a dot and not the title.
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  background: {
                    default: colors.border,
                    ':group-drag-over': colors.brand,
                  },
                }}
              />
              <Text
                style={{
                  color: colors.muted,
                }}
              >
                {column}
              </Text>
            </View>
            {tasks
              .filter((task) => task.column === column)
              .map((task) => (
                <View
                  // What it carries is anything: here the task itself, which never leaves
                  // JavaScript.
                  drag={task}
                  // What follows the pointer. It takes no colour from the view, as a tooltip
                  // takes none.
                  dragPreview={
                    <View
                      style={[
                        chip,
                        {
                          background: colors.brand,
                          opacity: 0.9,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: '#fff',
                        }}
                      >
                        {task.name}
                      </Text>
                    </View>
                  }
                  dragType="task"
                  key={task.name}
                  onDragEnd={() => setAt(undefined)}
                  style={chip}
                >
                  <Text>{task.name}</Text>
                </View>
              ))}
          </View>
        ))}
      </View>
      <View
        onDropFiles={(event) => setDropped(event.paths)}
        style={{
          padding: spacing.md,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: {
            default: colors.border,
            ':drag-accept': colors.brand,
          },
          // A task is not a file: while one is over this, it says so.
          opacity: {
            ':drag-reject': 0.4,
          },
        }}
      >
        <Text
          style={{
            color: colors.muted,
            lineClamp: 2,
          }}
        >
          {dropped.length > 0
            ? dropped.map((path) => path.split('/').at(-1)).join(', ')
            : 'Drop files from the file manager here'}
        </Text>
      </View>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.sm,
        }}
      >
        <View
          // Out of the window it is a file, to drop on the desktop or into another app.
          dragFiles={[logo]}
          dragPreview={
            <View style={chip}>
              <Text
                style={{
                  color: colors.text,
                }}
              >
                logo.svg
              </Text>
            </View>
          }
          style={chip}
        >
          <Text>Drag the logo out</Text>
        </View>
        <Text
          style={{
            flexShrink: 1,
            minWidth: 0,
            color: colors.muted,
          }}
        >
          {at ? `A task is over the board at ${at}` : 'No task over the board'}
        </Text>
      </View>
    </Card>
  )
}

const files = ['notes.txt', 'photo.png', 'report.pdf']
const actions = ['Open', 'Rename', 'Duplicate']

// A context menu is a `<Popover>` at the place `onContextMenu` gives: where the right button was
// pressed, or the left one with Control held on macOS. The toolbar in it has the arrow keys go from
// one item to the next, and its `role` keeps it from a screen reader.
function ContextMenus() {
  const colors = useContext(Colors)
  const [menu, setMenu] = useState<{
    file: string
    x: number
    y: number
  } | null>(null)
  const [last, setLast] = useState('Right click a file')

  return (
    <Card title="context menu">
      {files.map((file) => (
        <View
          key={file}
          onContextMenu={({ x, y }) =>
            setMenu({
              file,
              x,
              y,
            })
          }
          style={{
            paddingX: spacing.sm,
            paddingY: 6,
            borderWidth: 1,
            borderRadius: 6,
            // The row that was right clicked, for as long as its menu is open.
            borderColor: menu?.file === file ? colors.brand : '#0000',
            background: {
              ':hover': colors.border,
            },
          }}
        >
          <Text
            style={{
              color: colors.text,
            }}
          >
            {file}
          </Text>
        </View>
      ))}
      <Text
        style={{
          color: colors.muted,
        }}
      >
        {last}
      </Text>
      {/* A right press on another row says where its menu goes, and then closes this one, as a
          press outside. The `key` makes them two menus, so that the new one stays. */}
      {menu ? (
        <Anchored key={`${menu.x}, ${menu.y}`} position={menu}>
          <Popover onChange={() => setMenu(null)} open>
            <PopoverPopup
              align="start"
              aria-label={menu.file}
              role="Menu"
              style={{
                padding: 4,
                minWidth: 140,
                background: colors.background,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 8,
                boxShadow: [
                  {
                    color: '#00000066',
                    offset: {
                      x: 0,
                      y: 4,
                    },
                    blurRadius: 12,
                    spreadRadius: 0,
                    inset: false,
                  },
                ],
              }}
            >
              <Toolbar orientation="vertical" role="GenericContainer">
                {actions.map((action) => (
                  <PopoverClose
                    key={action}
                    onClick={() => setLast(`${action} ${menu.file}`)}
                    role="MenuItem"
                    style={{
                      justifyContent: 'flex-start',
                      paddingX: spacing.sm,
                      paddingY: 6,
                      borderRadius: 4,
                      cursor: 'pointing-hand',
                      background: {
                        // The first has the keyboard as the menu opens, which `:focus-visible` does
                        // not show after a press.
                        ':focus': colors.brand,
                        ':hover': colors.border,
                      },
                    }}
                  >
                    <Text>{action}</Text>
                  </PopoverClose>
                ))}
              </Toolbar>
            </PopoverPopup>
          </Popover>
        </Anchored>
      ) : null}
    </Card>
  )
}

function Popovers() {
  const colors = useContext(Colors)
  const [open, setOpen] = useState(false)
  const [size, setSize] = useState(sizes[1])
  const [note, setNote] = useState<{
    x: number
    y: number
  } | null>(null)
  // The press that closed the menu. One on the button is a press outside the menu too: the
  // menu hears of it first and closes, and the button must not then open it again. It is
  // forgotten once the button has seen a press, so the next one in the same place opens it.
  const closedBy = useRef<MouseEvent | null>(null)
  const box: Style = {
    background: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    boxShadow: [
      {
        color: '#00000066',
        offset: {
          x: 0,
          y: 4,
        },
        blurRadius: 12,
        spreadRadius: 0,
        inset: false,
      },
    ],
  }

  return (
    <Card title="popovers">
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: spacing.sm,
        }}
      >
        <View
          onMouseDown={(event) => {
            const closed = closedBy.current

            closedBy.current = null

            if (closed?.x !== event.x || closed.y !== event.y) {
              setOpen(true)
            }
          }}
          style={{
            paddingX: spacing.md,
            paddingY: spacing.sm,
            borderRadius: 8,
            cursor: 'pointing-hand',
            background: {
              default: colors.brand,
              ':hover': '#818cf8',
            },
          }}
        >
          <Text
            style={{
              color: '#fff',
              fontWeight: 600,
            }}
          >
            {`Size: ${size}`}
          </Text>
          {/* Its top left corner goes on the button's bottom left corner, and 4 pixels down.
              Near the bottom of the window it goes above the button, and 4 pixels up. */}
          {open ? (
            <Anchored
              anchor="top-left"
              attach="bottom-left"
              offset={{
                y: 4,
              }}
              onMouseDownOut={(event) => {
                closedBy.current = event
                setOpen(false)
              }}
              style={{
                ...box,
                padding: 4,
                minWidth: 140,
              }}
            >
              {sizes.map((item) => (
                <View
                  key={item}
                  onClick={() => {
                    setSize(item)
                    setOpen(false)
                  }}
                  style={{
                    paddingX: spacing.sm,
                    paddingY: 6,
                    borderRadius: 4,
                    cursor: 'pointing-hand',
                    background: {
                      ':hover': colors.brand,
                    },
                  }}
                >
                  <Text
                    style={{
                      color: colors.text,
                      fontWeight: item === size ? 600 : 400,
                    }}
                  >
                    {item}
                  </Text>
                </View>
              ))}
            </Anchored>
          ) : null}
        </View>
        {/* With a `position` it is pinned to a place in the window: here, where the press was. */}
        <View
          onMouseDown={({ x, y }) =>
            setNote({
              x,
              y,
            })
          }
          style={{
            flexGrow: 1,
            paddingX: spacing.md,
            paddingY: spacing.sm,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 8,
          }}
        >
          <Text
            style={{
              color: colors.muted,
            }}
          >
            Press anywhere in here
          </Text>
          {note ? (
            <Anchored
              onMouseDownOut={() => setNote(null)}
              position={note}
              style={{
                ...box,
                paddingX: spacing.sm,
                paddingY: 4,
              }}
            >
              <Text
                style={{
                  color: colors.text,
                  fontSize: 13,
                }}
              >
                {`Pressed at ${Math.round(note.x)}, ${Math.round(note.y)}`}
              </Text>
            </Anchored>
          ) : null}
        </View>
      </View>
    </Card>
  )
}

// The count and step live in <KitchenSink>, because the Counter menu changes them too.
function Counter({
  count,
  step,
  onCount,
}: {
  count: number
  step: number
  onCount: (count: number) => void
}) {
  return (
    <Card title={`Counter, in steps of ${step}`}>
      <Text
        style={{
          fontSize: 40,
          fontWeight: 700,
        }}
      >
        {count}
      </Text>
      <View
        // A view hears the keys pressed while the keyboard is in it or in something inside it:
        // here, while one of the buttons has it.
        onKeyDown={(event) => {
          if (event.key === 'up') {
            onCount(count + step)
          } else if (event.key === 'down') {
            onCount(count - step)
          }
        }}
        style={{
          flexDirection: 'row',
          gap: spacing.sm,
        }}
      >
        <Button label="−" onPress={() => onCount(count - step)} />
        <Button label="+" onPress={() => onCount(count + step)} />
        <Button
          disabled={count === 0}
          label="Reset"
          onPress={() => onCount(0)}
        />
      </View>
    </Card>
  )
}

// `@react-gpui/storage` keeps values for the next time the app runs. It is a package with a
// Rust half, which `react-gpui start` builds into this app's host.
function Stored() {
  const colors = useContext(Colors)
  // State that is read from the store and written to it. Quit the app and start it again:
  // the count is where it was.
  const [presses, setPresses] = useStorage('presses', 0)

  return (
    <Card title="storage">
      <Text
        style={{
          color: colors.text,
        }}
      >
        {`Pressed ${presses} times, over every run of the app`}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          gap: spacing.sm,
        }}
      >
        <Button label="Press" onPress={() => setPresses((last) => last + 1)} />
        {/* A change made through `storage` reaches every component that uses the key. */}
        <Button
          disabled={presses === 0}
          label="Forget"
          onPress={() => storage.delete('presses')}
        />
      </View>
    </Card>
  )
}

function Clock() {
  const [seconds, setSeconds] = useState(0)
  const [id] = useState(() => crypto.randomUUID().slice(0, 8))
  const colors = useContext(Colors)

  useEffect(() => {
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000)

    return () => clearInterval(timer)
  }, [])

  return (
    <Card title="setInterval">
      <Text
        style={{
          fontSize: 40,
          fontWeight: 700,
        }}
      >
        {seconds}s
      </Text>
      <Text
        style={{
          color: colors.muted,
        }}
      >
        id{' '}
        <Text
          style={{
            color: colors.text,
            fontStyle: 'italic',
          }}
        >
          {id}
        </Text>{' '}
        from crypto
      </Text>
    </Card>
  )
}

function Motion() {
  const [open, setOpen] = useState(false)
  const [run, setRun] = useState(0)
  const colors = useContext(Colors)

  return (
    <Card title="animation">
      {/* An `animation` runs when the view is first drawn. A new `key` makes the view anew, so
          it runs again. What `to` leaves out is the view's own style. */}
      <View
        animation={{
          duration: 600,
          easing: 'ease-out-quint',
          from: {
            opacity: 0,
            width: 24,
          },
        }}
        key={run}
        style={{
          height: 24,
          width: 200,
          opacity: 1,
          borderRadius: 6,
          background: colors.brand,
        }}
      />
      {/* One that repeats, there and back. */}
      <Text
        animation={{
          bounce: true,
          duration: 2000,
          easing: 'ease-in-out',
          from: {
            color: colors.muted,
          },
          repeat: true,
          to: {
            color: colors.brand,
          },
        }}
      >
        Text can run too
      </Text>
      {/* A `spring` follows its `phase`, and turns round from wherever it is. */}
      <View
        spring={{
          damping: 12,
          phase: open,
          stiffness: 170,
          to: {
            width: 200,
            background: colors.brand,
          },
        }}
        style={{
          height: 24,
          width: 48,
          borderRadius: 6,
          background: colors.border,
        }}
      />
      <View
        style={{
          flexDirection: 'row',
          gap: spacing.sm,
        }}
      >
        <Button label="Replay" onPress={() => setRun(run + 1)} />
        <Button label="Spring" onPress={() => setOpen(!open)} />
      </View>
    </Card>
  )
}

function Fetch() {
  const [result, setResult] = useState('Nothing fetched yet')

  const load = async () => {
    setResult('Loading…')

    try {
      const response = await fetch('https://api.github.com/zen')

      setResult(`${response.status}: ${await response.text()}`)
    } catch (error) {
      setResult(String(error))
    }
  }

  return (
    <Card title="fetch">
      <Text>{result}</Text>
      <View
        style={{
          flexDirection: 'row',
        }}
      >
        <Button label="Fetch" onPress={load} />
      </View>
    </Card>
  )
}

function Actions() {
  // The theme is the app's, so any component can read and change it.
  const { theme, setTheme } = useTheme()
  const [pasted, setPasted] = useState('Nothing pasted yet')
  const [image, setImage] = useState<string>()

  return (
    <Card title="app">
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.sm,
        }}
      >
        {/* An image from the clipboard is a `data:` URI, which an `<Image>` shows. */}
        {image ? (
          <Image
            src={image}
            style={{
              width: 32,
              height: 32,
            }}
          />
        ) : null}
        <Text
          style={{
            flexShrink: 1,
            lineClamp: 2,
          }}
        >
          {pasted}
        </Text>
      </View>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: spacing.sm,
        }}
      >
        <Button
          label="Copy time"
          onPress={() => Clipboard.writeText(new Date().toISOString())}
        />
        <Button
          label="Paste"
          onPress={async () => setPasted(await Clipboard.readText())}
        />
        {/* The clipboard holds one thing: text, an image, or files copied in the file manager. */}
        <Button label="Copy logo" onPress={() => Clipboard.writeImage(logo)} />
        <Button
          label="Paste image"
          onPress={async () => {
            const [next, copied] = await Promise.all([
              Clipboard.readImage(),
              Clipboard.readFiles(),
            ])

            setImage(next)

            if (copied.length > 0) {
              setPasted(copied.join(', '))
            }
          }}
        />
        {/* The platform's own dialogs. Each resolves when its user is done with it. */}
        <Button
          label="Open…"
          onPress={async () => {
            const chosen = await Files.pick({
              multiple: true,
            })

            setPasted(
              chosen
                .map(({ name, size, type }) => `${name} (${type}, ${size} B)`)
                .join(', ') || 'Nothing was opened'
            )
          }}
        />
        <Button
          label="Save…"
          onPress={async () =>
            setPasted(
              (await Files.getPath({
                name: 'notes.txt',
              })) ?? 'Nowhere to save'
            )
          }
        />
        <Button
          label="Ask"
          onPress={async () => {
            const buttons = ['Discard', 'Cancel']
            const pressed = await Alert.alert({
              level: 'warning',
              message: 'Discard your changes?',
              detail: 'This is only an example: nothing is discarded.',
              buttons,
            })

            setPasted(`${buttons[pressed]} was pressed`)
          }}
        />
        <Button label="Minimize" onPress={(app) => app.window.minimize()} />
        <Button label="Quit" onPress={(app) => app.quit()} />
        <Button
          label="Toggle theme"
          onPress={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        />
      </View>
    </Card>
  )
}

const swatch: Style = {
  width: 96,
  height: 48,
  borderRadius: 8,
}

// A StyleSheet's styles can depend on the window they are in. They follow it without the
// components that use them rendering again, so this needs no hook and no context.
const sheet = StyleSheet.create((runtime) => ({
  // Black or white with the theme, and outlined while the window is in front.
  system: {
    paddingX: spacing.md,
    paddingY: spacing.sm,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: runtime.window.active ? '#6366f1' : '#0000',
    background: runtime.theme === 'dark' ? '#000' : '#fff',
    color: runtime.theme === 'dark' ? '#fff' : '#000',
  },
  // A style can also be a function of your own arguments.
  chip: (selected: boolean) => ({
    paddingX: spacing.md,
    paddingY: spacing.sm,
    borderRadius: 8,
    borderWidth: 2,
    // State conditions work in a StyleSheet too.
    borderColor: {
      default: '#0000',
      ':focus-visible': runtime.theme === 'dark' ? '#fff' : '#000',
    },
    cursor: 'pointing-hand',
    background: selected ? '#f0f' : '#0ff',
    color: selected ? '#fff' : '#000',
  }),
}))

const chips = ['one', 'two', 'three']

function Sheet() {
  const [picked, setPicked] = useState(chips[0])

  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: spacing.sm,
      }}
    >
      <View style={sheet.system}>
        <Text>theme</Text>
      </View>
      {chips.map((chip) => (
        <View
          key={chip}
          onClick={() => setPicked(chip)}
          style={sheet.chip(chip === picked)}
        >
          <Text>{chip}</Text>
        </View>
      ))}
    </View>
  )
}

const field: Style = {
  width: 220,
  paddingX: 12,
  paddingY: spacing.sm,
  borderRadius: 8,
  borderWidth: 1,
}

function Fields() {
  const colors = useContext(Colors)
  // A field with a `value` is controlled: it shows what the state says, so `onChange` can
  // rewrite what was typed. This one keeps to twelve characters.
  const [name, setName] = useState('')
  const [sent, setSent] = useState('Press Return in a field')
  const password = useRef<FocusHandle>(null)
  const style: Style = {
    ...field,
    background: colors.background,
    borderColor: {
      default: colors.border,
      ':focus': colors.brand,
    },
  }

  return (
    <Card title="text fields" wide>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <Input
          onChange={(event) => setName(event.value.slice(0, 12))}
          // A ref on a field or a view can move the keyboard: Return here sends it on.
          onSubmit={(event) => {
            setSent(`Sent the name ${event.value}`)
            password.current?.focus()
          }}
          placeholder="Name, up to 12 letters"
          style={style}
          value={name}
        />
        {/* Without a `value` a field keeps its own text. */}
        <Input
          onSubmit={(event) =>
            setSent(`Sent a password of ${event.value.length} characters`)
          }
          placeholder="Password"
          ref={password}
          secure
          style={style}
        />
        {/* A disabled field takes no typing or clicks, and Tab passes over it. */}
        <Input
          defaultValue="Disabled"
          disabled
          style={{
            ...style,
            width: 120,
          }}
        />
        <Text>Hello, {name || 'stranger'}</Text>
        <Text
          style={{
            color: colors.muted,
          }}
        >
          {sent}
        </Text>
      </View>
      {/* With `autoResize` it grows with its text, here up to five rows. */}
      <Textarea
        autoResize
        defaultValue={
          'Return starts a new line here.\nCommand and Return sends it.'
        }
        maxRows={5}
        onSubmit={(event) =>
          setSent(`Sent ${event.value.split('\n').length} lines`)
        }
        placeholder="Notes"
        style={{
          ...style,
          fontSize: 14,
          width: 460,
          maxWidth: '100%',
          lineHeight: 20,
        }}
      />
    </Card>
  )
}

// The components of @react-gpui/ui have no look of their own. Each part takes a style, and
// `:checked`, `:selected`, `:open` and the like say what it is in.
function useParts() {
  const colors = useContext(Colors)

  return {
    // A press on the label counts, and so does one between it and the box.
    row: {
      gap: spacing.sm,
      borderRadius: 4,
      opacity: {
        ':disabled': 0.5,
      },
      background: {
        ':focus-visible': colors.border,
      },
    },
    box: {
      width: 16,
      height: 16,
      borderRadius: 4,
      borderWidth: 1,
      borderColor: {
        default: colors.border,
        ':checked': colors.brand,
        ':indeterminate': colors.brand,
      },
      alignItems: 'center',
      justifyContent: 'center',
      background: {
        default: colors.background,
        ':checked': colors.brand,
        ':indeterminate': colors.brand,
      },
      color: '#ffffff',
    },
    button: {
      paddingX: 12,
      paddingY: 6,
      borderRadius: 6,
      background: {
        default: '#0000',
        // It wins over `:pressed`, and the pointer is still there after a press.
        ':hover': {
          default: colors.border,
          ':pressed': colors.brand,
        },
        ':pressed': colors.brand,
      },
      color: {
        default: colors.text,
        ':pressed': '#ffffff',
      },
      borderWidth: 1,
      borderColor: {
        default: colors.border,
        ':focus-visible': colors.text,
      },
    },
  } satisfies Record<string, Style>
}

const toppings = ['Olives', 'Basil', 'Chilli']

function Choices() {
  const parts = useParts()
  const colors = useContext(Colors)
  const [chosen, setChosen] = useState(['Basil'])
  const [door, setDoor] = useState(true)

  return (
    <Card title="choices">
      {/* Neither on nor off while some are chosen and some are not. A press chooses all. */}
      <Checkbox
        checked={chosen.length === toppings.length}
        indeterminate={chosen.length > 0 && chosen.length < toppings.length}
        onChange={(event) => setChosen(event.checked ? toppings : [])}
        style={parts.row}
      >
        <CheckboxIndicator style={parts.box}>
          {chosen.length > 0 ? (
            <Icon
              d={chosen.length === toppings.length ? icons.Done : icons.Some}
              size={12}
            />
          ) : null}
        </CheckboxIndicator>
        <Text>Everything</Text>
      </Checkbox>
      <View
        style={{
          gap: spacing.sm,
          paddingLeft: spacing.lg,
        }}
      >
        {toppings.map((topping) => (
          <Checkbox
            checked={chosen.includes(topping)}
            key={topping}
            onChange={(event) =>
              setChosen(
                event.checked
                  ? [...chosen, topping]
                  : chosen.filter((other) => other !== topping)
              )
            }
            style={parts.row}
          >
            <CheckboxIndicator style={parts.box}>
              {chosen.includes(topping) ? (
                <Icon d={icons.Done} size={12} />
              ) : null}
            </CheckboxIndicator>
            <Text>{topping}</Text>
          </Checkbox>
        ))}
      </View>
      {/* Without a value each keeps its own. The arrow keys choose the next. */}
      <RadioGroup
        defaultValue="card"
        orientation="horizontal"
        style={{
          gap: spacing.md,
        }}
      >
        {['Card', 'Cash', 'Cheque'].map((way) => (
          <Radio
            disabled={way === 'Cheque'}
            key={way}
            style={parts.row}
            value={way.toLowerCase()}
          >
            <RadioIndicator
              style={{
                ...parts.box,
                borderRadius: 8,
                background: colors.background,
                borderWidth: {
                  default: 1,
                  ':checked': 5,
                },
              }}
            />
            <Text>{way}</Text>
          </Radio>
        ))}
      </RadioGroup>
      <Switch
        checked={door}
        onChange={(event) => setDoor(event.checked)}
        style={parts.row}
      >
        <SwitchTrack
          style={{
            width: 36,
            height: 20,
            padding: 2,
            borderRadius: 10,
            background: {
              default: colors.border,
              ':checked': colors.brand,
            },
          }}
        >
          <SwitchThumb
            // The app keeps `checked` here, so the thumb can be pulled across by it.
            spring={{
              damping: 40,
              phase: door,
              stiffness: 500,
              to: {
                left: 16,
              },
            }}
            style={{
              width: 16,
              height: 16,
              borderRadius: 8,
              background: '#ffffff',
              left: 0,
            }}
          />
        </SwitchTrack>
        <Text>Leave it at the door</Text>
      </Switch>
      <ToggleGroup
        defaultValue={['M']}
        style={{
          gap: 4,
        }}
      >
        {['S', 'M', 'L'].map((size) => (
          <Toggle key={size} style={parts.button} value={size}>
            <Text>{size}</Text>
          </Toggle>
        ))}
      </ToggleGroup>
    </Card>
  )
}

function Amounts() {
  const colors = useContext(Colors)
  const [volume, setVolume] = useState(40)
  const [price, setPrice] = useState<[number, number]>([20, 60])
  const track: Style = {
    height: 4,
    borderRadius: 2,
    background: colors.border,
  }
  const filled: Style = {
    borderRadius: 2,
    background: colors.brand,
  }
  const thumb: Style = {
    width: 16,
    height: 16,
    borderRadius: 8,
    background: '#ffffff',
    borderWidth: 2,
    borderColor: {
      default: colors.brand,
      ':focus-visible': colors.text,
    },
    cursor: 'open-hand',
  }

  return (
    <Card title="amounts">
      <Text>Volume {volume}</Text>
      {/* All of the slider takes a press, so it is taller than its track. */}
      <Slider
        aria-label="Volume"
        onChange={(event) => setVolume(event.value)}
        style={{
          height: 24,
        }}
        value={volume}
      >
        <SliderTrack style={track}>
          <SliderIndicator style={filled} />
        </SliderTrack>
        <SliderThumb style={thumb} />
      </Slider>
      <Text>
        From £{price[0]} to £{price[1]}
      </Text>
      {/* Two values are a range, and it has a thumb for each. */}
      <Slider
        onChange={(event) => setPrice(event.value)}
        step={5}
        style={{
          height: 24,
        }}
        value={price}
      >
        <SliderTrack style={track}>
          <SliderIndicator style={filled} />
        </SliderTrack>
        <SliderThumb aria-label="Lowest price" style={thumb} />
        <SliderThumb aria-label="Highest price" style={thumb} />
      </Slider>
      <Progress aria-label="As far as the volume" value={volume}>
        <ProgressTrack
          style={{
            ...track,
            height: 8,
            borderRadius: 4,
          }}
        >
          <ProgressIndicator
            style={{
              ...filled,
              borderRadius: 4,
            }}
          />
        </ProgressTrack>
      </Progress>
      <View
        style={{
          flexDirection: 'row',
          gap: spacing.sm,
        }}
      >
        {/* The second picture cannot be loaded, so its initials stay. */}
        {[logo, 'https://example.invalid/ada.png'].map((src) => (
          <Avatar
            aria-label="Ada Lovelace"
            key={src}
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              background: colors.border,
            }}
          >
            <AvatarImage
              src={src}
              style={{
                borderRadius: 20,
              }}
            />
            <AvatarFallback>
              <Text>AL</Text>
            </AvatarFallback>
          </Avatar>
        ))}
      </View>
    </Card>
  )
}

const answers = {
  'How is it drawn?': 'By GPUI, on the graphics card.',
  'What runs the JavaScript?': 'Hermes, on the same thread.',
}

function Sections() {
  const colors = useContext(Colors)
  const parts = useParts()
  const [more, setMore] = useState(false)

  return (
    <Card title="sections">
      <Tabs
        defaultValue="about"
        style={{
          gap: spacing.md,
        }}
      >
        <TabList
          aria-label="Sections"
          style={{
            gap: spacing.md,
          }}
        >
          {['about', 'source'].map((name) => (
            <Tab
              key={name}
              style={{
                paddingY: spacing.sm,
                borderBottomWidth: 2,
                borderColor: {
                  default: '#0000',
                  ':selected': colors.brand,
                  ':focus-visible': colors.text,
                },
              }}
              value={name}
            >
              <Text>{name}</Text>
            </Tab>
          ))}
        </TabList>
        <TabPanel value="about">
          {/* One item is open at a time, unless the accordion is `multiple`. */}
          <Accordion
            style={{
              gap: spacing.sm,
            }}
          >
            {Object.entries(answers).map(([question, answer]) => (
              <AccordionItem
                key={question}
                style={{
                  gap: spacing.sm,
                }}
                value={question}
              >
                <AccordionHeader>
                  <AccordionTrigger
                    style={{
                      ...parts.row,
                      justifyContent: 'space-between',
                    }}
                  >
                    <Text>{question}</Text>
                    <Icon d={icons.More} />
                  </AccordionTrigger>
                </AccordionHeader>
                <AccordionPanel>
                  <Text
                    style={{
                      color: colors.muted,
                    }}
                  >
                    {answer}
                  </Text>
                </AccordionPanel>
              </AccordionItem>
            ))}
          </Accordion>
        </TabPanel>
        <TabPanel value="source">
          <Link href="https://react-gpui.dev">
            <Text
              style={{
                color: colors.brand,
                underline: {
                  thickness: 1,
                  wavy: false,
                },
              }}
            >
              react-gpui.dev
            </Text>
          </Link>
        </TabPanel>
      </Tabs>
      {/* One thing that opens in place, with no others that close as it does. */}
      <Collapsible
        onChange={(event) => setMore(event.open)}
        open={more}
        style={{
          gap: spacing.sm,
        }}
      >
        <CollapsibleTrigger
          style={{
            ...parts.row,
            justifyContent: 'space-between',
          }}
        >
          <Text>{more ? 'Less' : 'More'}</Text>
          <Icon d={more ? icons.Less : icons.More} />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <Text
            style={{
              color: colors.muted,
            }}
          >
            The panel is only there while it is open.
          </Text>
        </CollapsiblePanel>
      </Collapsible>
    </Card>
  )
}

const planets = [
  ['Mercury', 0.39],
  ['Venus', 0.72],
  ['Earth', 1],
  ['Mars', 1.52],
  ['Jupiter', 5.2],
  ['Saturn', 9.54],
  ['Uranus', 19.2],
  ['Neptune', 30.1],
] as const

function Paged() {
  const colors = useContext(Colors)
  const parts = useParts()
  const [page, setPage] = useState(1)
  const size = 3
  const pages = paginate({
    page,
    total: Math.ceil(planets.length / size),
  })
  const row: Style = {
    paddingY: 6,
    borderBottomWidth: 1,
    borderColor: colors.border,
  }
  // The names take the room that the distances leave, so those end at the right.
  const wide: Style = {
    flex: 1,
  }

  return (
    <Card title="a table, by the page">
      <Table aria-label="How far each planet is from the sun">
        <TableCaption
          style={{
            paddingBottom: spacing.sm,
            color: colors.muted,
          }}
        >
          <Text>One au is as far as the earth is.</Text>
        </TableCaption>
        <TableHeader>
          <TableRow style={row}>
            <TableHead style={wide}>
              <Text>Planet</Text>
            </TableHead>
            <TableHead>
              <Text>Distance</Text>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {planets.slice((page - 1) * size, page * size).map(([name, far]) => (
            <TableRow key={name} style={row}>
              <TableCell style={wide}>
                <Text>{name}</Text>
              </TableCell>
              <TableCell>
                <Text>{far} au</Text>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Pagination
        style={{
          flexDirection: 'row',
          gap: 4,
        }}
      >
        {pages.items.map((item) =>
          item.type === 'page' ? (
            <Toggle
              key={item.page}
              onChange={() => setPage(item.page)}
              pressed={item.page === page}
              style={parts.button}
            >
              <Text>{item.page}</Text>
            </Toggle>
          ) : (
            <Text key={item.from}>…</Text>
          )
        )}
      </Pagination>
    </Card>
  )
}

const rows = Array.from(
  {
    length: 30,
  },
  (_, index) => index + 1
)

function Scrolling() {
  const [place, setPlace] = useState('At the top')
  const list = useRef<ViewHandle>(null)
  const twentieth = useRef<ViewHandle>(null)
  const colors = useContext(Colors)

  return (
    <Card title="scrolling">
      {/* A view scrolls along the axes its `overflow` says. The box is for the scrollbar. */}
      <View>
        <View
          onScroll={(event) =>
            setPlace(`${Math.round(event.y)} of ${Math.round(event.maxY)}`)
          }
          ref={list}
          style={{
            height: 140,
            overflowY: 'scroll',
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 8,
          }}
        >
          {rows.map((row) => (
            <View
              key={row}
              // Tab brings the row it moves to into view.
              onClick={() => setPlace(`Row ${row}`)}
              ref={row === 20 ? twentieth : undefined}
              style={{
                paddingX: 12,
                paddingY: 6,
                background: {
                  default: '#0000',
                  ':hover': colors.border,
                  ':focus-visible': colors.brand,
                },
              }}
            >
              <Text>Row {row}</Text>
            </View>
          ))}
        </View>
        <Bar target={list} />
      </View>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <Button
          label="Top"
          onPress={() =>
            list.current?.scrollTo({
              y: 0,
            })
          }
        />
        <Button
          label="End"
          onPress={() =>
            list.current?.scrollTo({
              y: Number.POSITIVE_INFINITY,
            })
          }
        />
        <Button
          label="Row 20"
          onPress={() => twentieth.current?.scrollIntoView()}
        />
        <Text
          style={{
            flexShrink: 1,
            minWidth: 0,
            color: colors.muted,
          }}
        >
          {place}
        </Text>
      </View>
    </Card>
  )
}

const lines = [
  'Hello',
  'How is the list going?',
  'It renders only the rows in view, so ten thousand of them cost what ten do.',
]

function Lists() {
  const [seen, setSeen] = useState('')
  const [messages, setMessages] = useState(20)
  const list = useRef<UniformListHandle>(null)
  const chat = useRef<ListHandle>(null)
  const colors = useContext(Colors)
  const box: Style = {
    height: 260,
    borderWidth: 1,
    borderColor: colors.border,
  }
  const half: Style = {
    flex: 1,
    minWidth: 0,
  }

  return (
    <Card title="list" wide>
      <View
        style={{
          flexDirection: 'row',
          gap: spacing.md,
        }}
      >
        {/* Rows that are all as high as each other. */}
        <View style={half}>
          <UniformList
            count={10_000}
            onVisibleRangeChange={({ end, start }) =>
              setSeen(`Rows ${start} to ${end - 1}`)
            }
            ref={list}
            renderItem={(index) => (
              <View
                style={{
                  height: 32,
                  justifyContent: 'center',
                  paddingX: 12,
                  background: index % 25 === 0 ? colors.border : '#0000',
                }}
              >
                <Text>Row {index}</Text>
              </View>
            )}
            style={box}
          />
          <Bar target={list} />
        </View>
        {/* Rows of any height, each measured as it comes near. This one is a chat: it starts at
            its end, and stays there as messages arrive unless you have scrolled away. */}
        <View style={half}>
          <List
            alignment="bottom"
            count={messages}
            estimatedItemHeight={48}
            ref={chat}
            renderItem={(index) => (
              <View
                style={{
                  alignSelf: index % 2 ? 'flex-end' : 'flex-start',
                  marginX: 12,
                  marginY: 4,
                  maxWidth: '80%',
                  paddingX: 12,
                  paddingY: 8,
                  borderRadius: 12,
                  background: index % 2 ? colors.brand : colors.border,
                }}
              >
                <Text
                  style={{
                    color: index % 2 ? '#fff' : colors.text,
                  }}
                >
                  {lines[index % lines.length]}
                </Text>
              </View>
            )}
            style={box}
          />
          <Bar target={chat} />
        </View>
      </View>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <Button label="Top" onPress={() => list.current?.scrollToItem(0)} />
        <Button
          label="Row 5000"
          onPress={() => list.current?.scrollToItem(5000, 'center')}
        />
        <Button label="End" onPress={() => list.current?.scrollToItem(9999)} />
        <Button label="Send" onPress={() => setMessages((sent) => sent + 1)} />
        <Text
          style={{
            color: colors.muted,
          }}
        >
          {seen}
        </Text>
      </View>
    </Card>
  )
}

const weights = [200, 400, 600, 800] as const

function Fonts() {
  const colors = useContext(Colors)

  return (
    <Card title="fonts" wide>
      {/* Font files in `assets` are loaded when the app starts, and named by their family. */}
      <Text
        style={{
          fontFamily: 'Allo Variable',
          fontSize: 40,
          fontWeight: 900,
          color: colors.brand,
        }}
      >
        Allo says hello
      </Text>
      <Text
        style={{
          fontFamily: 'Paper Mono',
          color: colors.muted,
        }}
      >
        $ react-gpui start --platform macos
      </Text>
      {/* A variable font is one file with every weight in it. */}
      {(['Allo Variable', 'Paper Mono'] as const).map((family) => (
        <View
          key={family}
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            columnGap: spacing.lg,
          }}
        >
          {weights.map((weight) => (
            <Text
              key={weight}
              style={{
                fontFamily: family,
                fontSize: 18,
                fontWeight: weight,
              }}
            >
              {family} {weight}
            </Text>
          ))}
        </View>
      ))}
    </Card>
  )
}

// Things CSS spells differently, or not at all: fills are made by functions, and text can be cut in the middle.
function Styles() {
  const colors = useContext(Colors)

  return (
    <Card title="styles" wide>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: spacing.md,
        }}
      >
        <View
          style={[
            swatch,
            {
              background: linearGradient(
                90,
                linearColorStop(colors.brand, 0),
                linearColorStop('#ec4899', 1),
                'oklab'
              ),
            },
          ]}
        />
        <View
          style={[
            swatch,
            {
              background: patternSlash(colors.muted, 2, 8),
            },
          ]}
        />
        <View
          style={[
            swatch,
            {
              background: checkerboard(colors.border, 8),
            },
          ]}
        />
        <View
          style={[
            swatch,
            {
              background: colors.background,
              boxShadow: [
                {
                  color: '#00000066',
                  offset: {
                    x: 0,
                    y: 2,
                  },
                  blurRadius: 8,
                  spreadRadius: 0,
                  inset: true,
                },
              ],
            },
          ]}
        />
        {/* The first square comes first in the tree, and its `deferred` paints it over the second. */}
        <View
          style={{
            flexDirection: 'row',
          }}
        >
          <View
            deferred={1}
            style={[
              swatch,
              {
                background: colors.brand,
              },
            ]}
          />
          <View
            style={[
              swatch,
              {
                marginLeft: -48,
                background: '#ec4899',
              },
            ]}
          />
        </View>
        <Text
          style={{
            underline: {
              color: '#ef4444',
              thickness: 2,
              wavy: true,
            },
          }}
        >
          wavy underline
        </Text>
        <Text
          style={{
            fontFeatureSettings: ['tnum'],
          }}
        >
          tabular 1111
        </Text>
        <Text
          style={{
            width: 190,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: {
              truncateMiddle: '…',
            },
          }}
        >
          A long line of text that is cut in the middle
        </Text>
      </View>
      <Sheet />
    </Card>
  )
}

function Home({ children }: { children: ReactNode }) {
  const { width, height } = useWindowSize()
  const colors = useContext(Colors)
  const page = useRef<ViewHandle>(null)
  const lights = useTrafficLights()
  // The title bar is as tall as the window's buttons and the room around them, where the
  // system puts buttons over the content, and of a height for the system where it does not.
  const bar: Style['paddingTop'] = lights
    ? lights.y * 2 + lights.height
    : {
        default: 40,
        macos: 28,
      }

  return (
    <View
      style={{
        width: '100%',
        height: '100%',
        gap: spacing.md,
        background: colors.background,
        color: colors.text,
        fontSize: 15,
        paddingTop: bar,
      }}
    >
      <View
        dragWindow
        style={{
          // A value for each system: the title is in the middle on macOS, and at the start
          // elsewhere, as those systems have it.
          paddingLeft: lights
            ? lights.x * 2 + lights.width
            : {
                default: 12,
                macos: 0,
              },
          height: bar,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          justifyContent: {
            default: 'flex-start',
            macos: 'center',
          },
          gap: 12,
          background: colors.surface,
        }}
      >
        {/* An imported image is bundled with the app. `src` also takes a URL, or a path. */}
        <Image
          src={logo}
          style={{
            width: 16,
            height: 16,
          }}
        />
        <Text
          style={{
            fontSize: 16,
            fontWeight: 700,
          }}
        >
          Hello from{' '}
          <Text
            style={{
              color: colors.brand,
            }}
          >
            React
          </Text>{' '}
          on GPUI
        </Text>
      </View>
      <Text
        style={{
          color: colors.muted,
          paddingX: 24,
        }}
      >
        {width} × {height} on {platform}. The cards sit side by side from the md
        breakpoint (768px) up.
      </Text>
      {/* A grid of one column, of two from 640px on, and of three from 768px on. */}
      <View
        style={{
          flex: 1,
          minHeight: 0,
        }}
      >
        <View
          ref={page}
          style={{
            overflowY: 'scroll',
            display: 'grid',
            gap: spacing.md,
            gridColumns: {
              default: 1,
              sm: 2,
              md: 3,
            },
            padding: spacing.lg,
          }}
        >
          {children}
        </View>
        <Bar target={page} />
      </View>
    </View>
  )
}

interface MenusProps {
  count: number
  onCount: (count: number) => void
  onStep: (step: number) => void
  onTheme: (theme: Theme | 'system') => void
  step: number
  theme: Theme
}

// The app's own menus; the app menu (Quit, Hide) and the Window menu come with every app.
// The menu bar is a component like any other, so it reads and changes the app's state.
function Menus({ theme, onTheme, count, onCount, step, onStep }: MenusProps) {
  return (
    <MenuBar
      items={[
        {
          label: 'Counter',
          items: [
            {
              label: 'Increase',
              meta: true,
              onClick: () => onCount(count + step),
              shortcut: 'up',
            },
            {
              label: 'Decrease',
              meta: true,
              onClick: () => onCount(count - step),
              shortcut: 'down',
            },
            {
              disabled: count === 0,
              label: 'Reset',
              meta: true,
              onClick: () => onCount(0),
              shortcut: '0',
            },
            'separator',
            // A submenu, holding a radio group: `checked` goes on whichever item matches the state.
            {
              label: 'Step',
              items: [1, 5, 10].map((value) => ({
                checked: step === value,
                label: `By ${value}`,
                onClick: () => onStep(value),
              })),
            },
          ],
        },
        {
          label: 'Theme',
          items: [
            {
              checked: theme === 'light',
              label: 'Light',
              onClick: () => onTheme('light'),
            },
            {
              checked: theme === 'dark',
              label: 'Dark',
              onClick: () => onTheme('dark'),
            },
            { label: 'Follow System', onClick: () => onTheme('system') },
          ],
        },
      ]}
    />
  )
}

function KitchenSink() {
  // The theme is the system's until the app chooses one, as in next-themes.
  const { theme, setTheme } = useTheme()
  const [count, setCount] = useState(0)
  const [step, setStep] = useState(1)

  return (
    <Colors value={themes[theme]}>
      <App quitMode="lastWindowClosed">
        <Menus
          count={count}
          onCount={setCount}
          onStep={setStep}
          onTheme={setTheme}
          step={step}
          theme={theme}
        />
        <Window
          height={960}
          minHeight={360}
          minWidth={360}
          title="react-gpui kitchen sink"
          titlebarTransparent
          trafficLights={{
            x: 16,
            y: 16,
          }}
          width={1100}
        >
          <Home>
            <Counter count={count} onCount={setCount} step={step} />
            <Clock />
            <Fetch />
            <Motion />
            <Actions />
            <Tooltips />
            <Popovers />
            <Overlays />
            <ContextMenus />
            <Icons />
            <Groups />
            <DragAndDrop />
            <Stored />
            <Scrolling />
            <Lists />
            <Scrollbars />
            <Styles />
            <Fields />
            <CodeEditor />
            <Choices />
            <Amounts />
            <Sections />
            <Docks />
            <Paged />
            <Pickers />
            <Selects />
            <Questions />
            <LayoutCards />
            <Toasts />
            <Trees />
            <Typed />
            <Answers />
            <Fonts />
            <Charts />
          </Home>
        </Window>
      </App>
    </Colors>
  )
}

render(<KitchenSink />)
