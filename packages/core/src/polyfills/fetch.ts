// fetch, Headers and Response. The request itself is made by the host.
// ponytail: bodies are buffered whole and cross the bridge as base64; no streaming and no Request class.
// ponytail: aborting rejects the promise but does not cancel the request in the host.

import { call, globals, on } from "../host";

type Result =
  | { id: number; error: string }
  | {
      id: number;
      error?: undefined;
      url: string;
      status: number;
      statusText: string;
      headers: [string, string][];
      body: string;
    };

class Headers {
  readonly #map = new Map<string, string>();

  constructor(init?: HeadersInit) {
    if (!init) {
      return;
    }

    const entries =
      init instanceof Headers || Symbol.iterator in init
        ? init
        : Object.entries(init);

    for (const [name, value] of entries as Iterable<[string, string]>) {
      this.append(name, value);
    }
  }

  append(name: string, value: string) {
    const key = name.toLowerCase();
    const current = this.#map.get(key);

    this.#map.set(
      key,
      current === undefined ? String(value) : `${current}, ${value}`
    );
  }

  set(name: string, value: string) {
    this.#map.set(name.toLowerCase(), String(value));
  }

  get(name: string) {
    return this.#map.get(name.toLowerCase()) ?? null;
  }

  has(name: string) {
    return this.#map.has(name.toLowerCase());
  }

  delete(name: string) {
    this.#map.delete(name.toLowerCase());
  }

  forEach(callback: (value: string, name: string, parent: Headers) => void) {
    for (const [name, value] of this.#map) {
      callback(value, name, this);
    }
  }

  keys() {
    return this.#map.keys();
  }

  values() {
    return this.#map.values();
  }

  entries() {
    return this.#map.entries();
  }

  [Symbol.iterator]() {
    return this.#map.entries();
  }
}

const toBase64 = (bytes: Uint8Array) => {
  let binary = "";

  for (let i = 0; i < bytes.length; i += 0x80_00) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x80_00));
  }

  return btoa(binary);
};

const fromBase64 = (input: string) =>
  Uint8Array.from(atob(input), (char) => char.charCodeAt(0));

class Response {
  readonly headers: Headers;
  readonly status: number;
  readonly statusText: string;
  readonly url: string;
  bodyUsed = false;
  readonly #bytes: Uint8Array;

  constructor(
    body?: BodyInit | null,
    init: {
      status?: number;
      statusText?: string;
      headers?: HeadersInit;
      url?: string;
    } = {}
  ) {
    this.#bytes = bytesOf(body) ?? new Uint8Array(0);
    this.status = init.status ?? 200;
    this.statusText = init.statusText ?? "";
    this.headers = new Headers(init.headers);
    this.url = init.url ?? "";
  }

  get ok() {
    return this.status >= 200 && this.status < 300;
  }

  /** Reads the body once; a second read rejects, as on the web. */
  #read<T>(decode: (bytes: Uint8Array) => T): Promise<T> {
    return new Promise((resolve) => {
      if (this.bodyUsed) {
        throw new TypeError("Body has already been read");
      }

      this.bodyUsed = true;
      resolve(decode(this.#bytes));
    });
  }

  arrayBuffer() {
    return this.#read((bytes) => bytes.slice().buffer);
  }

  bytes() {
    return this.#read((bytes) => bytes.slice());
  }

  text() {
    return this.#read((bytes) => new TextDecoder().decode(bytes));
  }

  async json() {
    return JSON.parse(await this.text());
  }

  clone() {
    return new Response(this.#bytes, this);
  }
}

function bytesOf(body?: BodyInit | null): Uint8Array | undefined {
  if (body === undefined || body === null) {
    return undefined;
  }
  if (typeof body === "string") {
    return new TextEncoder().encode(body);
  }
  if (body instanceof ArrayBuffer) {
    return new Uint8Array(body);
  }
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  }

  return new TextEncoder().encode(String(body));
}

const pending = new Map<
  number,
  { resolve: (response: Response) => void; reject: (error: unknown) => void }
>();
let nextId = 1;

on("fetch", (result: Result) => {
  const request = pending.get(result.id);

  if (!request) {
    return;
  }

  pending.delete(result.id);

  if (result.error === undefined) {
    request.resolve(new Response(fromBase64(result.body), result));
  } else {
    request.reject(new TypeError(`fetch failed: ${result.error}`));
  }
});

function fetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const id = nextId;

    nextId += 1;
    const headers = new Headers(init.headers);
    const body = bytesOf(init.body);
    const aborted = () => {
      pending.delete(id);
      reject(init.signal?.reason ?? new Error("The operation was aborted"));
    };

    if (init.signal?.aborted) {
      return aborted();
    }

    init.signal?.addEventListener("abort", aborted);

    if (typeof init.body === "string" && !headers.has("content-type")) {
      headers.set("content-type", "text/plain;charset=UTF-8");
    }

    if (
      init.body instanceof globals.URLSearchParams &&
      !headers.has("content-type")
    ) {
      headers.set(
        "content-type",
        "application/x-www-form-urlencoded;charset=UTF-8"
      );
    }

    pending.set(id, { resolve, reject });

    call("fetch", {
      id,
      url: String(input),
      method: (init.method ?? "GET").toUpperCase(),
      headers: [...headers],
      body: body && toBase64(body),
    });
  });
}

globals.Headers ??= Headers;
globals.Response ??= Response;
globals.fetch ??= fetch;
