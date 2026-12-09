/**
 * Starknet Sepolia constants. Committed source; `VITE_*_SN_SEPOLIA` overrides are honoured for this
 * chain only (see `resolveChainConstants`). Sources for every value are listed in README.md.
 */
import type { ChainConstants } from './types.js'

export const SN_SEPOLIA = {
  chainId: 'SN_SEPOLIA',
  chainIdHex: '0x534e5f5345504f4c4941',
  tokens: {
    usdc: { address: '0x053b40a647cedfca6ca84f542a0fe36736031905a9639a7f19a3c1e66bfd5080', decimals: 6, symbol: 'USDC' },
    // Garden-testnet strkBTC (`starknet_sepolia:strkbtc`)
    strkbtc: { address: '0x018a6bbc4b0c05135af4a1ff8251687d689b64609bbd79b7cb044f410e0a8ab2', decimals: 8, symbol: 'strkBTC' },
    strk: { address: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d', decimals: 18, symbol: 'STRK' },
  },
  avnu: {
    exchange: '0x02c56e8b00dbe2a71e57472685378fc8988bba947e9a99b26a00fade2b4fe7c2',
    classHash: '0x7f3331378862ed0a10f8c3d49f4650eb845af48f1c8120591a43da8f6f12679',
    routeLayout: 'legacy', // cannot execute mainnet-shaped calldata: Sepolia DCA uses a mock router
    hasLiquidity: false,
  },
  garden: {
    htlc: '0x5c99688ad95e9a8edb7f17bdb4ec1c0a89858359fc47db6b432cfe62a74742e',
    htlcClassHash: '0x93efcd7508e33269b9469c693935660c65c37bf43ec7e9ef692aa9fd55e05f', // same class as mainnet
    api: 'https://testnet.api.garden.finance/v2',
    sourceAsset: 'starknet_sepolia:strkbtc',
    destinationAsset: 'bitcoin_testnet:btc',
    minSats: 500,
    maxSats: null, // not recorded
    minTimelock: null, // not measured on testnet
  },
  pragma: {
    oracle: '0x36031daa264c24520b11d93af622c848b2499b66b41d611bac95e13cfca131a',
    classHash: '0x69f78c514b85543dbbc056a539e6b007cc37300892889be9d7ce9d5d5a21efb',
  },
  MAX_SOURCE_TIMELOCK: 86400,
  rpcUrls: ['https://starknet-sepolia-rpc.publicnode.com'],
  defaultWorker: { npub: null, executorAddress: null },
  dcaRegistry: null,
} as const satisfies ChainConstants
