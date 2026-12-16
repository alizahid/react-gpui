// `bun check.ts` checks the JavaScript half against a stand-in for the Rust one.

import assert from 'node:assert/strict'

// Bun's own crypto.subtle, kept to do the host's part of ours and to check ours against.
const bun = crypto.subtle

// The polyfills only fill gaps, so take Bun's own away before loading them.
Reflect.deleteProperty(globalThis, 'crypto')

// The cryptography the host does for crypto.subtle, done here by Bun's: the same operations,
// with bytes as base64 and keys as PKCS #8, SubjectPublicKeyInfo or bare.
type Crypt = Record<string, string> & {
  decrypt?: boolean
  iterations: number
  length: number
  modulusLength: number
  saltLength?: number
  tagLength?: number
}

const un = (text?: string) => Uint8Array.fromBase64(text ?? '')
const to = (bytes: ArrayBuffer) => new Uint8Array(bytes).toBase64()
const curves: Record<string, number> = {
  'P-256': 256,
  'P-384': 384,
  'P-521': 528,
  X25519: 256,
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one branch for each thing the host does
async function crypt(sent: Crypt): Promise<unknown> {
  const { data, hash, key, name, namedCurve, op } = sent
  // A key that others are derived from may not be one that can be taken out.
  const secret = (algorithm: string | object, usages: string[]) =>
    bun.importKey(
      'raw',
      un(key),
      algorithm,
      usages[0] !== 'deriveBits',
      usages as never
    )

  if (op === 'digest') {
    return to(await bun.digest(hash, un(data)))
  }

  if (op === 'hmac') {
    const made = await secret(
      {
        hash,
        name: 'HMAC',
      },
      ['sign', 'verify']
    )

    return sent.signature
      ? bun.verify('HMAC', made, un(sent.signature), un(data))
      : to(await bun.sign('HMAC', made, un(data)))
  }

  if (op === 'aes' && sent.mode === 'KW') {
    const kek = await secret('AES-KW', ['wrapKey', 'unwrapKey'])
    const carried = {
      hash: 'SHA-256',
      name: 'HMAC',
    }
    const inner = sent.decrypt
      ? await bun.unwrapKey('raw', un(data), kek, 'AES-KW', carried, true, [
          'sign',
        ])
      : await bun.importKey('raw', un(data), carried, true, ['sign'])

    return to(
      sent.decrypt
        ? await bun.exportKey('raw', inner)
        : await bun.wrapKey('raw', inner, kek, 'AES-KW')
    )
  }

  if (op === 'aes') {
    const how = {
      additionalData: un(sent.aad),
      counter: un(sent.iv),
      iv: un(sent.iv),
      length: sent.length,
      name: `AES-${sent.mode}`,
      tagLength: sent.tagLength ?? 128,
    }
    const made = await secret(how.name, ['encrypt', 'decrypt'])

    return to(
      await (sent.decrypt
        ? bun.decrypt(how, made, un(data))
        : bun.encrypt(how, made, un(data)))
    )
  }

  if (op === 'pbkdf2' || op === 'hkdf') {
    const how = {
      hash,
      info: un(sent.info),
      iterations: sent.iterations,
      name: op.toUpperCase(),
      salt: un(sent.salt),
    }

    return to(
      await bun.deriveBits(
        how,
        await secret(how.name, ['deriveBits']),
        sent.length * 8
      )
    )
  }

  if (op === 'generate') {
    const how =
      sent.type === 'RSA'
        ? {
            hash: 'SHA-256',
            modulusLength: sent.modulusLength,
            name: 'RSA-PSS',
            publicExponent: un(sent.publicExponent),
          }
        : {
            name: sent.type === 'EC' ? 'ECDSA' : sent.type,
            namedCurve,
          }
    const made = (await bun.generateKey(
      how,
      true,
      sent.type === 'X25519' ? ['deriveBits'] : ['sign', 'verify']
    )) as CryptoKeyPair

    return {
      pkcs8: to(await bun.exportKey('pkcs8', made.privateKey)),
      spki: to(await bun.exportKey('spki', made.publicKey)),
    }
  }

  if (op === 'public') {
    const how = {
      name: sent.type,
    }
    const { x } = await bun.exportKey(
      'jwk',
      await bun.importKey('pkcs8', un(key), how, true, [
        sent.type === 'X25519' ? 'deriveBits' : 'sign',
      ])
    )

    return to(
      await bun.exportKey(
        'spki',
        await bun.importKey(
          'jwk',
          {
            crv: sent.type,
            kty: 'OKP',
            x,
          },
          how,
          true,
          sent.type === 'X25519' ? [] : ['verify']
        )
      )
    )
  }

  if (op === 'derive') {
    const how = {
      name: namedCurve === 'X25519' ? 'X25519' : 'ECDH',
      namedCurve,
    }

    return to(
      await bun.deriveBits(
        {
          ...how,
          public: await bun.importKey('spki', un(sent.public), how, true, []),
        },
        await bun.importKey('pkcs8', un(key), how, true, ['deriveBits']),
        curves[namedCurve] ?? 0
      )
    )
  }

  // What is left has a pair of keys: to sign and verify, or to encrypt and decrypt.
  const how = {
    hash,
    label: sent.label ? un(sent.label) : undefined,
    name: op === 'oaep' ? 'RSA-OAEP' : name,
    namedCurve,
    saltLength: sent.saltLength,
  }
  const mine = op === 'sign' || sent.decrypt === true
  const use = {
    oaep: mine ? 'decrypt' : 'encrypt',
    sign: 'sign',
    verify: 'verify',
  }[op as 'sign']
  const made = await bun.importKey(
    mine ? 'pkcs8' : 'spki',
    un(key),
    how,
    true,
    [use as never]
  )

  if (op === 'verify') {
    return bun.verify(how, made, un(sent.signature), un(data))
  }

  return to(await bun[use as 'sign'](how, made, un(data)))
}

const answered = (answer: object) =>
  (
    globalThis as unknown as {
      __dispatch: (kind: string, payload: string) => void
    }
  ).__dispatch('native', JSON.stringify(answer))

// A call reaches the host as `native`, with the module and what to do. Random bytes are
// core's to ask for, and are the same every time here.
Object.assign(globalThis, {
  __host(op: string, payload?: string) {
    const sent = payload === undefined ? undefined : JSON.parse(payload)

    if (op === 'random') {
      return JSON.stringify(new Array(sent).fill(7))
    }

    if (op === 'native' && sent.module === 'crypto') {
      crypt(sent.payload).then(
        (value) =>
          answered({
            id: sent.id,
            value,
          }),
        (error) =>
          answered({
            error: String(error),
            id: sent.id,
          })
      )
    }
  },
})

// `crypto` itself is core's, which an app has before the package loads.
await import('../core/src/polyfills/crypto')
await import('./src/setup')

// crypto.subtle is Peculiar's, with the host doing the cryptography. The host here is Bun's
// own crypto.subtle, so what is checked is what Peculiar's code does around it: keys in and out
// of every form, and that each end reads what the other wrote.
// biome-ignore-start lint/performance/noAwaitInLoops: one key at a time, so a failure says which
{
  const { subtle } = crypto
  const data = new TextEncoder().encode('héllo')
  const same = (ours: ArrayBuffer, theirs: ArrayBuffer) =>
    assert.equal(
      new Uint8Array(ours).toBase64(),
      new Uint8Array(theirs).toBase64()
    )

  same(await subtle.digest('SHA-256', data), await bun.digest('SHA-256', data))

  // A secret key: made here, read there from its JWK, and what one seals the other opens.
  const sealing = await subtle.generateKey(
    {
      length: 256,
      name: 'AES-GCM',
    },
    true,
    ['encrypt', 'decrypt']
  )
  const sealingJwk = await subtle.exportKey('jwk', sealing)
  const iv = new Uint8Array(12).fill(1)
  const gcm = {
    additionalData: data,
    iv,
    name: 'AES-GCM',
  }

  assert.deepEqual(
    [sealingJwk.kty, sealingJwk.alg, sealingJwk.ext, sealingJwk.key_ops],
    ['oct', 'A256GCM', true, ['encrypt', 'decrypt']]
  )
  same(
    await bun.decrypt(
      gcm,
      await bun.importKey('jwk', sealingJwk, 'AES-GCM', true, ['decrypt']),
      await subtle.encrypt(gcm, sealing, data)
    ),
    data.buffer
  )
  same(
    await subtle.decrypt(
      {
        iv: new Uint8Array(16),
        name: 'AES-CBC',
      },
      await subtle.importKey('raw', new Uint8Array(16), 'AES-CBC', false, [
        'decrypt',
      ]),
      await bun.encrypt(
        {
          iv: new Uint8Array(16),
          name: 'AES-CBC',
        },
        await bun.importKey('raw', new Uint8Array(16), 'AES-CBC', false, [
          'encrypt',
        ]),
        data
      )
    ),
    data.buffer
  )

  const hmac = await subtle.importKey(
    'jwk',
    {
      alg: 'HS256',
      k: 'c2VjcmV0',
      kty: 'oct',
    },
    {
      hash: 'SHA-256',
      name: 'HMAC',
    },
    true,
    ['sign', 'verify']
  )
  const theirHmac = await bun.importKey(
    'raw',
    new TextEncoder().encode('secret'),
    {
      hash: 'SHA-256',
      name: 'HMAC',
    },
    true,
    ['sign', 'verify']
  )

  same(
    await subtle.sign('HMAC', hmac, data),
    await bun.sign('HMAC', theirHmac, data)
  )
  assert.equal(
    await subtle.verify(
      'HMAC',
      hmac,
      await bun.sign('HMAC', theirHmac, data),
      data
    ),
    true
  )
  same(
    await subtle.exportKey('raw', hmac),
    await bun.exportKey('raw', theirHmac)
  )

  // Keys in pairs. Each is made here and read there, and made there and read here, in every
  // form it has, and each end checks what the other signed.
  for (const how of [
    {
      hash: 'SHA-256',
      name: 'ECDSA',
      namedCurve: 'P-256',
    },
    {
      hash: 'SHA-384',
      name: 'ECDSA',
      namedCurve: 'P-384',
    },
    {
      name: 'Ed25519',
    },
    {
      hash: 'SHA-256',
      modulusLength: 2048,
      name: 'RSASSA-PKCS1-v1_5',
      publicExponent: Uint8Array.of(1, 0, 1),
    },
    {
      hash: 'SHA-256',
      modulusLength: 2048,
      name: 'RSA-PSS',
      publicExponent: Uint8Array.of(1, 0, 1),
      saltLength: 32,
    },
  ]) {
    const forms: [KeyFormat, 'privateKey' | 'publicKey'][] = [
      ['jwk', 'privateKey'],
      ['jwk', 'publicKey'],
      ['pkcs8', 'privateKey'],
      ['spki', 'publicKey'],
    ]

    if (how.name === 'ECDSA' || how.name === 'Ed25519') {
      forms.push(['raw', 'publicKey'])
    }

    for (const [from, into] of [
      [subtle, bun],
      [bun, subtle],
    ] as const) {
      const made = (await from.generateKey(how, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair
      const signature = await from.sign(how, made.privateKey, data)

      for (const [form, which] of forms) {
        const use: KeyUsage = which === 'privateKey' ? 'sign' : 'verify'
        const out = await from.exportKey(form, made[which])
        const read = await into.importKey(
          form as 'raw',
          out as ArrayBuffer,
          how,
          true,
          [use]
        )
        const label = `${how.name} ${form} ${which} ${from === subtle ? 'out' : 'in'}`

        assert.equal(
          read.type,
          which === 'privateKey' ? 'private' : 'public',
          label
        )
        assert.equal(
          use === 'sign'
            ? await from.verify(
                how,
                made.publicKey,
                await into.sign(how, read, data),
                data
              )
            : await into.verify(how, read, signature, data),
          true,
          label
        )

        // What was read goes out again as it came.
        const again = await into.exportKey(form as 'raw', read)

        if (form === 'jwk') {
          const { alg: _a, ext: _e, key_ops: _k, ...ours } = again as JsonWebKey
          const { alg: _b, ext: _f, key_ops: _l, ...theirs } = out as JsonWebKey

          assert.deepEqual(ours, theirs, label)
        } else {
          same(again, out as ArrayBuffer)
        }
      }
    }
  }

  const rsa = (await subtle.generateKey(
    {
      hash: 'SHA-256',
      modulusLength: 2048,
      name: 'RSA-OAEP',
      publicExponent: Uint8Array.of(1, 0, 1),
    },
    true,
    ['encrypt', 'decrypt']
  )) as CryptoKeyPair
  const oaep = {
    label: Uint8Array.of(1),
    name: 'RSA-OAEP',
  }

  assert.deepEqual(
    [
      (rsa.publicKey.algorithm as RsaHashedKeyAlgorithm).modulusLength,
      [...(rsa.publicKey.algorithm as RsaHashedKeyAlgorithm).publicExponent],
      (rsa.publicKey.algorithm as RsaHashedKeyAlgorithm).hash.name,
    ],
    [2048, [1, 0, 1], 'SHA-256']
  )
  same(
    await subtle.decrypt(
      oaep,
      rsa.privateKey,
      await bun.encrypt(
        oaep,
        await bun.importKey(
          'jwk',
          await subtle.exportKey('jwk', rsa.publicKey),
          {
            hash: 'SHA-256',
            name: 'RSA-OAEP',
          },
          true,
          ['encrypt']
        ),
        data
      )
    ),
    data.buffer
  )

  // Two ends agree on a secret from their own key and the other's public one, and a key can be
  // made of it.
  for (const how of [
    {
      name: 'ECDH',
      namedCurve: 'P-256',
    },
    {
      name: 'X25519',
    },
  ]) {
    const here = (await subtle.generateKey(how, true, [
      'deriveBits',
      'deriveKey',
    ])) as CryptoKeyPair
    const there = (await bun.generateKey(how, true, [
      'deriveBits',
    ])) as CryptoKeyPair
    const theirs = await subtle.importKey(
      'raw',
      await bun.exportKey('raw', there.publicKey),
      how,
      true,
      []
    )
    const ours = await bun.importKey(
      'jwk',
      await subtle.exportKey('jwk', here.publicKey),
      how,
      true,
      []
    )

    same(
      await subtle.deriveBits(
        {
          ...how,
          public: theirs,
        },
        here.privateKey,
        256
      ),
      await bun.deriveBits(
        {
          ...how,
          public: ours,
        },
        there.privateKey,
        256
      )
    )
    assert.equal(
      (
        (await subtle.deriveKey(
          {
            ...how,
            public: theirs,
          },
          here.privateKey,
          {
            length: 128,
            name: 'AES-GCM',
          },
          true,
          ['encrypt']
        )) as CryptoKey & {
          algorithm: AesKeyAlgorithm
        }
      ).algorithm.length,
      128
    )
  }

  // A key from a password, and from another secret.
  for (const how of [
    {
      hash: 'SHA-256',
      iterations: 1000,
      name: 'PBKDF2',
      salt: iv,
    },
    {
      hash: 'SHA-256',
      info: data,
      name: 'HKDF',
      salt: iv,
    },
  ]) {
    const [ours, theirs] = await Promise.all(
      [subtle, bun].map(async (each) =>
        each.deriveBits(
          how,
          await each.importKey('raw', data, how.name, false, ['deriveBits']),
          256
        )
      )
    )

    same(ours as ArrayBuffer, theirs as ArrayBuffer)
  }

  // A key is carried inside another, and comes out as it went in.
  const carrier = await subtle.generateKey(
    {
      length: 256,
      name: 'AES-KW',
    },
    true,
    ['wrapKey', 'unwrapKey']
  )
  const carried = await subtle.unwrapKey(
    'raw',
    await subtle.wrapKey('raw', sealing, carrier, 'AES-KW'),
    carrier,
    'AES-KW',
    'AES-GCM',
    true,
    ['encrypt']
  )

  same(
    await subtle.exportKey('raw', carried),
    await subtle.exportKey('raw', sealing)
  )

  // A key does only what it was made for, and only one that may be taken out is.
  const bound = await subtle.importKey(
    'raw',
    new Uint8Array(32),
    'AES-GCM',
    false,
    ['encrypt']
  )

  await assert.rejects(subtle.decrypt(gcm, bound, data))
  await assert.rejects(subtle.exportKey('raw', bound))
  await assert.rejects(subtle.digest('MD5', data))
}
// biome-ignore-end lint/performance/noAwaitInLoops: as above

console.log('crypto: all checks passed')
