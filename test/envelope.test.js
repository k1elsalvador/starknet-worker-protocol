import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildRequest, encodeRequest, decodeRequest, encodeReply, decodeReply, buildReply, replyError, replyVersionFor,
  deferred, isDeferred, ProtocolError, refillErrors, MAX_PLAINTEXT_BYTES, newRequestId,
} from '../dist/index.js'

const NOW = 1_800_000_000

test('v1 round trip: request and ok/error replies', () => {
  const req = buildRequest({ v: 1, id: 'abc', method: 'refill.status', params: { registry: '0x1', signer: '0x2' } })
  assert.deepEqual(req, { v: 1, id: 'abc', method: 'refill.status', params: { registry: '0x1', signer: '0x2' } })
  const dec = decodeRequest(encodeRequest(req), NOW)
  assert.deepEqual(dec, { ok: true, request: req })

  const ok = encodeReply(1, 'abc', { ok: true, result: { x: 1 } })
  assert.equal(ok, '{"v":1,"id":"abc","ok":true,"result":{"x":1}}')
  assert.deepEqual(decodeReply(ok), { v: 1, id: 'abc', ok: true, result: { x: 1 } })

  const err = encodeReply(1, 'abc', { ok: false, error: refillErrors.notEligibleUntil(1790000000) })
  assert.equal(err, '{"v":1,"id":"abc","ok":false,"error":"not eligible until 1790000000"}')
  const r = decodeReply(err)
  assert.equal(replyError(r).message, 'not eligible until 1790000000')
  assert.ok(!(replyError(r) instanceof ProtocolError))
})

test('v1 decoding stays as lenient as refill-worker (no v, any id, params default {})', () => {
  const d = decodeRequest(JSON.stringify({ id: 'k', method: 'refill.info' }), NOW)
  assert.deepEqual(d, { ok: true, request: { v: 1, id: 'k', method: 'refill.info', params: {} } })
  // no id or method: silent drop (id undefined)
  const bad = decodeRequest(JSON.stringify({ v: 1, method: 'x' }), NOW)
  assert.equal(bad.ok, false)
  assert.equal(bad.id, undefined)
  assert.equal(decodeRequest('not json', NOW).id, undefined)
})

test('v2 round trip with exp and structured errors', () => {
  const req = buildRequest({ v: 2, method: 'job.status', params: { kind: 'dca', registry: '0x1', jobId: '0x2' }, now: NOW })
  assert.equal(req.v, 2)
  assert.equal(req.exp, NOW + 120)
  assert.match(req.id, /^[0-9a-f]{32}$/)
  assert.deepEqual(decodeRequest(encodeRequest(req), NOW), { ok: true, request: req })

  const err = encodeReply(2, req.id, { ok: false, error: refillErrors.noRefillsLeft() })
  const r = decodeReply(err)
  assert.deepEqual(r, { v: 2, id: req.id, ok: false, error: { code: 'not_authorized_onchain', message: 'no refills left' } })
  const e = replyError(r)
  assert.ok(e instanceof ProtocolError)
  assert.equal(e.code, 'not_authorized_onchain')
  assert.equal(e.message, 'no refills left')
})

test('v2 validation: exp, unknown fields, id and method syntax', () => {
  const id = newRequestId()
  const enc = (o) => JSON.stringify({ v: 2, id, method: 'info', params: {}, exp: NOW + 60, ...o })
  assert.equal(decodeRequest(enc({}), NOW).ok, true)
  const expired = decodeRequest(enc({ exp: NOW - 1 }), NOW)
  assert.equal(expired.error.code, 'expired')
  assert.equal(expired.v, 2)
  assert.equal(decodeRequest(enc({ exp: NOW + 601 }), NOW).error.code, 'invalid_request')
  assert.equal(decodeRequest(enc({ exp: undefined }), NOW).error.code, 'invalid_request')
  assert.equal(decodeRequest(enc({ extra: 1 }), NOW).error.message, 'unexpected field extra')
  assert.equal(decodeRequest(enc({ method: '1bad' }), NOW).error.code, 'invalid_request')
  assert.equal(decodeRequest(enc({ params: [] }), NOW).error.code, 'invalid_request')
  assert.equal(decodeRequest(enc({ id: 'short' }), NOW).id, undefined) // cannot reply to a bad id
  assert.throws(() => buildRequest({ v: 2, method: 'info', ttlSeconds: 601 }))
})

test('version negotiation: reply in the request version; unknown versions get the v1 string', () => {
  assert.equal(replyVersionFor(1), 1)
  assert.equal(replyVersionFor(undefined), 1)
  assert.equal(replyVersionFor(2), 2)
  assert.equal(replyVersionFor(3), 1)
  const d = decodeRequest(JSON.stringify({ v: 3, id: 'q', method: 'refill.info' }), NOW)
  assert.equal(d.ok, false)
  assert.equal(d.v, 1)
  assert.equal(encodeReply(d.v, d.id, { ok: false, error: d.error }), '{"v":1,"id":"q","ok":false,"error":"Unsupported protocol version: 3"}')
})

test('deferred form is v2 only', () => {
  const r = encodeReply(2, 'x'.repeat(16), { ok: true, result: deferred('SN_SEPOLIA:dca:0x1:0x2') })
  const d = decodeReply(r)
  assert.ok(isDeferred(d.result))
  assert.equal(d.result.jobKey, 'SN_SEPOLIA:dca:0x1:0x2')
  assert.throws(() => buildReply(1, 'x', { ok: true, result: deferred('k') }), /v2 only/)
})

test('size limit: 60 000 bytes plaintext', () => {
  const big = 'x'.repeat(MAX_PLAINTEXT_BYTES)
  assert.equal(decodeRequest(JSON.stringify({ v: 1, id: 'a', method: 'm', params: { big } }), NOW).error.code, 'too_large')
  assert.throws(() => encodeRequest({ v: 1, id: 'a', method: 'm', params: { big } }), (e) => e.code === 'too_large')
  assert.equal(encodeReply(1, 'a', { ok: true, result: big }), '{"v":1,"id":"a","ok":false,"error":"Result too large"}')
  const v2 = decodeReply(encodeReply(2, 'a'.repeat(16), { ok: true, result: big }))
  assert.deepEqual(v2.error, { code: 'too_large', message: 'Result too large' })
  // multi-byte characters count as bytes, not chars
  assert.equal(decodeRequest(JSON.stringify({ v: 1, id: 'a', method: 'm', params: { s: 'é'.repeat(30_001) } }), NOW).error.code, 'too_large')
})

test('decodeReply rejects malformed envelopes', () => {
  assert.equal(decodeReply('nope'), null)
  assert.equal(decodeReply('{"id":"a"}'), null)
  assert.equal(decodeReply('{"v":2,"id":"a","ok":false,"error":"string"}'), null)
  assert.equal(decodeReply('{"v":9,"id":"a","ok":true}'), null)
})
