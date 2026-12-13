import type { ReactNode } from "react";
import { createContext } from "react";
import Reconciler from "react-reconciler";
import {
  DefaultEventPriority,
  DiscreteEventPriority,
  NoEventPriority,
} from "react-reconciler/constants";
import type { Application } from "./app";
import { windowApp } from "./app";
import { call, on } from "./host";
import { normalizeStyle } from "./style";

type Props = Record<string, unknown>;

interface Instance {
  /** Only on a window: what its ref and the handlers of events inside it receive. */
  app?: Application;
  id: number;
  parent?: Instance;
  props: Props;
  /** The last props sent to the host, serialised, so unchanged props are not sent again. */
  sent: string;
  type: string;
}

const ROOT = 0;

const instances = new Map<number, Instance>();
let nextId = 1;
let commands: unknown[][] = [];
let priority: number = NoEventPriority;
let dispatching = false;

/** Strips what the host cannot use: functions become a list of event names, styles are normalised. */
function hostProps(props: Props) {
  const out: Props = {};
  const events: string[] = [];

  for (const [key, prop] of Object.entries(props)) {
    if (key === "children" || key === "ref" || prop === undefined) {
      continue;
    }

    if (key === "style") {
      out.style = normalizeStyle(prop as never);
    } else if (typeof prop === "function") {
      events.push(key[2].toLowerCase() + key.slice(3));
    } else {
      out[key] = prop;
    }
  }

  out.events = events;

  return out;
}

function create(type: string, props: Props): Instance {
  const instance: Instance = { id: nextId, type, props, sent: "" };

  nextId += 1;

  instances.set(instance.id, instance);
  commands.push(["create", instance.id, type]);
  update(instance, props);

  return instance;
}

function update(instance: Instance, props: Props) {
  const next = hostProps(props);
  const sent = JSON.stringify(next);

  instance.props = props;

  if (sent === instance.sent) {
    return;
  }

  instance.sent = sent;
  commands.push(["props", instance.id, next]);
}

function attach(parent: Instance, child: Instance, before?: Instance) {
  child.parent = parent;
  commands.push(
    before
      ? ["insert", parent.id, child.id, before.id]
      : ["append", parent.id, child.id]
  );
}

function flush() {
  if (!commands.length) {
    return;
  }

  const batch = commands;

  commands = [];
  call("commit", batch);
}

// The host reports an event as { id, type, ...data }; the handler is the matching `on*` prop.
// A menu item is in no window, so the host names the one in front as `window` (0 when there is none).
on(
  "event",
  ({
    id,
    type,
    window: front,
    ...event
  }: {
    id: number;
    type: string;
    window?: number;
  }) => {
    const handler =
      instances.get(id)?.props[`on${type[0].toUpperCase()}${type.slice(1)}`];

    if (typeof handler !== "function") {
      return;
    }

    let window = instances.get(front ?? id);

    while (window && window.type !== "window") {
      window = window.parent;
    }

    // Updates made in an event handler render before the next frame, as in React DOM.
    dispatching = true;

    try {
      handler({ type, ...event }, window ? appOf(window) : noWindow);
    } finally {
      dispatching = false;
    }
  }
);

/** For a menu item chosen with no window open: its window actions do nothing but log. */
const noWindow = windowApp(0);

/** A window's app handle, made the first time it is asked for so that it stays the same object. */
function appOf(window: Instance) {
  window.app ??= windowApp(window.id);

  return window.app;
}

const noop = () => undefined;

const reconciler = Reconciler({
  supportsMutation: true,
  supportsPersistence: false,
  supportsHydration: false,
  supportsMicrotasks: true,
  isPrimaryRenderer: true,
  noTimeout: -1,
  rendererPackageName: "react-gpui",
  rendererVersion: "0.1.0",

  createInstance: (type: string, props: Props) => create(type, props),
  createTextInstance: (text: string) => {
    const instance = create("raw", {});

    commands.push(["text", instance.id, text]);

    return instance;
  },

  appendInitialChild: attach,
  appendChild: attach,
  appendChildToContainer: (_: unknown, child: Instance) =>
    commands.push(["append", ROOT, child.id]),
  insertBefore: attach,
  insertInContainerBefore: (_: unknown, child: Instance, before: Instance) =>
    commands.push(["insert", ROOT, child.id, before.id]),
  removeChild: (parent: Instance, child: Instance) =>
    commands.push(["remove", parent.id, child.id]),
  removeChildFromContainer: (_: unknown, child: Instance) =>
    commands.push(["remove", ROOT, child.id]),
  clearContainer: noop,

  commitUpdate: (
    instance: Instance,
    _type: string,
    _old: Props,
    props: Props
  ) => update(instance, props),
  commitTextUpdate: (instance: Instance, _old: string, text: string) =>
    commands.push(["text", instance.id, text]),
  detachDeletedInstance: (instance: Instance) => instances.delete(instance.id),

  hideInstance: (instance: Instance) =>
    commands.push(["hidden", instance.id, true]),
  hideTextInstance: (instance: Instance) =>
    commands.push(["hidden", instance.id, true]),
  unhideInstance: (instance: Instance) =>
    commands.push(["hidden", instance.id, false]),
  unhideTextInstance: (instance: Instance) =>
    commands.push(["hidden", instance.id, false]),
  resetTextContent: noop,
  commitMount: noop,

  finalizeInitialChildren: () => false,
  shouldSetTextContent: () => false,
  getRootHostContext: () => ({}),
  getChildHostContext: (context: unknown) => context,
  getPublicInstance: (instance: Instance) =>
    instance.type === "window" ? appOf(instance).window : instance,
  prepareForCommit: () => null,
  resetAfterCommit: flush,
  preparePortalMount: noop,

  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  scheduleMicrotask: queueMicrotask,

  getCurrentUpdatePriority: () => priority,
  setCurrentUpdatePriority: (next: number) => {
    priority = next;
  },
  resolveUpdatePriority: () =>
    priority || (dispatching ? DiscreteEventPriority : DefaultEventPriority),
  shouldAttemptEagerTransition: () => false,
  trackSchedulerEvent: noop,
  resolveEventType: () => null,
  resolveEventTimeStamp: () => -1.1,

  maySuspendCommit: () => false,
  maySuspendCommitOnUpdate: () => false,
  maySuspendCommitInSyncRender: () => false,
  preloadInstance: () => true,
  startSuspendingCommit: noop,
  suspendInstance: noop,
  waitForCommitToBeReady: () => null,
  requestPostPaintCallback: noop,

  NotPendingTransition: null,
  HostTransitionContext: createContext(null),
  resetFormInstance: noop,

  getInstanceFromNode: () => null,
  beforeActiveInstanceBlur: noop,
  afterActiveInstanceBlur: noop,
  prepareScopeUpdate: noop,
  getInstanceFromScope: () => null,
  // biome-ignore lint/suspicious/noExplicitAny: the host-config type lags the reconciler, and only this package's public API needs types
} as any);

const report = (kind: string) => (error: unknown) =>
  console.error(`${kind}:`, error);

let container: unknown;

/** Mounts the app. Call it once, with an `<App>` at the root. */
export function render(element: ReactNode) {
  container ??= reconciler.createContainer(
    {},
    1, // ConcurrentRoot
    null,
    false,
    null,
    "",
    report("Uncaught error"),
    report("Error"),
    report("Recoverable error"),
    noop,
    null
  );

  reconciler.updateContainer(element, container, null, null);
}
