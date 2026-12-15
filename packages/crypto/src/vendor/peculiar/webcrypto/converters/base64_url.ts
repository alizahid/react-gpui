// From @peculiar/webcrypto 2.0.0 (MIT, see ../../LICENSE), changed to ask the host where it called Node.
import type { IJsonConverter } from "@peculiar/json-schema";
import { convert } from "@peculiar/utils";

export const JsonBase64UrlConverter: IJsonConverter<Uint8Array, string> = {
  fromJSON: (value: string) => new Uint8Array(convert.decode("base64url", value)),
  toJSON: (value: Uint8Array) => convert.encode("base64url", value),
};
