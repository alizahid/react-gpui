import type { Application, StyleProp } from '@react-gpui/core'
import { requireNativeComponent, View } from '@react-gpui/core'
import type { ReactNode } from 'react'
import type { Handler } from './control'
import type { SelectableProps } from './selectable-text'

export interface MarkdownLinkEvent {
  /** Where the link goes, as the text has it. */
  href: string
  type: 'linkClick'
}

export interface MarkdownTaskEvent {
  /** Whether the task is to be done now. */
  checked: boolean
  type: 'taskToggle'
  /** The whole text with that box ticked, or not. */
  value: string
}

export interface HtmlProps extends SelectableProps {
  /** A quote, and all that is in it. */
  blockquoteStyle?: StyleProp
  /** Code on a line of its own, or on many. */
  codeBlockStyle?: StyleProp
  /** Code in a line of text. */
  codeStyle?: StyleProp
  heading1Style?: StyleProp
  heading2Style?: StyleProp
  heading3Style?: StyleProp
  heading4Style?: StyleProp
  heading5Style?: StyleProp
  heading6Style?: StyleProp
  /** Of a link only `color` applies. */
  linkStyle?: StyleProp
  /** The dot or the number of an item. Its `color` is also that of the box of an open task. */
  listMarkerStyle?: StyleProp
  /**
   * When a link is pressed. With it the link opens only if this opens it. Without it a link to the
   * web opens in the browser and one to an address in the mail app, and any other does nothing.
   */
  onLinkClick?: (event: MarkdownLinkEvent, app: Application) => void
  /**
   * The box, and the text in it. A paragraph has no style of its own: it looks as this says, and
   * `gap` is the room between one block and the next.
   */
  style?: StyleProp
  /** Each cell. Its `borderColor` is also the colour of the lines between them. */
  tableCellStyle?: StyleProp
  /** The first row of a table. */
  tableHeadStyle?: StyleProp
  /** The box around a table. */
  tableStyle?: StyleProp
  /** The text. */
  value: string
}

export interface MarkdownProps extends HtmlProps {
  /** An image. */
  imageStyle?: StyleProp
  /**
   * When the box of a task is pressed. The text is the app's: the box changes once this stores the
   * new one.
   */
  onTaskToggle?: (event: MarkdownTaskEvent, app: Application) => void
  /** The line between two parts of the text, whose `background` and `height` it takes. */
  ruleStyle?: StyleProp
  /** The text. When more is added to its end, what was there is not read again. */
  value: string
}

type NativeProps = SelectableProps & {
  children: ReactNode
  onLinkClick: Handler<MarkdownLinkEvent>
  onTaskToggle?: Handler<MarkdownTaskEvent>
}

const NativeHtml = requireNativeComponent<NativeProps>('ui.html')
const NativeMarkdown = requireNativeComponent<NativeProps>('ui.markdown')

/** What a link that nobody follows is let open. */
const OPENS = /^(?:https?|mailto):/iu

/** Only for its style, which the document reads: it is not drawn. */
const Part = View as (props: { part: string; style: StyleProp }) => ReactNode

/** The props a document has as an element, and what is in it: its text, and its other styles. */
function document({ onLinkClick, value, ...props }: MarkdownProps) {
  const rest: Record<string, unknown> = {}
  const parts: ReactNode[] = []

  for (const [name, prop] of Object.entries(props)) {
    const part = name.endsWith('Style') && name.slice(0, -'Style'.length)

    if (part) {
      parts.push(<Part key={part} part={part} style={prop as StyleProp} />)
    } else {
      rest[name] = prop
    }
  }

  return {
    ...(rest as SelectableProps),
    children: [value, ...parts],
    onLinkClick: (event: MarkdownLinkEvent, app: Application) => {
      if (onLinkClick) {
        onLinkClick(event, app)
      } else if (OPENS.test(event.href)) {
        // Whoever wrote the text may not be who wrote the app, and a `file:` can be a program.
        app.openUrl(event.href)
      }
    },
  }
}

/**
 * Markdown, drawn as a document: GitHub's, with tables, tasks, footnotes and HTML. It can be
 * selected with the mouse and copied.
 */
export function Markdown(props: MarkdownProps) {
  return <NativeMarkdown {...document(props)} />
}

/** The same for HTML: its text and what it means. Its CSS is not used and its scripts do not run. */
export function Html(props: HtmlProps) {
  return <NativeHtml {...document(props)} />
}
