/**
 * Pragma oracle `get_data_median(DataType::SpotEntry(pair_id))` (SPIKES.md §4, fixtures/pragma_oracle_abi.json).
 * Return type `PragmaPricesResponse { price: u128, decimals: u32, last_updated_timestamp: u64,
 * num_sources_aggregated: u32, expiration_timestamp: Option<u64> }`.
 *
 * `decimals` is read from the response, never assumed (S2: BTC/USD has 8, USDC/USD has 6).
 *
 * Option encoding: in the committed ABI `core::option::Option<u64>` lists `Some` as variant 0 and
 * `None` as variant 1. The spot responses recorded in SPIKES.md end in `0x0, 0x0`, which is therefore
 * `Some(0)` (SPIKES reads it as "None + trailing 0"). Both mean "no expiration" for a spot entry, so
 * the decoder maps `Some(0)` to `null` and keeps the raw form in `expirationRaw`. Contract code must
 * not treat `Some(0)` as an expiry in the past.
 */

export const GET_DATA_MEDIAN_SELECTOR = '0x24b869ce68dd257b370701ca16e4aaf9c6483ff6805d04ba7661f3a0b6ce59'
const SPOT_ENTRY = 0n

export interface PragmaMedian {
  price: bigint
  decimals: number
  lastUpdated: number
  numSources: number
  /** Unix seconds, or `null` for no expiration (None or Some(0)). */
  expiration: number | null
  expirationRaw: { variant: 'Some'; value: bigint } | { variant: 'None' }
}

/** Calldata for `get_data_median(SpotEntry(pairId))`: `[0x0, pairId]`. */
export function spotMedianCalldata(pairId: string | bigint): string[] {
  return ['0x' + SPOT_ENTRY.toString(16), '0x' + BigInt(pairId).toString(16)]
}

const U32 = (1n << 32n) - 1n
const U64 = (1n << 64n) - 1n
const U128 = (1n << 128n) - 1n

function felt(x: string | bigint | undefined, name: string, max: bigint): bigint {
  if (x === undefined) throw new Error(`pragma: missing ${name}`)
  const n = BigInt(x)
  if (n < 0n || n > max) throw new Error(`pragma: ${name} out of range`)
  return n
}

/** Decodes the felts returned by `starknet_call`. Throws on anything malformed. */
export function decodeSpotMedian(result: readonly (string | bigint)[]): PragmaMedian {
  const price = felt(result[0], 'price', U128)
  const decimals = Number(felt(result[1], 'decimals', U32))
  const lastUpdated = Number(felt(result[2], 'last_updated_timestamp', U64))
  const numSources = Number(felt(result[3], 'num_sources_aggregated', U32))
  const variant = felt(result[4], 'expiration variant', 1n)
  let expirationRaw: PragmaMedian['expirationRaw']
  if (variant === 0n) {
    if (result.length !== 6) throw new Error('pragma: expected 6 felts for Some(expiration)')
    expirationRaw = { variant: 'Some', value: felt(result[5], 'expiration', U64) }
  } else {
    if (result.length !== 5) throw new Error('pragma: expected 5 felts for None')
    expirationRaw = { variant: 'None' }
  }
  const expiration = expirationRaw.variant === 'Some' && expirationRaw.value !== 0n ? Number(expirationRaw.value) : null
  return { price, decimals, lastUpdated, numSources, expiration, expirationRaw }
}

/** Age of the median in seconds at `nowS`. Only the timestamp detects staleness (the source count does not). */
export const medianAge = (m: PragmaMedian, nowS: number): number => nowS - m.lastUpdated
