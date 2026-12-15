// From expo 58.1.3 (MIT, see ../LICENSE). `normalizeBodyInitAsync` is not Expo's: see there.
import type { RequestBody } from '../../react-native/Libraries/Network/convertRequestBody';
import type { NativeHeadersType } from './NativeRequest';

/**
 * convert a ReadableStream to a Uint8Array
 */
export async function convertReadableStreamToUint8ArrayAsync(
  stream: ReadableStream<Uint8Array>
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  // Read all chunks from the stream
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    totalLength += value.length;
  }

  // Concatenate all chunks into a single Uint8Array
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }

  return result;
}

/**
 * Not Expo's, which reads every body into bytes here. A body goes to the host as React Native's
 * XMLHttpRequest sends one, so a blob stays where the host keeps it and a file is sent from
 * disk. Only a stream is read here, as Expo reads one. What a body says it is, where nothing
 * else does, is what the web says of it.
 */
export async function normalizeBodyInitAsync(body: BodyInit | ReadableStream<Uint8Array> | null | undefined): Promise<{
  body: RequestBody | null;
  defaultHeaders?: NativeHeadersType;
  overriddenHeaders?: NativeHeadersType;
}> {
  if (body == null) {
    return { body: null };
  }

  if (typeof body === 'string') {
    return { body, defaultHeaders: [['Content-Type', 'text/plain;charset=UTF-8']] };
  }

  if (body instanceof URLSearchParams) {
    return {
      body: body.toString(),
      defaultHeaders: [['Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8']],
    };
  }

  if (body instanceof ReadableStream) {
    return { body: await convertReadableStreamToUint8ArrayAsync(body) };
  }

  if (body instanceof Blob && body.type) {
    return { body, defaultHeaders: [['Content-Type', body.type]] };
  }

  return { body: body as RequestBody };
}

/**
 * Normalize a HeadersInit object to an array of key-value tuple for NativeRequest.
 */
export function normalizeHeadersInit(headers: HeadersInit | null | undefined): NativeHeadersType {
  if (headers == null) {
    return [];
  }
  if (Array.isArray(headers)) {
    return headers;
  }
  if (headers instanceof Headers) {
    const results: [string, string][] = [];
    headers.forEach((value: any, key: any) => {
      results.push([key, value]);
    });
    return results;
  }
  return Object.entries(headers);
}

/**
 * Create a new header array by overriding the existing headers with new headers (by header key).
 */
export function overrideHeaders(
  headers: NativeHeadersType,
  newHeaders: NativeHeadersType
): NativeHeadersType {
  const newKeySet = new Set(newHeaders.map(([key]) => key.toLocaleLowerCase()));
  const result: NativeHeadersType = [];
  for (const [key, value] of headers) {
    if (!newKeySet.has(key.toLocaleLowerCase())) {
      result.push([key, value]);
    }
  }
  for (const [key, value] of newHeaders) {
    result.push([key, value]);
  }
  return result;
}

/** Normalizes known HTTP methods to uppercase */
export function normalizeMethod(method: string): string {
  const normalized = method.toUpperCase();
  switch (method.toUpperCase()) {
    case 'DELETE':
    case 'GET':
    case 'HEAD':
    case 'OPTIONS':
    case 'POST':
    case 'PUT':
      return normalized;
    default:
      return method;
  }
}
