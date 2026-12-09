/**
 * AVNU Exchange `multi_route_swap` types and calldata (SPIKES.md §3, fixtures/avnu_abi_*.json).
 *
 *   multi_route_swap(sell_token, sell_amount u256, buy_token, buy_amount u256, buy_min u256,
 *                    beneficiary, integrator_fee_bps u128, integrator_fee_recipient, routes: Array<Route>)
 *
 * AVNU asserts `beneficiary == caller` (SECURITY-REVIEW C1): a contract that swaps must name itself.
 * The MAINNET class uses `Route {sell_token, buy_token, swap: RouteSwap}` (S1); the Sepolia class uses
 * the legacy flat `Route`. The two serialize differently and must never be mixed.
 */

type Felt = string | bigint | number

export interface DirectSwap {
  exchangeAddress: Felt
  /** AVNU percent scale (10^12 = 100 %). */
  percent: Felt
  additionalSwapParams: Felt[]
}
export type AlternativeSwap = DirectSwap
export interface BranchSwap {
  principal: DirectSwap
  alternatives: AlternativeSwap[]
}
export type RouteSwap = { Direct: DirectSwap } | { Branch: BranchSwap }

/** Mainnet route (class 0x210cb6…fb1b). */
export interface Route {
  sellToken: Felt
  buyToken: Felt
  swap: RouteSwap
}

/** Legacy flat route (Sepolia class 0x7f3331…2679). */
export interface LegacyRoute {
  sellToken: Felt
  buyToken: Felt
  exchangeAddress: Felt
  percent: Felt
  additionalSwapParams: Felt[]
}

export const AVNU_PERCENT_100 = 10n ** 12n

const h = (x: Felt): string => '0x' + BigInt(x).toString(16)
const U128 = (1n << 128n) - 1n
const U256 = (1n << 256n) - 1n

/** u256 → `[low, high]`. */
export function u256(x: Felt): [string, string] {
  const n = BigInt(x)
  if (n < 0n || n > U256) throw new Error('u256 out of range')
  return [h(n & U128), h(n >> 128n)]
}

const direct = (d: DirectSwap): string[] => [h(d.exchangeAddress), h(d.percent), h(d.additionalSwapParams.length), ...d.additionalSwapParams.map(h)]

/** Serializes mainnet routes as `Array<Route>` (length prefix included). A Direct route is `sell, buy, 0, exchange, percent, len, params…`. */
export function serializeRoutes(routes: readonly Route[]): string[] {
  const out = [h(routes.length)]
  for (const r of routes) {
    out.push(h(r.sellToken), h(r.buyToken))
    if ('Direct' in r.swap) {
      out.push('0x0', ...direct(r.swap.Direct))
    } else {
      const b = r.swap.Branch
      out.push('0x1', ...direct(b.principal), h(b.alternatives.length), ...b.alternatives.flatMap(direct))
    }
  }
  return out
}

/** Serializes legacy (Sepolia) routes. */
export function serializeLegacyRoutes(routes: readonly LegacyRoute[]): string[] {
  return [h(routes.length), ...routes.flatMap((r) => [h(r.sellToken), h(r.buyToken), ...direct(r)])]
}

export interface MultiRouteSwapArgs {
  sellToken: Felt
  sellAmount: Felt
  buyToken: Felt
  buyAmount: Felt
  buyMin: Felt
  beneficiary: Felt
  integratorFeeBps?: Felt
  integratorFeeRecipient?: Felt
}

/** Calldata for `multi_route_swap` with the head layout `convert-checks.js:28-35` checks (indices 0–10). */
export function multiRouteSwapCalldata(a: MultiRouteSwapArgs, routes: readonly Route[] | { legacy: readonly LegacyRoute[] }): string[] {
  const fee = BigInt(a.integratorFeeBps ?? 0)
  if (fee < 0n || fee > U128) throw new Error('integrator fee out of range')
  return [
    h(a.sellToken),
    ...u256(a.sellAmount),
    h(a.buyToken),
    ...u256(a.buyAmount),
    ...u256(a.buyMin),
    h(a.beneficiary),
    h(fee),
    h(a.integratorFeeRecipient ?? 0),
    ...('legacy' in routes ? serializeLegacyRoutes(routes.legacy) : serializeRoutes(routes as readonly Route[])),
  ]
}

/** Head indices of `multi_route_swap` calldata (convert-checks.js). */
export const MULTI_ROUTE_SWAP_INDEX = {
  sellToken: 0,
  sellAmountLow: 1,
  buyToken: 3,
  buyMinLow: 6,
  beneficiary: 8,
  integratorFeeBps: 9,
  integratorFeeRecipient: 10,
  routesLength: 11,
} as const
