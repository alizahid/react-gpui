// From expo 58.1.3 (MIT, see ../LICENSE). Changed in two places: `SharedObject` is the host's
// stand-in for Expo's, and a request's body goes to the host as React Native's XMLHttpRequest
// sends one, not as bytes read here.
import type { RequestBody } from '../../react-native/Libraries/Network/convertRequestBody';
import type { SharedObject } from './ExpoFetchModule';

export type NativeHeadersType = [string, string][];

export declare class NativeRequest extends SharedObject {
  public start(
    url: string,
    requestInit: NativeRequestInit,
    requestBody: RequestBody | null
  ): Promise<NativeResponse>;
  public cancel(): void;
}

export interface NativeRequestInit {
  credentials?: RequestCredentials; // same-origin is not supported
  headers?: NativeHeadersType;
  method?: string;
  redirect?: RequestRedirect;
}

export type NativeResponseEvents = {
  didReceiveResponseData(data: Uint8Array): void;
  didComplete(): void;
  didFailWithError(error: string): void;
  readyForJSFinalization(): void;
};

export declare class NativeResponse extends SharedObject<NativeResponseEvents> {
  get bodyUsed(): boolean;
  get _rawHeaders(): NativeHeadersType;
  get status(): number;
  get statusText(): string;
  get url(): string;
  get redirected(): boolean;
  startStreaming(): Promise<Uint8Array<ArrayBuffer> | null>;
  cancelStreaming(reason: string): void;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}
