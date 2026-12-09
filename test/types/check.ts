/**
 * Compile-time assertions, checked by `tsc --noEmit` (never run). Each `@ts-expect-error` line must
 * fail to type-check; if one starts compiling, tsc reports the unused directive and the check fails.
 */
import { SimplePool } from 'nostr-tools/pool'
import { SN_MAIN, type MainnetConstants } from '../../src/index.js'
import type { PoolLike as NostrPoolLike } from '../../src/nostr/client.js'

// Mainnet placeholders are `null`, never `undefined` (N3/N4).
const okMain: MainnetConstants = SN_MAIN
void okMain

// @ts-expect-error undefined is not allowed for the pinned worker npub on mainnet
const badNpub: MainnetConstants = { ...SN_MAIN, defaultWorker: { npub: undefined, executorAddress: null } }
void badNpub

const { dcaRegistry: _omit, ...withoutRegistry } = SN_MAIN
// @ts-expect-error a mainnet constants object cannot omit the DcaRegistry slot
const badMissing: MainnetConstants = withoutRegistry
void badMissing

// @ts-expect-error mainnet Garden limits must be numbers, not null
const badGarden: MainnetConstants = { ...SN_MAIN, garden: { ...SN_MAIN.garden, minTimelock: null } }
void badGarden

// The committed values are literal and read-only.
// @ts-expect-error constants are `as const`
SN_MAIN.tokens.usdc.decimals = 18

// nostr-tools' SimplePool (what refill-portal's getPool() returns) fits the client's pool type.
const pool: NostrPoolLike = new SimplePool()
void pool
