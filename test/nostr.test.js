import test from 'node:test'
import assert from 'node:assert/strict'
import { generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools/pure'
import * as nip19 from 'nostr-tools/nip19'
import * as nip44 from 'nostr-tools/nip44'
import { createNostrClient, TtlSet } from '../dist/nostr/index.js'
import {
  REFILL_KINDS, STATUS_KIND, decodeRequest, encodeReply, deferred, refillErrors, toProtocolError, ProtocolError,
} from '../dist/index.js'

// ---------------------------------------------------------------- fake relays

function matches(f, e) {
  if (f.kinds && !f.kinds.includes(e.kind)) return false
  if (f.authors && !f.authors.includes(e.pubkey)) return false
  if (f.since && e.created_at < f.since) return false
  for (const [k, vals] of Object.entries(f)) {
    if (!k.startsWith('#')) continue
    const have = e.tags.filter((t) => t[0] === k.slice(1)).map((t) => t[1])
    if (!vals.some((v) => have.includes(v))) return false
  }
  return true
}

/** Every relay in `relays` delivers each event once, so a 2-relay publish arrives twice (like real life). */
class FakePool {
  constructor({ unreachable = false } = {}) {
    this.subs = new Set()
    this.subscribeCalls = 0
    this.onPublish = null
    this.unreachable = unreachable
  }
  subscribeMany(relays, filter, params) {
    this.subscribeCalls++
    const sub = { relays, filter, params, closed: false }
    this.subs.add(sub)
    return { close: () => { sub.closed = true; this.subs.delete(sub) } }
  }
  publish(relays, event) {
    if (this.unreachable) return relays.map(() => Promise.reject(new Error('down')))
    queueMicrotask(() => this.deliver(event, relays))
    queueMicrotask(() => this.onPublish?.(event))
    return relays.map(() => Promise.resolve('ok'))
  }
  deliver(sent, relays) {
    const event = JSON.parse(JSON.stringify(sent)) // like a real wire: drops nostr-tools' cached "verified" symbol
    for (const r of relays) for (const s of [...this.subs]) if (s.relays.includes(r) && matches(s.filter, event)) s.params.onevent?.(event)
  }
}

/** A worker on the fake pool built from the package's own envelope codec. */
function fakeWorker(pool, handle) {
  const sk = generateSecretKey()
  const pk = getPublicKey(sk)
  const seen = new TtlSet(300_000)
  pool.onPublish = async (e) => {
    if (e.kind !== REFILL_KINDS.query || !seen.add(e.id)) return
    const key = nip44.getConversationKey(sk, e.pubkey)
    const dec = decodeRequest(nip44.decrypt(e.content, key))
    const send = (outcome) => {
      const content = nip44.encrypt(encodeReply(dec.ok ? dec.request.v : dec.v, dec.ok ? dec.request.id : dec.id, outcome), key)
      const now = Math.floor(Date.now() / 1000)
      const reply = finalizeEvent({ kind: REFILL_KINDS.reply, created_at: now, tags: [['p', e.pubkey], ['e', e.id], ['expiration', String(now + 900)]], content }, sk)
      pool.publish(['wss://a', 'wss://b'], reply)
    }
    if (!dec.ok) return dec.id && send({ ok: false, error: dec.error })
    try {
      await handle(dec.request, send)
    } catch (err) {
      send({ ok: false, error: toProtocolError(err) })
    }
  }
  return { sk, pk, npub: nip19.npubEncode(pk) }
}

const RELAYS = ['wss://a', 'wss://b']
const client = (pool) => createNostrClient({ secretKey: generateSecretKey(), pool, publishDelayMs: 0, idleCloseMs: 50 })

// ---------------------------------------------------------------- tests

test('TtlSet: remembers ids for the TTL, never clears live ones (L3)', () => {
  const s = new TtlSet(1000)
  assert.equal(s.add('a', 0), true)
  assert.equal(s.add('a', 500), false)
  for (let i = 0; i < 20_000; i++) s.add('flood' + i, 600)
  assert.equal(s.has('a', 900), true) // a flood does not reopen the window
  assert.equal(s.has('a', 1000), false)
  assert.equal(s.add('a', 1001), true)
  assert.equal(s.has('probe', 1700), false) // flood ids (added at 600) expire at 1600
  assert.equal(s.size, 1)
})

test('v1 request/reply, same signature as refill-portal nostrRequest; duplicates tolerated', async () => {
  const pool = new FakePool()
  let calls = 0
  const w = fakeWorker(pool, (req, send) => {
    calls++
    assert.equal(req.v, 1)
    send({ ok: true, result: { chainId: 'SN_SEPOLIA', echo: req.params } })
  })
  const c = client(pool)
  const r = await c.request({ relays: RELAYS, peerNpub: w.npub, method: 'refill.info', params: { a: 1 }, kinds: REFILL_KINDS })
  assert.deepEqual(r, { chainId: 'SN_SEPOLIA', echo: { a: 1 } })
  assert.equal(calls, 1) // the request reached the worker twice (2 relays) but was handled once
  c.close()
})

test('v1 errors reject with the exact legacy string', async () => {
  const pool = new FakePool()
  const w = fakeWorker(pool, () => { throw refillErrors.notEligibleUntil(1790000000) })
  const c = client(pool)
  await assert.rejects(
    c.request({ relays: RELAYS, peerNpub: w.npub, method: 'refill.propose', params: {}, kinds: REFILL_KINDS }),
    (e) => e.message === 'not eligible until 1790000000' && !(e instanceof ProtocolError),
  )
  c.close()
})

test('one subscription per peer for concurrent requests, matched by envelope id', async () => {
  const pool = new FakePool()
  const w = fakeWorker(pool, async (req, send) => {
    await new Promise((r) => setTimeout(r, req.params.delay))
    send({ ok: true, result: req.params.n })
  })
  const c = client(pool)
  const req = (n, delay) => c.request({ relays: RELAYS, peerNpub: w.npub, method: 'm', params: { n, delay }, kinds: REFILL_KINDS })
  const out = await Promise.all([req(1, 30), req(2, 0), req(3, 10)])
  assert.deepEqual(out, [1, 2, 3])
  assert.equal(pool.subscribeCalls, 1)
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(pool.subs.size, 0) // closed after idle
  c.close()
})

test('v2: structured errors, deferred then final reply', async () => {
  const pool = new FakePool()
  const w = fakeWorker(pool, (req, send) => {
    if (req.method === 'job.run') {
      send({ ok: true, result: deferred('SN_SEPOLIA:dca:0x1:0x2') })
      setTimeout(() => send({ ok: true, result: { txHash: '0xabc' } }), 20)
    } else throw refillErrors.noRefillsLeft()
  })
  const c = client(pool)
  let seenDeferred = null
  const r = await c.request({
    relays: RELAYS, peerNpub: w.npub, method: 'job.run', params: {}, kinds: REFILL_KINDS, version: 2,
    onDeferred: (d) => { seenDeferred = d },
  })
  assert.deepEqual(seenDeferred, { deferred: true, jobKey: 'SN_SEPOLIA:dca:0x1:0x2' })
  assert.deepEqual(r, { txHash: '0xabc' })
  await assert.rejects(
    c.request({ relays: RELAYS, peerNpub: w.npub, method: 'job.status', params: {}, kinds: REFILL_KINDS, version: 2 }),
    (e) => e instanceof ProtocolError && e.code === 'not_authorized_onchain' && e.message === 'no refills left',
  )
  c.close()
})

test('v2 request answered with v1 is rejected as unsupported_version', async () => {
  const pool = new FakePool()
  const w = fakeWorker(pool, () => {})
  // an old worker: answers everything in v1
  pool.onPublish = ((orig) => async (e) => {
    if (e.kind !== REFILL_KINDS.query) return
    const key = nip44.getConversationKey(w.sk, e.pubkey)
    const q = JSON.parse(nip44.decrypt(e.content, key))
    const now = Math.floor(Date.now() / 1000)
    pool.publish(RELAYS, finalizeEvent({ kind: REFILL_KINDS.reply, created_at: now, tags: [['p', e.pubkey], ['e', e.id]],
      content: nip44.encrypt(JSON.stringify({ v: 1, id: q.id, ok: false, error: `Unsupported protocol version: ${q.v}` }), key) }, w.sk))
    void orig
  })(pool.onPublish)
  const c = client(pool)
  await assert.rejects(
    c.request({ relays: RELAYS, peerNpub: w.npub, method: 'info', params: {}, kinds: REFILL_KINDS, version: 2 }),
    (e) => e.code === 'unsupported_version' && e.message === 'Unsupported protocol version: 2',
  )
  c.close()
})

test('replies without our e tag, from another author, or forged are ignored; timeout says "No response"', async () => {
  const pool = new FakePool()
  const w = fakeWorker(pool, () => {})
  const stranger = generateSecretKey()
  pool.onPublish = (e) => {
    if (e.kind !== REFILL_KINDS.query) return
    const key = nip44.getConversationKey(w.sk, e.pubkey)
    const q = JSON.parse(nip44.decrypt(e.content, key))
    const now = Math.floor(Date.now() / 1000)
    const body = nip44.encrypt(JSON.stringify({ v: 1, id: q.id, ok: true, result: 'bad' }), key)
    pool.publish(RELAYS, finalizeEvent({ kind: REFILL_KINDS.reply, created_at: now, tags: [['p', e.pubkey]], content: body }, w.sk)) // no e tag
    pool.publish(RELAYS, finalizeEvent({ kind: REFILL_KINDS.reply, created_at: now, tags: [['p', e.pubkey], ['e', e.id]], content: body }, stranger))
    const forged = finalizeEvent({ kind: REFILL_KINDS.reply, created_at: now, tags: [['p', e.pubkey], ['e', e.id]], content: body }, w.sk)
    pool.publish(RELAYS, { ...forged, sig: '00'.repeat(64) , id: forged.id.replace(/.$/, (ch) => (ch === '0' ? '1' : '0')) })
  }
  const c = client(pool)
  await assert.rejects(
    c.request({ relays: RELAYS, peerNpub: w.npub, method: 'm', params: {}, kinds: REFILL_KINDS, timeoutMs: 100 }),
    { message: 'No response' },
  )
  c.close()
})

test('all relays unreachable rejects with "Could not reach any relay"', async () => {
  const pool = new FakePool({ unreachable: true })
  const w = fakeWorker(pool, () => {})
  const c = client(pool)
  await assert.rejects(
    c.request({ relays: RELAYS, peerNpub: w.npub, method: 'm', params: {}, kinds: REFILL_KINDS }),
    { message: 'Could not reach any relay' },
  )
  c.close()
})

test('status: filters by pinned pubkey + d tag, verifies signatures, newest wins (L4)', async () => {
  const pool = new FakePool()
  const worker = generateSecretKey()
  const impostor = generateSecretKey()
  const now = Math.floor(Date.now() / 1000)
  const content = (name) => JSON.stringify({
    app: 'starknet-job-worker', name, version: '0.1.0', protocol: 2, chainId: 'SN_SEPOLIA', gasOk: true, paused: false,
    adapters: [], feePolicy: { feePerBuyUsdc: '0.05', minAmountInUsdc: '20' }, at: now * 1000, gasBalance: '999',
  })
  const status = (sk, name, created, d = 'status') =>
    finalizeEvent({ kind: STATUS_KIND, created_at: created, tags: [['d', d], ['expiration', String(now + 180)]], content: content(name) }, sk)
  const got = []
  const c = client(pool)
  const sub = c.subscribeStatus({ relays: RELAYS, worker: nip19.npubEncode(getPublicKey(worker)), onStatus: (s) => got.push(s.status.name) })
  const sent = pool.subs.values().next().value
  assert.deepEqual(sent.filter, { kinds: [39930], authors: [getPublicKey(worker)], '#d': ['status'] })
  // the fake relay ignores filters for these: the client must do the selection itself
  const push = (e) => sent.params.onevent(JSON.parse(JSON.stringify(e)))
  push(status(worker, 'first', now - 10))
  push(status(impostor, 'impostor', now))
  push({ ...status(impostor, 'relabelled', now), pubkey: getPublicKey(worker) }) // signature no longer valid
  push(status(worker, 'wrong-d', now, 'other'))
  push(status(worker, 'older', now - 20))
  push(status(worker, 'newest', now))
  assert.deepEqual(got, ['first', 'newest'])
  sub.close()
  assert.equal(pool.subs.size, 0)
  c.close()
})
