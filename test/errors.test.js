import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ERROR_CODES, V1_MESSAGES, ProtocolError, refillErrors, codeForV1String, toProtocolError, encodeReply, isErrorCode,
} from '../dist/index.js'

test('the error code list is exactly ARCHITECTURE.md §3.2', () => {
  assert.deepEqual([...ERROR_CODES], [
    'invalid_request', 'unsupported_version', 'unknown_method', 'rate_limited', 'too_large', 'expired', 'internal',
    'not_ready', 'not_authorized_onchain', 'would_revert', 'gas_budget', 'registry_not_allowed', 'oracle_stale',
    'quote_unavailable', 'fee_too_low', 'not_allowed_executor',
  ])
})

test('every error code maps to a v1 string, and that string maps back to the code', () => {
  for (const code of ERROR_CODES) {
    const text = V1_MESSAGES[code]
    assert.equal(typeof text, 'string')
    assert.ok(text.length > 0)
    assert.equal(new ProtocolError(code).v1, text)
    assert.equal(codeForV1String(text), code, `${code} -> ${text}`)
  }
})

// Every string refill-worker emits today (src/methods.js, chain.js, transport.js, service.js) and what a v1 kiosk sees.
const LEGACY = [
  [refillErrors.notEligibleUntil(1790000123), 'not eligible until 1790000123', 'not_ready'],
  [refillErrors.noRefillsLeft(), 'no refills left', 'not_authorized_onchain'],
  [refillErrors.registryPaused(), 'registry is paused', 'not_authorized_onchain'],
  [refillErrors.treasuryCannotFund(), 'treasury cannot fund this refill', 'would_revert'],
  [refillErrors.unknownMachine(), 'unknown machine', 'not_authorized_onchain'],
  [refillErrors.registryCodeNotAllowed(), 'registry code not allowed', 'registry_not_allowed'],
  [refillErrors.registryNotAllowed(), 'registry not allowed', 'registry_not_allowed'],
  [refillErrors.rateLimited(), 'rate limited', 'rate_limited'],
  [refillErrors.gasBudgetExhausted(), 'worker gas budget exhausted for today', 'gas_budget'],
  [refillErrors.feeAboveWorkerCap(), 'fee above worker cap', 'gas_budget'],
  [refillErrors.badSignature(), 'bad signature', 'not_authorized_onchain'],
  [refillErrors.staleAuthorization(), 'stale authorization', 'not_authorized_onchain'],
  [refillErrors.amountMismatch(), 'amount mismatch', 'not_authorized_onchain'],
  [refillErrors.recipientMismatch(), 'recipient mismatch', 'not_authorized_onchain'],
  [refillErrors.authorizationExpired(), 'authorization expired or about to', 'expired'],
  [refillErrors.expiryTooFar(), 'expiry too far', 'invalid_request'],
  [refillErrors.redeemWouldRevert('Insufficient balance'), 'redeem would revert: Insufficient balance', 'would_revert'],
  [refillErrors.unknownMethod(), 'Unknown method', 'unknown_method'],
  [refillErrors.resultTooLarge(), 'Result too large', 'too_large'],
  [refillErrors.unsupportedVersion(7), 'Unsupported protocol version: 7', 'unsupported_version'],
]

test('v1 kiosks see unchanged strings; v2 gets the same text as message', () => {
  for (const [err, text, code] of LEGACY) {
    assert.equal(err.code, code, text)
    assert.equal(JSON.parse(encodeReply(1, 'i', { ok: false, error: err })).error, text)
    assert.deepEqual(JSON.parse(encodeReply(2, 'i', { ok: false, error: err })).error, { code, message: text })
    // a legacy handler that throws `new Error(text)` is classified to the same code
    assert.equal(codeForV1String(text), code, text)
    const p = toProtocolError(new Error(text))
    assert.equal(p.code, code)
    assert.equal(p.v1, text)
  }
})

test('unknown errors: internal, raw text kept for v1, fixed message for v2', () => {
  const p = toProtocolError(new Error('ECONNREFUSED 10.0.0.5:9545 at /srv/worker/chain.js:88'))
  assert.equal(p.code, 'internal')
  assert.equal(p.message, 'internal error')
  assert.equal(JSON.parse(encodeReply(1, 'i', { ok: false, error: p })).error, 'ECONNREFUSED 10.0.0.5:9545 at /srv/worker/chain.js:88')
  assert.deepEqual(JSON.parse(encodeReply(2, 'i', { ok: false, error: p })).error, { code: 'internal', message: 'internal error' })
  assert.equal(toProtocolError(new Error('x'.repeat(400))).v1.length, 300)
  assert.equal(toProtocolError('plain string').v1, 'plain string')
})

test('parser errors classify as invalid_request', () => {
  for (const t of ['amount must be a string or number', 'signer is not a number', 'expiry out of range']) {
    assert.equal(codeForV1String(t), 'invalid_request')
  }
  assert.equal(isErrorCode('gas_budget'), true)
  assert.equal(isErrorCode('nope'), false)
})
