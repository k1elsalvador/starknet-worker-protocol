/**
 * Browser + Node request/reply client and status subscriber.
 *
 *  - NIP-44 v2 content; request tags `p` (worker) and `expiration` (+900 s); the reply must carry the
 *    `e` tag of our request (refill-worker/src/transport.js:59-67).
 *  - ONE reply subscription per (peer, reply kind, relay set), shared by all in-flight requests and
 *    matched on the envelope id. Duplicates (one per relay) are normal and ignored.
 *  - Replay guard: a TTL set keyed by event id (L3).
 *  - 15-s default timeout; a timeout means "no answer yet", never "offline".
 *  - v2 deferred replies: `onDeferred` fires, then the client waits for the second reply.
 *  - Status (kind 39930): filtered by the PINNED worker pubkey AND `d = status`, signature verified,
 *    newest wins (L4).
 *
 * `createNostrClient(...).request` has the same signature as refill-portal's `nostrRequest`, so the
 * portal's src/lib/nostr/request.ts can delegate to it.
 */
import type { Event } from 'nostr-tools/core'
import type { Filter } from 'nostr-tools/filter'
import * as nip19 from 'nostr-tools/nip19'
import * as nip44 from 'nostr-tools/nip44'
import { SimplePool } from 'nostr-tools/pool'
import { finalizeEvent, getPublicKey, verifyEvent } from 'nostr-tools/pure'
import { buildRequest, decodeReply, encodeRequest, isDeferred, replyError, type Deferred, type Version } from '../envelope.js'
import { ProtocolError } from '../errors.js'
import { DEFAULT_TIMEOUT_MS, FRESHNESS_WINDOW_S, REQUEST_EXPIRATION_S, STATUS_D_TAG, STATUS_KIND, type RequestKinds } from '../kinds.js'
import { selectStatus, type SelectedStatus } from '../status.js'
import { TtlSet } from './ttl.js'

export type { RequestKinds }

/** The subset of nostr-tools' SimplePool this client uses (pass the app's own pool to share sockets). */
export interface PoolLike {
  subscribeMany(
    relays: string[],
    filter: Filter,
    params: { onevent?: (event: Event) => void },
  ): { close(reason?: string): void }
  publish(relays: string[], event: Event): Promise<string>[]
}

export type SecretKeySource = Uint8Array | (() => Uint8Array | Promise<Uint8Array>)

export interface NostrClientOptions {
  /** The viewer's device key (transport only). A function is called once per request, so it may load lazily. */
  secretKey: SecretKeySource
  pool?: PoolLike
  /** Delay before publishing on a NEW subscription, so a fast reply is not missed (portal: 500 ms). */
  publishDelayMs?: number
  /** Close a peer's subscription this long after its last request settles. */
  idleCloseMs?: number
  /** Default for requests that do not say (1 keeps today's portal behaviour; new viewers pass 2). */
  defaultVersion?: Version
}

export interface RequestOptions {
  relays: string[]
  peerNpub: string
  method: string
  params: unknown
  kinds: RequestKinds
  timeoutMs?: number
  version?: Version
  /** v2: seconds until `exp` (default 120). */
  ttlSeconds?: number
  /** v2: called when the worker answers `{deferred:true, jobKey}`; the promise then waits for the final reply. */
  onDeferred?: (d: Deferred) => void
  /** v2: how long to wait for the final reply after a deferred one (default 10 min). */
  deferredTimeoutMs?: number
}

export interface StatusSubscriptionOptions {
  relays: string[]
  /** The PINNED worker identity (npub or 64-hex pubkey), from constants, never from storage or the event. */
  worker: string
  onStatus: (s: SelectedStatus) => void
}

export interface NostrClient {
  request<T>(opts: RequestOptions): Promise<T>
  subscribeStatus(opts: StatusSubscriptionOptions): { close(): void }
  /** Closes every subscription the client opened (in-flight requests are rejected). */
  close(): void
}

export function pubkeyFromNpub(npub: string): string {
  const d = nip19.decode(npub.trim())
  if (d.type !== 'npub') throw new Error('Not an npub')
  return d.data
}

const HEX64 = /^[0-9a-f]{64}$/
/** Accepts an npub or a 64-char lowercase hex pubkey. */
export function toPubkeyHex(id: string): string {
  const t = id.trim()
  return HEX64.test(t) ? t : pubkeyFromNpub(t)
}

let defaultPool: SimplePool | undefined
/** A lazily created pool with ping + reconnect on (see refill-portal/src/lib/nostr/relayPool.ts for why). */
export function getDefaultPool(): PoolLike {
  defaultPool ??= new SimplePool({ enablePing: true, enableReconnect: true })
  return defaultPool as unknown as PoolLike
}

interface Pending {
  eventId: string
  version: Version
  timer: ReturnType<typeof setTimeout>
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  onDeferred: ((d: Deferred) => void) | undefined
  deferredTimeoutMs: number
}

interface Channel {
  sub: { close(): void }
  convKey: Uint8Array
  pending: Map<string, Pending>
  ready: Promise<void>
  idle: ReturnType<typeof setTimeout> | undefined
}

const tagValues = (e: Event, name: string): string[] => e.tags.filter((t) => t[0] === name).map((t) => t[1] ?? '')

export function createNostrClient(options: NostrClientOptions): NostrClient {
  const pool = options.pool ?? getDefaultPool()
  const publishDelayMs = options.publishDelayMs ?? 500
  const idleCloseMs = options.idleCloseMs ?? 30_000
  const seen = new TtlSet(REQUEST_EXPIRATION_S * 1000)
  const channels = new Map<string, Channel>()
  const statusSubs = new Set<{ close(): void }>()

  const getSk = async (): Promise<Uint8Array> =>
    typeof options.secretKey === 'function' ? await options.secretKey() : options.secretKey

  function closeChannel(key: string, ch: Channel, reason: Error | null): void {
    if (ch.idle) clearTimeout(ch.idle)
    ch.sub.close()
    channels.delete(key)
    for (const p of ch.pending.values()) {
      clearTimeout(p.timer)
      if (reason) p.reject(reason)
    }
    ch.pending.clear()
  }

  function settle(key: string, ch: Channel, id: string): void {
    const p = ch.pending.get(id)
    if (p) clearTimeout(p.timer)
    ch.pending.delete(id)
    if (ch.pending.size === 0 && !ch.idle) {
      ch.idle = setTimeout(() => {
        ch.idle = undefined
        if (ch.pending.size === 0) closeChannel(key, ch, null)
      }, idleCloseMs)
    }
  }

  function onReply(key: string, ch: Channel, peer: string, me: string, e: Event): void {
    if (!seen.add(e.id)) return // duplicate from another relay, or a replay
    if (e.pubkey !== peer || !tagValues(e, 'p').includes(me)) return
    if (!verifyEvent(e)) return
    let plaintext: string
    try {
      plaintext = nip44.decrypt(e.content, ch.convKey)
    } catch {
      return
    }
    const reply = decodeReply(plaintext)
    if (!reply) return
    const p = ch.pending.get(reply.id)
    if (!p || !tagValues(e, 'e').includes(p.eventId)) return

    if (p.version === 2 && reply.v === 1) {
      settle(key, ch, reply.id)
      p.reject(new ProtocolError('unsupported_version', reply.ok ? 'worker replied with a v1 envelope' : reply.error))
      return
    }
    if (reply.ok && reply.v === 2 && isDeferred(reply.result)) {
      clearTimeout(p.timer)
      p.timer = setTimeout(() => {
        settle(key, ch, reply.id)
        p.reject(new Error('No response'))
      }, p.deferredTimeoutMs)
      p.onDeferred?.(reply.result)
      return
    }
    settle(key, ch, reply.id)
    if (reply.ok) p.resolve(reply.result)
    else p.reject(replyError(reply))
  }

  function channelFor(relays: string[], peer: string, kinds: RequestKinds, sk: Uint8Array, me: string): { key: string; ch: Channel } {
    const key = `${me}|${peer}|${kinds.reply}|${[...relays].sort().join(',')}`
    const existing = channels.get(key)
    if (existing) {
      if (existing.idle) clearTimeout(existing.idle)
      existing.idle = undefined
      return { key, ch: existing }
    }
    const ch: Channel = {
      sub: { close() {} },
      convKey: nip44.getConversationKey(sk, peer),
      pending: new Map(),
      ready: new Promise((r) => setTimeout(r, publishDelayMs)),
      idle: undefined,
    }
    channels.set(key, ch)
    const since = Math.floor(Date.now() / 1000) - FRESHNESS_WINDOW_S
    ch.sub = pool.subscribeMany(relays, { kinds: [kinds.reply], authors: [peer], '#p': [me], since }, {
      onevent: (e) => onReply(key, ch, peer, me, e),
    })
    return { key, ch }
  }

  async function request<T>(opts: RequestOptions): Promise<T> {
    const peer = pubkeyFromNpub(opts.peerNpub)
    const sk = await getSk()
    const me = getPublicKey(sk)
    const version = opts.version ?? options.defaultVersion ?? 1
    const req = buildRequest({
      v: version,
      method: opts.method,
      params: (opts.params ?? {}) as Record<string, unknown>,
      ...(opts.ttlSeconds !== undefined ? { ttlSeconds: opts.ttlSeconds } : {}),
    })
    const { key, ch } = channelFor(opts.relays, peer, opts.kinds, sk, me)
    const now = Math.floor(Date.now() / 1000)
    const event = finalizeEvent(
      {
        kind: opts.kinds.query,
        created_at: now,
        tags: [['p', peer], ['expiration', String(now + REQUEST_EXPIRATION_S)]],
        content: nip44.encrypt(encodeRequest(req), ch.convKey),
      },
      sk,
    )

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        settle(key, ch, req.id)
        reject(new Error('No response'))
      }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      ch.pending.set(req.id, {
        eventId: event.id,
        version,
        timer,
        resolve: resolve as (v: unknown) => void,
        reject,
        onDeferred: opts.onDeferred,
        deferredTimeoutMs: opts.deferredTimeoutMs ?? 600_000,
      })
      void ch.ready.then(async () => {
        if (!ch.pending.has(req.id)) return
        const results = await Promise.allSettled(pool.publish(opts.relays, event))
        if (results.every((r) => r.status === 'rejected') && ch.pending.has(req.id)) {
          settle(key, ch, req.id)
          reject(new Error('Could not reach any relay'))
        }
      })
    })
  }

  function subscribeStatus(o: StatusSubscriptionOptions): { close(): void } {
    const pinned = toPubkeyHex(o.worker)
    let newest = -1
    const sub = pool.subscribeMany(o.relays, { kinds: [STATUS_KIND], authors: [pinned], '#d': [STATUS_D_TAG] }, {
      onevent: (e) => {
        if (e.created_at <= newest) return
        if (!verifyEvent(e)) return
        const sel = selectStatus(e, pinned)
        if (!sel) return
        newest = e.created_at
        o.onStatus(sel)
      },
    })
    const handle = {
      close() {
        sub.close()
        statusSubs.delete(handle)
      },
    }
    statusSubs.add(handle)
    return handle
  }

  return {
    request,
    subscribeStatus,
    close() {
      for (const [key, ch] of [...channels]) closeChannel(key, ch, new Error('client closed'))
      for (const s of [...statusSubs]) s.close()
    },
  }
}
