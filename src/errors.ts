/**
 * Error codes (ARCHITECTURE.md §3.2): WVA's seven plus the domain codes. A v2 reply carries
 * `{code, message}`; a v1 reply carries only the string. For every error a v1 kiosk can see today
 * the v2 `message` equals that string, so `KIOSK-REFILL-SPEC.md` §6.4 stays valid and v1 output is
 * byte-identical to `refill-worker`.
 */

export const ERROR_CODES = [
  // WVA protocol.md
  'invalid_request',
  'unsupported_version',
  'unknown_method',
  'rate_limited',
  'too_large',
  'expired',
  'internal',
  // domain
  'not_ready',
  'not_authorized_onchain',
  'would_revert',
  'gas_budget',
  'registry_not_allowed',
  'oracle_stale',
  'quote_unavailable',
  'fee_too_low',
  'not_allowed_executor',
] as const

export type ErrorCode = (typeof ERROR_CODES)[number]

export const isErrorCode = (x: unknown): x is ErrorCode =>
  typeof x === 'string' && (ERROR_CODES as readonly string[]).includes(x)

/**
 * The v1 string for each code when nothing more specific applies. Where `refill-worker` already
 * emits a string for that situation, it is used verbatim.
 */
export const V1_MESSAGES: Readonly<Record<ErrorCode, string>> = {
  invalid_request: 'invalid request',
  unsupported_version: 'Unsupported protocol version',
  unknown_method: 'Unknown method', // refill-worker/src/service.js:11
  rate_limited: 'rate limited', // methods.js
  too_large: 'Result too large', // transport.js:53
  expired: 'request expired',
  internal: 'internal error',
  not_ready: 'not ready',
  not_authorized_onchain: 'not authorized on-chain',
  would_revert: 'transaction would revert',
  gas_budget: 'worker gas budget exhausted for today', // methods.js
  registry_not_allowed: 'registry code not allowed', // chain.js:50
  oracle_stale: 'oracle price is stale',
  quote_unavailable: 'no quotes available', // Garden's own text, SPIKES.md §1.1
  fee_too_low: 'plan fee cap is below the worker fee',
  not_allowed_executor: 'worker is not the allowed executor of this plan',
}

/** A protocol error: `code` for v2, `message` for both versions (v1 sends `v1Text ?? message`). */
export class ProtocolError extends Error {
  readonly code: ErrorCode
  /** Set only when the v1 string must differ from the v2 message (e.g. `internal` keeps the raw text on v1). */
  readonly v1Text: string | undefined

  constructor(code: ErrorCode, message?: string, v1Text?: string) {
    super(message ?? V1_MESSAGES[code])
    this.name = 'ProtocolError'
    this.code = code
    this.v1Text = v1Text
  }

  /** The exact string a v1 reply carries. */
  get v1(): string {
    return this.v1Text ?? this.message
  }

  toJSON(): { code: ErrorCode; message: string } {
    return { code: this.code, message: this.message }
  }
}

/** Factories for every v1 string the refill worker emits today (refill-worker/src/{methods,chain,transport,service}.js). */
export const refillErrors = {
  notEligibleUntil: (unix: number) => new ProtocolError('not_ready', `not eligible until ${unix}`),
  noRefillsLeft: () => new ProtocolError('not_authorized_onchain', 'no refills left'),
  registryPaused: () => new ProtocolError('not_authorized_onchain', 'registry is paused'),
  treasuryCannotFund: () => new ProtocolError('would_revert', 'treasury cannot fund this refill'),
  unknownMachine: () => new ProtocolError('not_authorized_onchain', 'unknown machine'),
  registryCodeNotAllowed: () => new ProtocolError('registry_not_allowed', 'registry code not allowed'),
  registryNotAllowed: () => new ProtocolError('registry_not_allowed', 'registry not allowed'),
  rateLimited: () => new ProtocolError('rate_limited', 'rate limited'),
  gasBudgetExhausted: () => new ProtocolError('gas_budget', 'worker gas budget exhausted for today'),
  feeAboveWorkerCap: () => new ProtocolError('gas_budget', 'fee above worker cap'),
  badSignature: () => new ProtocolError('not_authorized_onchain', 'bad signature'),
  staleAuthorization: () => new ProtocolError('not_authorized_onchain', 'stale authorization'),
  amountMismatch: () => new ProtocolError('not_authorized_onchain', 'amount mismatch'),
  recipientMismatch: () => new ProtocolError('not_authorized_onchain', 'recipient mismatch'),
  authorizationExpired: () => new ProtocolError('expired', 'authorization expired or about to'),
  expiryTooFar: () => new ProtocolError('invalid_request', 'expiry too far'),
  redeemWouldRevert: (detail: string) => new ProtocolError('would_revert', `redeem would revert: ${detail}`),
  unknownMethod: () => new ProtocolError('unknown_method', 'Unknown method'),
  resultTooLarge: () => new ProtocolError('too_large', 'Result too large'),
  unsupportedVersion: (v: unknown) => new ProtocolError('unsupported_version', `Unsupported protocol version: ${String(v)}`),
} as const

/**
 * Every v1 string in use today and its code. Patterns cover the strings that embed a value.
 * Used to classify errors thrown as plain `Error` by legacy handlers, and by v1 readers.
 */
export const V1_STRING_CODES: ReadonlyArray<readonly [string | RegExp, ErrorCode]> = [
  [/^not eligible until \d+$/, 'not_ready'],
  ['no refills left', 'not_authorized_onchain'],
  ['registry is paused', 'not_authorized_onchain'],
  ['treasury cannot fund this refill', 'would_revert'],
  ['unknown machine', 'not_authorized_onchain'],
  ['registry code not allowed', 'registry_not_allowed'],
  ['registry not allowed', 'registry_not_allowed'],
  ['rate limited', 'rate_limited'],
  ['worker gas budget exhausted for today', 'gas_budget'],
  ['fee above worker cap', 'gas_budget'],
  ['bad signature', 'not_authorized_onchain'],
  ['stale authorization', 'not_authorized_onchain'],
  ['amount mismatch', 'not_authorized_onchain'],
  ['recipient mismatch', 'not_authorized_onchain'],
  ['authorization expired or about to', 'expired'],
  ['expiry too far', 'invalid_request'],
  [/^redeem would revert: /, 'would_revert'],
  ['Unknown method', 'unknown_method'],
  ['Result too large', 'too_large'],
  [/^Unsupported protocol version: /, 'unsupported_version'],
  // snip12.ts parseUint
  [/ must be a string or number$/, 'invalid_request'],
  [/ is not a number$/, 'invalid_request'],
  [/ out of range$/, 'invalid_request'],
]

/** Maps a v1 error string to its code, or `undefined` if it is not a known string. */
export function codeForV1String(text: string): ErrorCode | undefined {
  for (const [pattern, code] of V1_STRING_CODES) {
    if (typeof pattern === 'string' ? text === pattern : pattern.test(text)) return code
  }
  for (const code of ERROR_CODES) if (V1_MESSAGES[code] === text) return code
  return undefined
}

/** v1 replies cap error text at 300 characters (refill-worker/src/transport.js:50). */
export const V1_ERROR_MAX_CHARS = 300

/**
 * Normalizes anything a handler threw. Known strings keep their text and get their code. Anything
 * else is `internal`: v2 gets the fixed message (WVA: no paths, traces or upstream bodies), while
 * v1 keeps the raw text exactly as `refill-worker` sends it today.
 */
export function toProtocolError(err: unknown): ProtocolError {
  if (err instanceof ProtocolError) return err
  const raw = String((err as { message?: unknown } | null)?.message ?? err).slice(0, V1_ERROR_MAX_CHARS)
  const code = codeForV1String(raw)
  if (code) return new ProtocolError(code, raw)
  return new ProtocolError('internal', V1_MESSAGES.internal, raw)
}
