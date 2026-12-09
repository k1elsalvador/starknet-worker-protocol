/**
 * Every Nostr kind the K1 Starknet projects use. This is the only place a kind number is defined
 * (ARCHITECTURE.md §3.1). Request/reply kinds are regular (stored) kinds with a short NIP-40
 * expiration; WVA `protocol.md` allows that when the receiver subscribes from its start time and
 * mutating methods are idempotent.
 */

export interface RequestKinds {
  readonly query: number
  readonly reply: number
}

/** Refill / job worker (`starknet-job-worker`), spoken by kiosks, the refill portal and the DCA viewer. */
export const REFILL_KINDS = { query: 3930, reply: 3931 } as const satisfies RequestKinds

/** `bitcoin-nostr-bridge` (Bitcoin chain queries). */
export const BRIDGE_KINDS = { query: 3920, reply: 3921 } as const satisfies RequestKinds

/** Portal → kiosk remote management. */
export const KIOSK_KINDS = { query: 3910, reply: 3911 } as const satisfies RequestKinds

/**
 * Public worker status: addressable, plaintext, `d = "status"`, published every 60 s with a 180-s
 * expiration. Select it by the PINNED worker pubkey AND the `d` tag, never by kind alone (L4).
 */
export const STATUS_KIND = 39930 as const
export const STATUS_D_TAG = 'status' as const
export const STATUS_INTERVAL_S = 60
export const STATUS_EXPIRATION_S = 180

/** NIP-40 expiration put on requests and replies (REFILL-PROTOCOL.md: 15 minutes). */
export const REQUEST_EXPIRATION_S = 900
/** ± window on `created_at` the worker accepts (refill-worker/src/transport.js:10). */
export const FRESHNESS_WINDOW_S = 300
/** How long a viewer waits for a reply before saying "no answer yet" (never "offline"). */
export const DEFAULT_TIMEOUT_MS = 15_000
