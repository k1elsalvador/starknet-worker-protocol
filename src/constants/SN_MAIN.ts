/**
 * Starknet mainnet constants. COMMITTED SOURCE (N4): change them only by a reviewed commit, never
 * by an environment variable. Sources for every value are listed in README.md.
 */
import type { MainnetConstants } from './types.js'

export const SN_MAIN = {
  chainId: 'SN_MAIN',
  chainIdHex: '0x534e5f4d41494e',
  tokens: {
    usdc: { address: '0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb', decimals: 6, symbol: 'USDC' },
    strkbtc: { address: '0x0787150e306e6eae6e3f79dea881770e8bbff2c1b8eb490f969669ee945b3135', decimals: 8, symbol: 'strkBTC' },
    strk: { address: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d', decimals: 18, symbol: 'STRK' },
  },
  avnu: {
    exchange: '0x04270219d365d6b017231b52e92b3fb5d7c8378b05e9abc97724537a80e93b0f',
    classHash: '0x210cb6607c5d290d71584040936e0c429618c2d08765e5f7ccb71252595fb1b',
    routeLayout: 'mainnet',
    hasLiquidity: true,
  },
  garden: {
    htlc: '0x03ea2a07a13b899994c25da0ff2c68815468a4e4cc00a3eb8b15be94000631d0',
    htlcClassHash: '0x93efcd7508e33269b9469c693935660c65c37bf43ec7e9ef692aa9fd55e05f',
    api: 'https://api.garden.finance/v2',
    sourceAsset: 'starknet:strkbtc',
    destinationAsset: 'bitcoin:btc',
    minSats: 10_000,
    maxSats: 500_000_000,
    minTimelock: { source: 3600, bitcoin: 12 },
  },
  pragma: {
    oracle: '0x2a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b',
    classHash: '0x4d6370214accdaac8cc249db34a916c92464235b87cf03641a85889d2f6d8e7',
  },
  MAX_SOURCE_TIMELOCK: 86400,
  rpcUrls: ['https://starknet-rpc.publicnode.com'],
  defaultWorker: {
    npub: null, // placeholder: K1 generates the production worker identity (needs user approval)
    executorAddress: null, // placeholder: gas account or executor forwarder, decided at Phase 6b (N11)
  },
  dcaRegistry: null, // placeholder: deployed in Phase 6b
} as const satisfies MainnetConstants
