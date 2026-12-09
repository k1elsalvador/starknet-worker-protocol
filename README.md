# starknet-worker-protocol

The shared package that `starknet-job-worker`, `starknet-bitcoin-dca` and `starknet-k1-refill/portal` import (ARCHITECTURE.md §1, Phase 1 of §9). It holds the Nostr kinds, the v1/v2 envelopes, error codes, the `Job`/`Receipt` types, the SNIP-12 helpers, the **pinned per-chain constants**, ABI fixtures and test vectors. It also includes a small Cairo package with the `IScheduledJob` trait.

It is a library. It makes no network calls when imported. It needs no keys. It deploys nothing.

## Install

```sh
npm i github:k1elsalvador/starknet-worker-protocol#v0.1.0
```

npm runs `prepare` (`tsc`) on a git install, so `dist/` is built on your machine. You must provide the peer dependencies yourself: `starknet` ^10.8 is required, and `nostr-tools` ^2.24 is needed only for `starknet-worker-protocol/nostr`. The package is ESM with types. It works in Node 22+ and in Vite (browser): nothing under `src/` imports a `node:` module.

| Import | Contents |
|---|---|
| `starknet-worker-protocol` | everything below except the Nostr client (importing the root never creates a relay pool) |
| `…/kinds` | `REFILL_KINDS` 3930/3931, `BRIDGE_KINDS` 3920/3921, `KIOSK_KINDS` 3910/3911, `STATUS_KIND` 39930 with `d = "status"`; timing constants. This is the **only** place kinds are defined. |
| `…/envelope` | `buildRequest`, `encodeRequest`, `decodeRequest`, `buildReply`, `encodeReply`, `decodeReply`, `replyVersionFor`, `deferred`/`isDeferred`, `MAX_PLAINTEXT_BYTES = 60 000` |
| `…/errors` | `ERROR_CODES`, `ProtocolError`, `V1_MESSAGES`, `refillErrors.*` (every v1 string emitted today), `codeForV1String`, `toProtocolError` |
| `…/job` | `Job`, `Receipt`, `JobState`, `Lane`, `jobKey()`, `parseJobKey()` |
| `…/methods` | typed params/results for `info`, `pair`, `job.*`, `refill.*`, `convert.*`; `MethodMap` |
| `…/status` | kind-39930 content type, `parseStatusContent`, `selectStatus` (pinned pubkey + `d` tag) |
| `…/snip12` | `redemptionTypedData`, `redemptionHash`, `verifyRedemptionSignature`, `parseFelt/parseU128/parseU64`, `outsideTypedData`, `outsideHash`, `ANY_CALLER` |
| `…/avnu` | mainnet `Route`/`RouteSwap` types, `serializeRoutes`, legacy `serializeLegacyRoutes`, `multiRouteSwapCalldata` |
| `…/pragma` | `spotMedianCalldata`, `decodeSpotMedian` (reads `decimals` from the response) |
| `…/constants` | `SN_MAIN`, `SN_SEPOLIA`, `PRAGMA_PAIRS`, `MAX_SOURCE_TIMELOCK`, `assertNoMainnetOverride`, `resolveChainConstants`, `assertPinned` |
| `…/nostr` | `createNostrClient` (request/reply + status subscriber), `TtlSet` |
| `…/fixtures/*.json` | ABIs and the Garden/AVNU conversion fixture |

## Envelope versions

| | v1 (kiosks, refill portal) | v2 (new viewers) |
|---|---|---|
| request | `{v:1, id, method, params}` | `{v:2, id, method, params, exp}` (`exp` ≤ now + 600) |
| reply | `{v:1, id, ok, result \| error:"<string>"}` | `{v:2, id, ok, result \| error:{code, message}}` |
| deferred | n/a | `{ok:true, result:{deferred:true, jobKey}}`, then a second reply with the same `id` |

- **Reply version.** The worker replies in the request's version. An unknown version gets the v1 string `Unsupported protocol version: <v>`, which is what `refill-worker` sends today.
- **v1 decoding.** It is as lenient as `refill-worker`, so fielded kiosks keep working.
- **v2 decoding.** It follows WVA `protocol.md`: id 16–64 `[A-Za-z0-9_-]`, method syntax, no extra fields, `exp` checks.
- **Error text.** The v2 `message` is the exact v1 string. A plain `Error` thrown by a legacy handler is classified by its text. Unknown failures become `internal`: v2 gets a fixed message, while v1 keeps the raw text as it does today.

## Nostr client

```ts
import { createNostrClient } from 'starknet-worker-protocol/nostr'
import { REFILL_KINDS } from 'starknet-worker-protocol/kinds'

const client = createNostrClient({ secretKey: loadDeviceKey, pool: getPool() })
// Same signature as refill-portal's nostrRequest; v1 by default, pass version: 2 for v2.
const info = await client.request({ relays, peerNpub, method: 'refill.info', params: {}, kinds: REFILL_KINDS })
client.subscribeStatus({ relays, worker: SN_MAIN.defaultWorker.npub!, onStatus: (s) => … })
```

The client opens one reply subscription per peer and matches replies by envelope id. Replies must carry the request's `e` tag, and signatures are verified. Duplicate replies from several relays are ignored. A TTL set keyed by event id acts as the replay guard (L3). The default timeout is 15 s, and it ends in `No response`; show that as "no answer yet", never as "offline". The status subscriber filters kind 39930 by the **pinned** pubkey **and** `d = status`, verifies the signature, keeps the newest event, and drops any field that is not part of the status type (L4).

With this package, refill-portal's `src/lib/nostr/request.ts` shrinks from 92 to 28 lines, a thin wrapper around `createNostrClient` with the portal's own session key and pool. A copy of the portal built that way passes `tsc -b`, `vite build` and its 32 tests.

## Constants (committed source, N4)

Mainnet constants cannot come from the environment. Call the guard from `vite.config.ts` so that such a build fails:

```ts
import { assertNoMainnetOverride } from 'starknet-worker-protocol/constants'
assertNoMainnetOverride(loadEnv(mode, process.cwd(), 'VITE_'))  // throws on VITE_DCA_REGISTRY_SN_MAIN=… etc.
```

`resolveChainConstants(chain, env)` honours `VITE_DCA_REGISTRY_SN_SEPOLIA` and `VITE_RPC_URLS_SN_SEPOLIA` only (https only, and never blastapi). The types allow `null`, never `undefined`, for the three mainnet placeholders. `assertPinned(SN_MAIN)` throws until all three are filled, so a production build can require them.

| Constant | SN_MAIN | SN_SEPOLIA | Source |
|---|---|---|---|
| `tokens.usdc` | `0x033068F6…93b35fb`, 6 dp | `0x053b40a6…bfd5080`, 6 dp | main: `refill-worker/tools/kiosk-reference/convert-checks.js:12` (Circle); Sepolia: `SPIKES.md:124` |
| `tokens.strkbtc` | `0x0787150e…945b3135`, 8 dp | `0x018a6bbc…10e0a8ab2`, 8 dp (Garden testnet) | main: `SPIKES.md:65`, `convert-checks.js:13`; Sepolia: `SPIKES.md:14`, `:124` |
| `tokens.strk` | `0x04718f5a…287c938d`, 18 dp | same | `SPIKES.md:124`; mainnet use in `refill-worker/test/kiosk-conversion.test.js:30` |
| `avnu.exchange` / `classHash` | `0x04270219…80e93b0f` / `0x210cb660…2595fb1b` | `0x02c56e8b…2b4fe7c2` / `0x7f333137…f12679` | `SPIKES.md:83-84` (Sepolia also `:14`) |
| `avnu.routeLayout` | `mainnet` (`Route {sell_token, buy_token, swap: RouteSwap}`) | `legacy` (flat) | `SPIKES.md:109-117`; S1 = `SPIKES.md:167` |
| `avnu.hasLiquidity` | true | false (mock router on Sepolia) | `SPIKES.md:122` |
| `multi_route_swap` layout | `(sell, sell_amount u256, buy, buy_amount u256, buy_min u256, beneficiary, fee_bps u128, fee_recipient, routes)`; AVNU asserts `beneficiary == caller` | same | `SPIKES.md:93-103`; C1 in `SECURITY-REVIEW.md` |
| `garden.htlc` | `0x03ea2a07…94000631d0` | `0x5c99688a…a74742e` | `SPIKES.md:65`; Sepolia `:14`, `:163` |
| `garden.htlcClassHash` | `0x93efcd75…d55e05f` | same class | `SPIKES.md:126` |
| `garden.api` | `https://api.garden.finance/v2` | `https://testnet.api.garden.finance/v2` | `SPIKES.md:43`, `:163` (CORS `*`: `:11`, `:29-39`) |
| `garden.minSats` / `maxSats` | 10 000 / 500 000 000 | 500 / `null` (not recorded) | `SPIKES.md:65`; Sepolia `:163` |
| `garden.minTimelock` | `{source: 3600, bitcoin: 12}` | `null` (not measured) | `ARCHITECTURE.md:203` (not repeated in SPIKES.md) |
| `garden.sourceAsset` / `destinationAsset` | `starknet:strkbtc` / `bitcoin:btc` | `starknet_sepolia:strkbtc` / `bitcoin_testnet:btc` | `SPIKES.md:65`, `:163` |
| `pragma.oracle` / `classHash` | `0x2a85bd61…7fa875b` / `0x4d637021…f6d8e7` | `0x36031daa…fca131a` / `0x69f78c51…5a21efb` | `SPIKES.md:130` (Sepolia also `:14`) |
| `PRAGMA_PAIRS.BTC_USD` | `0x4254432f555344`, observed 8 dp, 10 sources | same | `SPIKES.md:15`, `:141`, `:143-153` |
| `PRAGMA_PAIRS.USDC_USD` | `0x555344432f555344`, observed 6 dp, 9 sources | same | `SPIKES.md:15`, `:137`, `:141` |
| `GET_DATA_MEDIAN_SELECTOR`, calldata `[0x0, pair]` | `0x24b869ce…b6ce59` | same | `SPIKES.md:15`, `:132` |
| `MAX_SOURCE_TIMELOCK` | 86 400 (unit fixed by the Phase 0 HTLC read) | 86 400 | N2: `ARCHITECTURE.md:212`, `SECURITY-REVIEW.md:352` |
| `rpcUrls` | `https://starknet-rpc.publicnode.com` | `https://starknet-sepolia-rpc.publicnode.com` | `SPIKES.md:5`; blastapi is dead (S5 = `SPIKES.md:171`) |
| `defaultWorker.npub` / `executorAddress` | `null` placeholders | `null` | N3: `SECURITY-REVIEW.md:353`; `ARCHITECTURE.md:275-276` |
| `dcaRegistry` | `null` until Phase 6b | `null` (override allowed) | `ARCHITECTURE.md:230`, §9 |
| `chainIdHex` | `0x534e5f4d41494e` | `0x534e5f5345504f4c4941` | shortstring of the chain id |
| `MEASURED_FEES` | AVNU 0.13–0.14 %; Garden 30 bps + 142 (bc1q) / 154 (bc1p) sats at 1 sat/vB; Spark claim ≈ 100 × feeRate | — | `ARCHITECTURE.md:220`, `refill-worker/tools/convert-probe/README.md:74-75` |

## Fixtures

| File | Content |
|---|---|
| `fixtures/avnu_abi_mainnet.json` | ABI of class `0x210cb6…fb1b`, fetched read-only with `starknet_getClass` on 2026-12-08 (`starknet_getClassHashAt` confirmed the live address still runs this class) |
| `fixtures/avnu_abi_sepolia.json` | ABI of class `0x7f3331…2679` (legacy `Route`) |
| `fixtures/pragma_oracle_abi.json` | ABI of mainnet class `0x4d6370…d8e7` |
| `fixtures/garden_htlc_abi.json` | ABI of class `0x93efcd…5e05f` (mainnet and Sepolia) |
| `fixtures/conversion.json` | Copy of `refill-worker/test/fixtures/conversion.json`: the 2026-10-31 AVNU build and Garden order (a must-pass case for viewer verification) |

### Findings from the fixtures (to resolve before Phase 3)

1. **Pragma `Option<u64>`.** In the committed ABI, `Some` is variant 0. The spot responses recorded in `SPIKES.md:136-139` end in `0x0, 0x0`, which is `Some(0)`, not `None` as SPIKES reads it. `decodeSpotMedian` maps `Some(0)` to "no expiration". `DcaRegistry` step 4 says "if `expiration_timestamp == Some(t)`, `assert now < t`". Implemented literally, that reverts on every spot read.
2. **AVNU route layout drift.** The 2026-10-31 mainnet build in `conversion.json` serializes its route in the **legacy flat** layout. The mainnet class read on 2026-12-08 expects the `RouteSwap` enum, so the router was probably upgraded in between (it is upgradeable, `SPIKES.md:88`). The worker must build routes for the class that is live, and the `convert.*` path should be re-probed. `convert-checks.js` is unaffected because it checks indices 0–10 only.
3. **RPC diversity.** §4.4 needs two RPCs from different operators per chain. Only one per chain is pinned so far (publicnode).

## Cairo: `cairo/` (`job_interface`)

Contents: `IScheduledJob { fn is_ready(job_id: felt252) -> (bool, u64); fn job_owner(job_id: felt252) -> ContractAddress; }` and the event `JobExecuted { #[key] job_id, #[key] executor }`. It uses edition `2024_07` and `starknet = "2.20.0"`, matching `refill-contracts/Scarb.toml`. Consume it with:

```toml
job_interface = { git = "https://github.com/k1elsalvador/starknet-worker-protocol", tag = "v0.1.0" }
```

## Development

```sh
npm install
npm test          # tsc build, then node --test (39 tests)
npm run typecheck # tsc --noEmit, including the compile-time checks in test/types/check.ts
cd cairo && scarb build
```

The tests reproduce `refill-worker/test/protocol.test.js` (Redemption hash) and the outside-execution vector from `refill-worker/test/kiosk-conversion.test.js` byte for byte. They also cover round trips for both envelope versions, every error code's v1 string, the mainnet placeholders, the override guard, the ABI fixtures, and the client against an in-memory relay.

License: Apache-2.0.
