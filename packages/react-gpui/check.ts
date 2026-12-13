// The package's self-check: `bun run test`. It runs in Bun, so it covers the logic, not the host.

import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "bun";
import { parseColor } from "./src/colors";
import { normalizeStyle } from "./src/style";

assert.equal(parseColor("transparent"), 0);
assert.equal(parseColor("white"), 0xff_ff_ff_ff);
assert.equal(parseColor("#fff"), 0xff_ff_ff_ff);
assert.equal(parseColor("#0f172a"), 0x0f_17_2a_ff);
assert.equal(parseColor("#0f172a80"), 0x0f_17_2a_80);
assert.equal(parseColor("rgb(255, 0, 0)"), 0xff_00_00_ff);
assert.equal(parseColor("rgba(0 0 255 / 50%)"), 0x00_00_ff_80);
assert.equal(parseColor("hsl(120, 100%, 50%)"), 0x00_ff_00_ff);
assert.equal(parseColor("hsl(-240, 100%, 50%)"), 0x00_ff_00_ff);

for (const bad of ["nope", "#12", "#ggg", "rgb(1, 2)"]) {
  assert.throws(() => parseColor(bad as never), /is not a colour/u);
}

// Conditions nest, and rules come out narrowest breakpoint first.
const rules = normalizeStyle({
  color: {
    default: "#fff",
    ":hover": "#000",
    md: { default: "#f00", ":hover": "#0f0" },
    "@media (min-width: 900px)": "#00f",
  },
} as never);

assert.deepEqual(
  rules.map((rule) => [rule.s, rule.w, rule.d.color]),
  [
    [undefined, undefined, 0xff_ff_ff_ff],
    ["hover", undefined, 0x00_00_00_ff],
    [undefined, 768, 0xff_00_00_ff],
    ["hover", 768, 0x00_ff_00_ff],
    [undefined, 900, 0x00_00_ff_ff],
  ]
);
// Values the host cannot parse itself arrive ready-made; a gradient is a value, not conditions.
const [converted] = normalizeStyle({
  backgroundImage: {
    default: { type: "linear-gradient", colors: ["#f00", "blue"], angle: 90 },
  },
  boxShadow: { color: "#000", blur: 4, inset: true },
  fontFamily: "Inter, 'Apple Color Emoji',\"Menlo\"",
  fontFeatureSettings: '"tnum", "liga" 0, "ss01" on, "kern" off, "cv01" 2',
});

assert.deepEqual(converted.d, {
  backgroundImage: {
    type: "linear-gradient",
    colors: [0xff_00_00_ff, 0x00_00_ff_ff],
    angle: 90,
  },
  boxShadow: [{ color: 0x00_00_00_ff, blur: 4, inset: true }],
  fontFamily: ["Inter", "Apple Color Emoji", "Menlo"],
  fontFeatureSettings: [
    ["tnum", 1],
    ["liga", 0],
    ["ss01", 1],
    ["kern", 0],
    ["cv01", 2],
  ],
});
assert.deepEqual(
  normalizeStyle({ backgroundImage: { type: "slash", color: "#fff" } })[0].d,
  { backgroundImage: { type: "slash", color: 0xff_ff_ff_ff } }
);
assert.deepEqual(
  normalizeStyle({ fontFeatureSettings: "normal" })[0].d.fontFeatureSettings,
  []
);
assert.throws(
  () => normalizeStyle({ fontFeatureSettings: "tnum" }),
  /is not a fontFeatureSettings value/u
);
assert.throws(
  () => normalizeStyle({ color: { nope: "#fff" } } as never),
  /unknown style condition "nope" on color/u
);

// The polyfills only fill gaps, so take Bun's own away before loading them.
// URL itself is parsed by the host, so it is not covered here.
for (const name of ["URL", "URLSearchParams", "Headers", "Response", "fetch"]) {
  Reflect.deleteProperty(globalThis, name);
}

await import("./src/polyfills/url");
await import("./src/polyfills/fetch");

const params = new URLSearchParams("?b=2&a=1&B=3&a=0");

params.sort();
assert.equal(params.toString(), "B=3&a=1&a=0&b=2");

const response = new Response("héllo", { status: 201 });

assert.equal(response.ok, true);
assert.equal(await response.text(), "héllo");
await assert.rejects(response.text(), /already been read/u);

// zIndex is a whole number or "auto", and cannot sit under a state.
assert.deepEqual(normalizeStyle({ zIndex: { default: 2, md: "auto" } }), [
  { s: undefined, w: undefined, d: { zIndex: 2 } },
  { s: undefined, w: 768, d: { zIndex: "auto" } },
]);
assert.throws(() => normalizeStyle({ zIndex: -1 }), /zIndex must be/u);
assert.throws(() => normalizeStyle({ zIndex: 1.5 }), /zIndex must be/u);
assert.throws(
  () => normalizeStyle({ zIndex: { default: 1, ":hover": 2 } }),
  /cannot depend on :hover/u
);

// The build command finds the entry in `src` or in the root, and bundles the assets beside it.
for (const folder of ["src", "."]) {
  const app = mkdtempSync(join(tmpdir(), "react-gpui-"));

  mkdirSync(join(app, folder, "assets"), { recursive: true });
  // The bundle loads react-gpui before the app, so the app must have it installed.
  mkdirSync(join(app, "node_modules"));
  symlinkSync(import.meta.dir, join(app, "node_modules/react-gpui"));
  writeFileSync(join(app, folder, "index.ts"), "globalThis.ran = true;");
  writeFileSync(join(app, folder, "assets", "logo.txt"), "logo");

  const build = spawnSync([
    "bun",
    join(import.meta.dir, "bin/react-gpui.ts"),
    "build",
    app,
  ]);

  assert.equal(build.exitCode, 0, build.stderr.toString());
  assert.match(readFileSync(join(app, "dist/index.js"), "utf8"), /ran = true/u);
  assert.equal(readFileSync(join(app, "dist/assets/logo.txt"), "utf8"), "logo");
  rmSync(app, { recursive: true });
}

const empty = mkdtempSync(join(tmpdir(), "react-gpui-"));

assert.equal(
  spawnSync(["bun", join(import.meta.dir, "bin/react-gpui.ts"), "build", empty])
    .exitCode,
  1
);
rmSync(empty, { recursive: true });

// `start` refuses a platform it does not know, and one this machine is not, before opening anything.
const other = process.platform === "linux" ? "windows" : "linux";

for (const [platform, code] of [
  ["beos", 2],
  [other, 1],
] as const) {
  const start = spawnSync([
    "bun",
    join(import.meta.dir, "bin/react-gpui.ts"),
    "start",
    join(import.meta.dir, "../../apps/example"),
    "--platform",
    platform,
  ]);

  assert.equal(start.exitCode, code, start.stderr.toString());
}

console.log("react-gpui: all checks passed");
