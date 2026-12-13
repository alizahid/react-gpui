import "react-gpui/polyfills";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useState } from "react";
import type { Application, Color, Style } from "react-gpui";
import {
  App,
  Image,
  Menu,
  render,
  Text,
  useWindowSize,
  View,
  Window,
} from "react-gpui";

// A design system is plain data, and a theme is a choice between two sets of it.
const themes: Record<
  "dark" | "light",
  Record<
    "background" | "surface" | "border" | "text" | "muted" | "brand",
    Color
  >
> = {
  dark: {
    background: "#0f172a",
    surface: "#1e293b",
    border: "#334155",
    text: "#e2e8f0",
    muted: "#94a3b8",
    brand: "#6366f1",
  },
  light: {
    background: "#f1f5f9",
    surface: "#ffffff",
    border: "#cbd5e1",
    text: "#0f172a",
    muted: "#64748b",
    brand: "#6366f1",
  },
};

const spacing = { sm: 8, md: 16, lg: 24 };

type Theme = keyof typeof themes;

const Colors = createContext(themes.dark);

function Card({
  title,
  wide,
  children,
}: {
  title: string;
  /** Takes the whole row of the grid the cards are in. */
  wide?: boolean;
  children: ReactNode;
}) {
  const colors = useContext(Colors);

  return (
    <View
      style={{
        gap: spacing.md,
        padding: spacing.lg,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: { default: colors.border, ":hover": colors.brand },
        borderRadius: 12,
        gridColumn: wide ? "1 / -1" : "auto",
      }}
    >
      <Text style={{ color: colors.muted }}>{title}</Text>
      {children}
    </View>
  );
}

function Button({
  label,
  onPress,
}: {
  label: string;
  onPress: (app: Application) => void;
}) {
  const colors = useContext(Colors);

  return (
    <View
      // Every handler gets the app as its second argument, with the window the event came from.
      onClick={(_event, app) => onPress(app)}
      style={{
        paddingInline: spacing.md,
        paddingBlock: spacing.sm,
        borderRadius: 8,
        cursor: "pointer",
        backgroundColor: {
          default: colors.brand,
          ":hover": "#818cf8",
          ":active": "#4f46e5",
        },
      }}
    >
      <Text style={{ color: "white", fontWeight: 600 }}>{label}</Text>
    </View>
  );
}

// The count and step live in <Example>, because the Counter menu changes them too.
function Counter({
  count,
  step,
  onCount,
}: {
  count: number;
  step: number;
  onCount: (count: number) => void;
}) {
  return (
    <Card title={`Counter, in steps of ${step}`}>
      <Text style={{ fontSize: 40, fontWeight: "bold" }}>{count}</Text>
      <View style={{ flexDirection: "row", gap: spacing.sm }}>
        <Button label="−" onPress={() => onCount(count - step)} />
        <Button label="+" onPress={() => onCount(count + step)} />
      </View>
    </Card>
  );
}

function Clock() {
  const [seconds, setSeconds] = useState(0);
  const [id] = useState(() => crypto.randomUUID().slice(0, 8));
  const colors = useContext(Colors);

  useEffect(() => {
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000);

    return () => clearInterval(timer);
  }, []);

  return (
    <Card title="setInterval">
      <Text style={{ fontSize: 40, fontWeight: "bold" }}>{seconds}s</Text>
      <Text style={{ color: colors.muted }}>
        id <Text style={{ color: colors.text, fontStyle: "italic" }}>{id}</Text>{" "}
        from crypto
      </Text>
    </Card>
  );
}

function Fetch() {
  const [result, setResult] = useState("Nothing fetched yet");

  const load = async () => {
    setResult("Loading…");

    try {
      const response = await fetch("https://api.github.com/zen");

      setResult(`${response.status}: ${await response.text()}`);
    } catch (error) {
      setResult(String(error));
    }
  };

  return (
    <Card title="fetch">
      <Text>{result}</Text>
      <View style={{ flexDirection: "row" }}>
        <Button label="Fetch" onPress={load} />
      </View>
    </Card>
  );
}

function Actions() {
  const [pasted, setPasted] = useState("Nothing pasted yet");

  return (
    <Card title="app">
      <Text style={{ lineClamp: 2 }}>{pasted}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }}>
        <Button
          label="Copy time"
          onPress={(app) => app.clipboard.write(new Date().toISOString())}
        />
        <Button
          label="Paste"
          onPress={async (app) => setPasted(await app.clipboard.read())}
        />
        <Button label="Minimize" onPress={(app) => app.window.minimize()} />
        <Button label="Quit" onPress={(app) => app.quit()} />
      </View>
    </Card>
  );
}

const swatch: Style = { width: 96, height: 48, borderRadius: 8 };

const weights = [200, 400, 600, 800] as const;

function Fonts() {
  const colors = useContext(Colors);

  return (
    <Card title="fonts" wide>
      {/* Font files in `assets` are loaded when the app starts, and named by their family. */}
      <Text
        style={{
          fontFamily: "Allo Variable",
          fontSize: 40,
          fontWeight: 900,
          color: colors.brand,
        }}
      >
        Allo says hello
      </Text>
      <Text style={{ fontFamily: "Paper Mono", color: colors.muted }}>
        $ react-gpui start --platform macos
      </Text>
      {/* A variable font is one file with every weight in it. */}
      {(["Allo Variable", "Paper Mono"] as const).map((family) => (
        <View key={family} style={{ flexDirection: "row", gap: spacing.lg }}>
          {weights.map((weight) => (
            <Text
              key={weight}
              style={{ fontFamily: family, fontSize: 18, fontWeight: weight }}
            >
              {family} {weight}
            </Text>
          ))}
        </View>
      ))}
    </Card>
  );
}

// Things CSS spells differently, or not at all: fills are objects, and text can be cut in the middle.
function Styles() {
  const colors = useContext(Colors);

  return (
    <Card title="styles" wide>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: spacing.md,
        }}
      >
        <View
          style={[
            swatch,
            {
              backgroundImage: {
                type: "linear-gradient",
                colors: [colors.brand, "#ec4899"],
                angle: 90,
                colorSpace: "oklab",
              },
            },
          ]}
        />
        <View
          style={[
            swatch,
            { backgroundImage: { type: "slash", color: colors.muted } },
          ]}
        />
        <View
          style={[
            swatch,
            { backgroundImage: { type: "checkerboard", color: colors.border } },
          ]}
        />
        <View
          style={[
            swatch,
            {
              backgroundColor: colors.background,
              boxShadow: {
                color: "#00000066",
                blur: 8,
                offsetY: 2,
                inset: true,
              },
            },
          ]}
        />
        {/* The first square comes first in the tree, and its zIndex paints it over the second. */}
        <View style={{ flexDirection: "row" }}>
          <View
            style={[swatch, { backgroundColor: colors.brand, zIndex: 1 }]}
          />
          <View
            style={[swatch, { marginLeft: -48, backgroundColor: "#ec4899" }]}
          />
        </View>
        <Text
          style={{
            textDecorationLine: "underline",
            textDecorationStyle: "wavy",
            textDecorationColor: "#ef4444",
            textDecorationThickness: 2,
          }}
        >
          wavy underline
        </Text>
        <Text style={{ fontFeatureSettings: '"tnum"' }}>tabular 1111</Text>
        <Text
          style={{
            width: 190,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            textOverflowPosition: "middle",
          }}
        >
          A long line of text that is cut in the middle
        </Text>
      </View>
    </Card>
  );
}

function Home({ children }: { children: ReactNode }) {
  const { width, height } = useWindowSize();
  const colors = useContext(Colors);

  return (
    <View
      style={{
        width: "100%",
        height: "100%",
        overflowY: "scroll",
        gap: spacing.md,
        padding: spacing.lg,
        backgroundColor: colors.background,
        color: colors.text,
        fontSize: 15,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        {/* A relative path is a file in the `assets` directory, which the build bundles. */}
        <Image src="logo.svg" style={{ width: 32, height: 32 }} />
        <Text style={{ fontSize: 22, fontWeight: "bold" }}>
          Hello from <Text style={{ color: colors.brand }}>React</Text> on GPUI
        </Text>
      </View>
      <Text style={{ color: colors.muted }}>
        {width} × {height}. The cards sit side by side from the md breakpoint
        (768px) up.
      </Text>
      {/* A grid of one column, or four once the window is at least 768px wide. */}
      <View
        style={{
          display: "grid",
          gap: spacing.md,
          gridTemplateColumns: { default: 1, md: 4 },
        }}
      >
        {children}
      </View>
    </View>
  );
}

interface MenusProps {
  count: number;
  onCount: (count: number) => void;
  onStep: (step: number) => void;
  onTheme: (theme: Theme) => void;
  step: number;
  theme: Theme;
}

// The app's own menus; the app menu (Quit, Hide) and the Window menu come with every app.
// Menus are components like any other, so they read and change the app's state.
function Menus({ theme, onTheme, count, onCount, step, onStep }: MenusProps) {
  return (
    <Menu.Root>
      <Menu.Main label="Counter">
        <Menu.Item
          label="Increase"
          meta
          onClick={() => onCount(count + step)}
          shortcut="up"
        />
        <Menu.Item
          label="Decrease"
          meta
          onClick={() => onCount(count - step)}
          shortcut="down"
        />
        <Menu.Item
          disabled={count === 0}
          label="Reset"
          meta
          onClick={() => onCount(0)}
          shortcut="0"
        />
        <Menu.Separator />
        {/* A submenu, holding a radio group: `checked` goes on whichever item matches the state. */}
        <Menu.Sub label="Step">
          {[1, 5, 10].map((value) => (
            <Menu.Item
              checked={step === value}
              key={value}
              label={`By ${value}`}
              onClick={() => onStep(value)}
            />
          ))}
        </Menu.Sub>
      </Menu.Main>
      <Menu.Main label="Theme">
        <Menu.Item
          checked={theme === "light"}
          label="Light"
          onClick={() => onTheme("light")}
        />
        <Menu.Item
          checked={theme === "dark"}
          label="Dark"
          onClick={() => onTheme("dark")}
        />
      </Menu.Main>
    </Menu.Root>
  );
}

function Example() {
  const [theme, setTheme] = useState<Theme>("dark");
  const [count, setCount] = useState(0);
  const [step, setStep] = useState(1);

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
          height={860}
          minHeight={360}
          minWidth={360}
          title="react-gpui example"
          width={1100}
        >
          <Home>
            <Counter count={count} onCount={setCount} step={step} />
            <Clock />
            <Fetch />
            <Actions />
            <Styles />
            <Fonts />
          </Home>
        </Window>
      </App>
    </Colors>
  );
}

render(<Example />);
