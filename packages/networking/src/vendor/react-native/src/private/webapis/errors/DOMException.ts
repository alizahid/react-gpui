/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @format
 */

/**
 * This module implements the `DOMException` interface from WebIDL.
 * See https://webidl.spec.whatwg.org/#idl-DOMException.
 */

// flowlint unsafe-getters-setters:off

import {setPlatformObject} from '../webidl/PlatformObjects';

const ERROR_NAME_TO_ERROR_CODE_MAP: {[key: string]: number} = {
  IndexSizeError: 1,
  HierarchyRequestError: 3,
  WrongDocumentError: 4,
  InvalidCharacterError: 5,
  NoModificationAllowedError: 7,
  NotFoundError: 8,
  NotSupportedError: 9,
  InUseAttributeError: 10,
  InvalidStateError: 11,
  SyntaxError: 12,
  InvalidModificationError: 13,
  NamespaceError: 14,
  InvalidAccessError: 15,
  TypeMismatchError: 17,
  SecurityError: 18,
  NetworkError: 19,
  AbortError: 20,
  URLMismatchError: 21,
  QuotaExceededError: 22,
  TimeoutError: 23,
  InvalidNodeTypeError: 24,
  DataCloneError: 25,
};

const ERROR_CODES: {[key: string]: number} = {
  INDEX_SIZE_ERR: 1,
  DOMSTRING_SIZE_ERR: 2,
  HIERARCHY_REQUEST_ERR: 3,
  WRONG_DOCUMENT_ERR: 4,
  INVALID_CHARACTER_ERR: 5,
  NO_DATA_ALLOWED_ERR: 6,
  NO_MODIFICATION_ALLOWED_ERR: 7,
  NOT_FOUND_ERR: 8,
  NOT_SUPPORTED_ERR: 9,
  INUSE_ATTRIBUTE_ERR: 10,
  INVALID_STATE_ERR: 11,
  SYNTAX_ERR: 12,
  INVALID_MODIFICATION_ERR: 13,
  NAMESPACE_ERR: 14,
  INVALID_ACCESS_ERR: 15,
  VALIDATION_ERR: 16,
  TYPE_MISMATCH_ERR: 17,
  SECURITY_ERR: 18,
  NETWORK_ERR: 19,
  ABORT_ERR: 20,
  URL_MISMATCH_ERR: 21,
  QUOTA_EXCEEDED_ERR: 22,
  TIMEOUT_ERR: 23,
  INVALID_NODE_TYPE_ERR: 24,
  DATA_CLONE_ERR: 25,
};

/* eslint-disable @react-native/monorepo/require-extends-error */
// $FlowExpectedError[incompatible-variance] name is writable in Error but not in DOMException, but this is how it works on Web.
export default class DOMException extends Error {
  declare static readonly INDEX_SIZE_ERR: 1;
  declare static readonly DOMSTRING_SIZE_ERR: 2;
  declare static readonly HIERARCHY_REQUEST_ERR: 3;
  declare static readonly WRONG_DOCUMENT_ERR: 4;
  declare static readonly INVALID_CHARACTER_ERR: 5;
  declare static readonly NO_DATA_ALLOWED_ERR: 6;
  declare static readonly NO_MODIFICATION_ALLOWED_ERR: 7;
  declare static readonly NOT_FOUND_ERR: 8;
  declare static readonly NOT_SUPPORTED_ERR: 9;
  declare static readonly INUSE_ATTRIBUTE_ERR: 10;
  declare static readonly INVALID_STATE_ERR: 11;
  declare static readonly SYNTAX_ERR: 12;
  declare static readonly INVALID_MODIFICATION_ERR: 13;
  declare static readonly NAMESPACE_ERR: 14;
  declare static readonly INVALID_ACCESS_ERR: 15;
  declare static readonly VALIDATION_ERR: 16;
  declare static readonly TYPE_MISMATCH_ERR: 17;
  declare static readonly SECURITY_ERR: 18;
  declare static readonly NETWORK_ERR: 19;
  declare static readonly ABORT_ERR: 20;
  declare static readonly URL_MISMATCH_ERR: 21;
  declare static readonly QUOTA_EXCEEDED_ERR: 22;
  declare static readonly TIMEOUT_ERR: 23;
  declare static readonly INVALID_NODE_TYPE_ERR: 24;
  declare static readonly DATA_CLONE_ERR: 25;

  declare readonly INDEX_SIZE_ERR: 1;
  declare readonly DOMSTRING_SIZE_ERR: 2;
  declare readonly HIERARCHY_REQUEST_ERR: 3;
  declare readonly WRONG_DOCUMENT_ERR: 4;
  declare readonly INVALID_CHARACTER_ERR: 5;
  declare readonly NO_DATA_ALLOWED_ERR: 6;
  declare readonly NO_MODIFICATION_ALLOWED_ERR: 7;
  declare readonly NOT_FOUND_ERR: 8;
  declare readonly NOT_SUPPORTED_ERR: 9;
  declare readonly INUSE_ATTRIBUTE_ERR: 10;
  declare readonly INVALID_STATE_ERR: 11;
  declare readonly SYNTAX_ERR: 12;
  declare readonly INVALID_MODIFICATION_ERR: 13;
  declare readonly NAMESPACE_ERR: 14;
  declare readonly INVALID_ACCESS_ERR: 15;
  declare readonly VALIDATION_ERR: 16;
  declare readonly TYPE_MISMATCH_ERR: 17;
  declare readonly SECURITY_ERR: 18;
  declare readonly NETWORK_ERR: 19;
  declare readonly ABORT_ERR: 20;
  declare readonly URL_MISMATCH_ERR: 21;
  declare readonly QUOTA_EXCEEDED_ERR: 22;
  declare readonly TIMEOUT_ERR: 23;
  declare readonly INVALID_NODE_TYPE_ERR: 24;
  declare readonly DATA_CLONE_ERR: 25;

  #name: string;
  #code: number;

  constructor(message?: string, name?: string) {
    super(message);

    if (typeof name === 'undefined') {
      this.#name = 'Error';
      this.#code = 0;
    } else {
      this.#name = String(name);
      this.#code = ERROR_NAME_TO_ERROR_CODE_MAP[this.name] ?? 0;
    }
  }

  get name(): string {
    return this.#name;
  }

  get code(): number {
    return this.#code;
  }
}

for (const code in ERROR_CODES) {
  Object.defineProperty(DOMException, code, {
    enumerable: true,
    value: ERROR_CODES[code],
  });

  Object.defineProperty(DOMException.prototype, code, {
    enumerable: true,
    value: ERROR_CODES[code],
  });
}

setPlatformObject(DOMException, {
  clone: exception => new DOMException(exception.message, exception.name),
});
