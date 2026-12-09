/**
 * Plaintext envelopes carried inside NIP-44 (ARCHITECTURE.md §3.2).
 *
 *   v1  request {v:1, id, method, params}          reply {v:1, id, ok, result | error:"<string>"}
 *   v2  request {v:2, id, method, params, exp}     reply {v:2, id, ok, result | error:{code, message}}
 *   v2  deferred: {v:2, id, ok:true, result:{deferred:true, jobKey}} then a second reply with the same id.
 *
 * The worker replies in the version of the request. v1 decoding is as lenient as refill-worker is
 * today (kiosks in the field must keep working); v2 follows WVA `protocol.md` strictly.
 */
import { ProtocolError, refillErrors, type ErrorCode } from './errors.js'

export type Version = 1 | 2
export const SUPPORTED_VERSIONS: readonly Version[] = [1, 2]

/** Maximum plaintext size of any envelope, in UTF-8 bytes (WVA). */
export const MAX_PLAINTEXT_BYTES = 60_000
/** A v2 `exp` may be at most this far in the future. */
export const MAX_EXP_AHEAD_S = 600
/** What a v2 client puts in `exp` by default (WVA template). */
export const DEFAULT_EXP_S = 120

export type Params = Record<string, unknown>

export interface RequestV1 {
  v: 1
  id: string
  method: string
  params: Params
}
export interface RequestV2 {
  v: 2
  id: string
  method: string
  params: Params
  exp: number
}
export type Request = RequestV1 | RequestV2

export type ReplyV1<T = unknown> = { v: 1; id: string; ok: true; result: T } | { v: 1; id: string; ok: false; error: string }
export type ReplyV2<T = unknown> =
  | { v: 2; id: string; ok: true; result: T }
  | { v: 2; id: string; ok: false; error: { code: ErrorCode; message: string } }
export type Reply<T = unknown> = ReplyV1<T> | ReplyV2<T>

export interface Deferred {
  deferred: true
  jobKey: string
}

export const deferred = (jobKey: string): Deferred => ({ deferred: true, jobKey })
export const isDeferred = (r: unknown): r is Deferred =>
  typeof r === 'object' && r !== null && (r as Deferred).deferred === true && typeof (r as Deferred).jobKey === 'string'

const encoder = new TextEncoder()
export const byteLength = (s: string): number => encoder.encode(s).length

const V2_ID = /^[A-Za-z0-9_-]{16,64}$/
const V2_METHOD = /^[A-Za-z][A-Za-z0-9.]{0,63}$/
const V2_FIELDS = new Set(['v', 'id', 'method', 'params', 'exp'])
const isPlainObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

/** 128-bit random request id, hex (works in browsers and Node ≥ 19). */
export function newRequestId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}

// ---------------------------------------------------------------- client side

export interface BuildRequestOptions {
  v?: Version
  id?: string
  method: string
  params?: Params
  /** v2 only: seconds from `now` until `exp` (default 120, max 600). */
  ttlSeconds?: number
  /** Unix seconds; defaults to the clock. */
  now?: number
}

export function buildRequest(o: BuildRequestOptions): Request {
  const id = o.id ?? newRequestId()
  const params = o.params ?? {}
  if ((o.v ?? 1) === 1) return { v: 1, id, method: o.method, params }
  const ttl = o.ttlSeconds ?? DEFAULT_EXP_S
  if (!(ttl > 0 && ttl <= MAX_EXP_AHEAD_S)) throw new RangeError(`ttlSeconds must be in (0, ${MAX_EXP_AHEAD_S}]`)
  const now = o.now ?? Math.floor(Date.now() / 1000)
  return { v: 2, id, method: o.method, params, exp: now + ttl }
}

export function encodeRequest(req: Request): string {
  const s = JSON.stringify(req)
  if (byteLength(s) > MAX_PLAINTEXT_BYTES) throw new ProtocolError('too_large', 'request too large')
  return s
}

/** Parses a reply plaintext. Returns `null` for anything that is not a well-formed reply envelope. */
export function decodeReply<T = unknown>(plaintext: string): Reply<T> | null {
  let x: unknown
  try {
    x = JSON.parse(plaintext)
  } catch {
    return null
  }
  if (!isPlainObject(x) || typeof x.id !== 'string' || typeof x.ok !== 'boolean') return null
  const v = x.v ?? 1
  if (v === 1) {
    if (x.ok) return { v: 1, id: x.id, ok: true, result: x.result as T }
    return { v: 1, id: x.id, ok: false, error: typeof x.error === 'string' ? x.error : 'Request failed' }
  }
  if (v === 2) {
    if (x.ok) return { v: 2, id: x.id, ok: true, result: x.result as T }
    const e = x.error
    if (!isPlainObject(e) || typeof e.code !== 'string' || typeof e.message !== 'string') return null
    return { v: 2, id: x.id, ok: false, error: { code: e.code as ErrorCode, message: e.message } }
  }
  return null
}

/** Turns an error reply into the error a caller should see (v1: plain Error with the exact string). */
export function replyError(r: Reply & { ok: false }): Error {
  if (r.v === 1) return new Error(r.error)
  return new ProtocolError(r.error.code, r.error.message)
}

// ---------------------------------------------------------------- worker side

export type DecodeResult =
  | { ok: true; request: Request }
  /** `id` is absent when nothing can be replied to (not JSON, no id): the worker stays silent. */
  | { ok: false; v: Version; id: string | undefined; error: ProtocolError }

/**
 * Decodes and validates a request plaintext, in WVA check order for the envelope step
 * (size → JSON → version → shape → exp).
 */
export function decodeRequest(plaintext: string, now: number = Math.floor(Date.now() / 1000)): DecodeResult {
  if (byteLength(plaintext) > MAX_PLAINTEXT_BYTES) {
    return { ok: false, v: 1, id: undefined, error: new ProtocolError('too_large', 'request too large') }
  }
  let x: unknown
  try {
    x = JSON.parse(plaintext)
  } catch {
    return { ok: false, v: 1, id: undefined, error: new ProtocolError('invalid_request') }
  }
  // refill-worker drops (no reply) anything without a string method and id: keep that.
  if (!isPlainObject(x) || typeof x.id !== 'string' || typeof x.method !== 'string') {
    return { ok: false, v: 1, id: undefined, error: new ProtocolError('invalid_request') }
  }
  const id = x.id
  const v = x.v ?? 1
  if (v === 1) {
    return { ok: true, request: { v: 1, id, method: x.method, params: (x.params ?? {}) as Params } }
  }
  if (v !== 2) return { ok: false, v: replyVersionFor(v), id, error: refillErrors.unsupportedVersion(v) }

  const bad = (message: string): DecodeResult => ({ ok: false, v: 2, id, error: new ProtocolError('invalid_request', message) })
  if (!V2_ID.test(id)) return { ok: false, v: 2, id: undefined, error: new ProtocolError('invalid_request', 'bad id') }
  for (const k of Object.keys(x)) if (!V2_FIELDS.has(k)) return bad(`unexpected field ${k}`)
  if (!V2_METHOD.test(x.method)) return bad('bad method')
  const params = x.params ?? {}
  if (!isPlainObject(params)) return bad('params must be an object')
  if (typeof x.exp !== 'number' || !Number.isSafeInteger(x.exp)) return bad('exp must be an integer')
  if (x.exp < now) return { ok: false, v: 2, id, error: new ProtocolError('expired', 'request expired') }
  if (x.exp > now + MAX_EXP_AHEAD_S) return bad('exp too far ahead')
  return { ok: true, request: { v: 2, id, method: x.method, params, exp: x.exp } }
}

/**
 * Version negotiation: reply in the request's version. An unknown version is answered in v1, which
 * is what refill-worker does today (`Unsupported protocol version: <v>`).
 */
export function replyVersionFor(v: unknown): Version {
  return v === 2 ? 2 : 1
}

export type Outcome<T = unknown> = { ok: true; result: T } | { ok: false; error: ProtocolError }

/** Builds a reply object in the given version. A deferred result is v2 only. */
export function buildReply<T>(v: Version, id: string, outcome: Outcome<T>): Reply<T> {
  if (outcome.ok) {
    if (v === 1 && isDeferred(outcome.result)) throw new Error('deferred replies are v2 only')
    return { v, id, ok: true, result: outcome.result }
  }
  if (v === 1) return { v: 1, id, ok: false, error: outcome.error.v1 }
  return { v: 2, id, ok: false, error: { code: outcome.error.code, message: outcome.error.message } }
}

/** Serializes a reply; if it exceeds the size limit, replaces it with a `too_large` error in the same version. */
export function encodeReply<T>(v: Version, id: string, outcome: Outcome<T>): string {
  const s = JSON.stringify(buildReply(v, id, outcome))
  if (byteLength(s) <= MAX_PLAINTEXT_BYTES) return s
  return JSON.stringify(buildReply(v, id, { ok: false, error: refillErrors.resultTooLarge() }))
}
