// atob and btoa. Hermes ships these natively in recent versions, so this only fills a gap.

import { globals } from "../host";

const chars =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

globals.btoa ??= (input: string) => {
  let out = "";

  for (let i = 0; i < input.length; i += 3) {
    const a = input.charCodeAt(i);
    const b = input.charCodeAt(i + 1);
    const c = input.charCodeAt(i + 2);

    if (a > 255 || b > 255 || c > 255) {
      throw new Error("btoa: character outside Latin-1");
    }

    out += chars[a >> 2] + chars[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < input.length ? chars[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < input.length ? chars[c & 63] : "=";
  }

  return out;
};

globals.atob ??= (input: string) => {
  const clean = String(input).replace(/[\s=]/gu, "");
  let out = "";
  let bits = 0;
  let buffer = 0;

  for (const char of clean) {
    const index = chars.indexOf(char);

    if (index < 0) {
      throw new Error("atob: invalid character");
    }

    buffer = (buffer << 6) | index;
    bits += 6;

    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buffer >> bits) & 255);
    }
  }

  return out;
};
