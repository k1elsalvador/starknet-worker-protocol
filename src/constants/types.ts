/** Shape of the committed per-chain constants (ARCHITECTURE.md §6.1, N3/N4). */

export type Hex = `0x${string}`
export type Npub = `npub1${string}`
export type StarknetChainId = 'SN_MAIN' | 'SN_SEPOLIA'

export interface TokenInfo {
  readonly address: Hex
  readonly decimals: number
  readonly symbol: string
}

export interface ChainConstants {
  readonly chainId: StarknetChainId
  /** The chain id as a felt (shortstring). */
  readonly chainIdHex: Hex
  readonly tokens: {
    readonly usdc: TokenInfo
    readonly strkbtc: TokenInfo
    readonly strk: TokenInfo
  }
  readonly avnu: {
    readonly exchange: Hex
    readonly classHash: Hex
    /** `mainnet` = `Route {sell_token, buy_token, swap: RouteSwap}`; `legacy` = flat Route (Sepolia). */
    readonly routeLayout: 'mainnet' | 'legacy'
    /** AVNU's API has liquidity sources on this chain (Sepolia: none, use a mock router). */
    readonly hasLiquidity: boolean
  }
  readonly garden: {
    readonly htlc: Hex
    readonly htlcClassHash: Hex
    readonly api: string
    readonly sourceAsset: string
    readonly destinationAsset: string
    readonly minSats: number
    /** `null` where not recorded. */
    readonly maxSats: number | null
    /** `assets.min_timelock` for the Starknet source and the Bitcoin destination; `null` where not measured. */
    readonly minTimelock: { readonly source: number; readonly bitcoin: number } | null
  }
  readonly pragma: {
    readonly oracle: Hex
    readonly classHash: Hex
  }
  /**
   * Upper bound on `source_swap.timelock` a viewer accepts before signing a sweep (N2): 2 × the
   * 43 200 observed on the fixture order. Unit (blocks vs seconds) is fixed by the Phase 0 HTLC read.
   */
  readonly MAX_SOURCE_TIMELOCK: 86400
  /** Bundled RPCs; must be run by different operators for receipt cross-checks. Never blastapi (dead). */
  readonly rpcUrls: readonly string[]
  /**
   * The K1 worker, pinned (N3). `null` until K1 generates the production identity; never `undefined`.
   * An `executorAddress` from `info`/39930 is trusted only when signed by this npub.
   */
  readonly defaultWorker: {
    readonly npub: Npub | null
    readonly executorAddress: Hex | null
  }
  /** `DcaRegistry` singleton; `null` until deployed (Phase 6b on mainnet). */
  readonly dcaRegistry: Hex | null
}

/** Keys that are allowed to be `null` in the committed constants of a chain. */
export type PlaceholderPath = 'defaultWorker.npub' | 'defaultWorker.executorAddress' | 'dcaRegistry'

/** Mainnet must carry every measured value (no `null` Garden limits). */
export interface MainnetConstants extends ChainConstants {
  readonly chainId: 'SN_MAIN'
  readonly garden: ChainConstants['garden'] & {
    readonly maxSats: number
    readonly minTimelock: { readonly source: number; readonly bitcoin: number }
  }
}

/** What a production (Phase 6b) mainnet build must have: every placeholder filled. */
export type PinnedChainConstants = ChainConstants & {
  readonly defaultWorker: { readonly npub: Npub; readonly executorAddress: Hex }
  readonly dcaRegistry: Hex
}
