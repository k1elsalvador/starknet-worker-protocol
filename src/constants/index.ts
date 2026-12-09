/**
 * Pinned per-chain constants (committed source, ARCHITECTURE.md §6.1) and the build-time guard that
 * keeps mainnet values out of reach of CI variables (N4).
 */
import { SN_MAIN } from './SN_MAIN.js'
import { SN_SEPOLIA } from './SN_SEPOLIA.js'
import type { ChainConstants, Hex, PinnedChainConstants, PlaceholderPath, StarknetChainId } from './types.js'

export * from './types.js'
export { SN_MAIN, SN_SEPOLIA }

export const CHAINS = { SN_MAIN, SN_SEPOLIA } as const satisfies Record<StarknetChainId, ChainConstants>

export const isChainId = (x: unknown): x is StarknetChainId => x === 'SN_MAIN' || x === 'SN_SEPOLIA'

export function getChainConstants<C extends StarknetChainId>(chain: C): (typeof CHAINS)[C] {
  if (!isChainId(chain)) throw new Error(`unknown chain ${String(chain)}`)
  return CHAINS[chain]
}

/** Pragma pair ids (Cairo shortstrings). Decimals are what was observed: ALWAYS read them from the response (S2). */
export const PRAGMA_PAIRS = {
  BTC_USD: { id: '0x4254432f555344', observedDecimals: 8, observedSources: 10 },
  USDC_USD: { id: '0x555344432f555344', observedDecimals: 6, observedSources: 9 },
} as const

/** Same on every chain (N2). */
export const MAX_SOURCE_TIMELOCK = 86400 as const

/** Never ship these as RPCs (S5: blastapi answers every call with -32000 "no longer available"). */
export const BANNED_RPC_HOSTS: readonly string[] = ['starknet-mainnet.public.blastapi.io']

/** Measured costs (informational, for UI copy and estimates; ARCHITECTURE.md §5.2, convert-probe/README.md). */
export const MEASURED_FEES = {
  avnuSwapPct: { min: 0.13, max: 0.14 },
  gardenBps: 30,
  /** Garden fixed BTC miner cost at 1 sat/vB, by destination script. */
  gardenFixedSatsAt1SatVb: { p2wpkh: 142, p2tr: 154 },
  /** Spark claim ≈ 100 × feeRate sats. */
  sparkClaimVbytes: 100,
} as const

// ------------------------------------------------------------------ placeholders

const PLACEHOLDERS: readonly PlaceholderPath[] = ['defaultWorker.npub', 'defaultWorker.executorAddress', 'dcaRegistry']

/** Lists every `null` leaf in a constants object (dot paths). */
export function nullPaths(obj: unknown, prefix = ''): string[] {
  if (obj === null) return [prefix]
  if (typeof obj !== 'object' || Array.isArray(obj)) return []
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => nullPaths(v, prefix ? `${prefix}.${k}` : k))
}

/** The placeholders still `null` for a chain (empty once Phase 6b is done). */
export const missingPins = (c: ChainConstants): PlaceholderPath[] =>
  PLACEHOLDERS.filter((p) => nullPaths(c).includes(p))

/** For production builds that require the K1 worker and the registry: throws while a placeholder is `null`. */
export function assertPinned(c: ChainConstants): asserts c is PinnedChainConstants {
  const missing = missingPins(c)
  if (missing.length) throw new Error(`${c.chainId}: not pinned yet: ${missing.join(', ')}`)
}

// ------------------------------------------------------------------ build-time override guard (N4)

/** Any `VITE_…SN_MAIN…` variable, e.g. `VITE_DCA_REGISTRY_SN_MAIN`, `VITE_RPC_URLS_SN_MAIN`. */
const MAINNET_OVERRIDE = /^VITE_(?:.*_)?SN_MAIN(?:_.*)?$/

export type EnvLike = Record<string, string | boolean | undefined>

/**
 * Throws if the environment tries to override a mainnet constant. Call it from `vite.config.ts`
 * (`assertNoMainnetOverride(loadEnv(mode, process.cwd(), 'VITE_'))`) so such a build FAILS.
 * Empty values are ignored (an unset CI variable often arrives as "").
 */
export function assertNoMainnetOverride(env: EnvLike): void {
  const bad = Object.keys(env).filter((k) => MAINNET_OVERRIDE.test(k) && env[k] !== undefined && env[k] !== '')
  if (bad.length) {
    throw new Error(
      `Mainnet constants are committed source and cannot be overridden from the environment (N4): ${bad.join(', ')}. ` +
        'Change starknet-worker-protocol/src/constants/SN_MAIN.ts in a reviewed commit instead.',
    )
  }
}

const HEX_FELT = /^0x[0-9a-fA-F]{1,64}$/

function checkRpcUrl(u: string): string {
  let url: URL
  try {
    url = new URL(u)
  } catch {
    throw new Error(`not a URL: ${u}`)
  }
  if (url.protocol !== 'https:') throw new Error(`RPC must be https: ${u}`)
  if (BANNED_RPC_HOSTS.includes(url.hostname)) throw new Error(`RPC host is banned (dead): ${url.hostname}`)
  return u
}

/**
 * Constants for `chain` with environment overrides applied, for non-mainnet chains only:
 * `VITE_DCA_REGISTRY_<CHAIN>` (hex address) and `VITE_RPC_URLS_<CHAIN>` (comma-separated https URLs).
 * Always runs `assertNoMainnetOverride` first, whatever chain is requested.
 */
export function resolveChainConstants(chain: StarknetChainId, env: EnvLike = {}): ChainConstants {
  assertNoMainnetOverride(env)
  const base: ChainConstants = getChainConstants(chain)
  if (chain === 'SN_MAIN') return base
  const str = (k: string): string | undefined => {
    const v = env[k]
    return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined
  }
  const registry = str(`VITE_DCA_REGISTRY_${chain}`)
  const rpcs = str(`VITE_RPC_URLS_${chain}`)
  if (registry !== undefined && !HEX_FELT.test(registry)) throw new Error(`VITE_DCA_REGISTRY_${chain} is not a hex address`)
  return Object.freeze({
    ...base,
    dcaRegistry: (registry as Hex | undefined) ?? base.dcaRegistry,
    rpcUrls: rpcs ? Object.freeze(rpcs.split(',').map((s) => checkRpcUrl(s.trim()))) : base.rpcUrls,
  })
}

/** Garden API base for a chain (mainnet / testnet). */
export const gardenApi = (chain: StarknetChainId): string => getChainConstants(chain).garden.api
