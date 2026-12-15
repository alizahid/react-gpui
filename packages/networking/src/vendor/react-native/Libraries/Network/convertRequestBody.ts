/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @format
 */

'use strict';

import type {BlobData} from '../Blob/BlobTypes';
import type {FormDataPart} from './FormData';

import Blob from '../Blob/Blob';
import binaryToBase64 from '../Utilities/binaryToBase64';
import FormData from './FormData';

type URIRequestBody = Readonly<{
  uri: string,
  string?: string,
  blob?: BlobData,
  formData?: Array<FormDataPart>,
  base64?: string,
}>;

export type RequestBody =
  string | Blob | FormData | URIRequestBody | ArrayBuffer | ArrayBufferView;

type RequestBodyResult = Readonly<{
  string?: string,
  blob?: BlobData,
  formData?: Array<FormDataPart>,
  base64?: string,
  uri?: string,
}>;

function isArrayBufferView(body: unknown): body is ArrayBufferView {
  return ArrayBuffer.isView(body);
}

function isObjectRequestBody(body: unknown): body is RequestBodyResult {
  return body != null && typeof body === 'object';
}

function convertRequestBody(body: RequestBody | null | undefined): RequestBodyResult | null | undefined {
  if (typeof body === 'string') {
    return {string: body};
  }
  if (body instanceof Blob) {
    return {blob: body.data};
  }
  if (body instanceof FormData) {
    return {formData: body.getParts()};
  }
  if (body instanceof ArrayBuffer || isArrayBufferView(body)) {
    return {base64: binaryToBase64(body)};
  }
  if (isObjectRequestBody(body)) {
    return body;
  }
  return null;
}

export default convertRequestBody;
