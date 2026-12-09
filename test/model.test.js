import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  jobKey, parseJobKey, canonicalFelt, JOB_STATES,
  decodeSpotMedian, spotMedianCalldata, medianAge, GET_DATA_MEDIAN_SELECTOR,
  serializeRoutes, serializeLegacyRoutes, multiRouteSwapCalldata, u256, AVNU_PERCENT_100, MULTI_ROUTE_SWAP_INDEX,
  selectStatus, parseStatusContent, PRAGMA_PAIRS, SN_MAIN,
} from '../dist/index.js'
import { hash } from 'starknet'

test('jobKey is canonical "<chainId>:<kind>:<registry>:<jobId>"', () => {
  const k = jobKey({ chainId: 'SN_MAIN', kind: 'dca', registry: '0x00ABC', jobId: '17' })
  assert.equal(k, 'SN_MAIN:dca:0xabc:0x11')
  assert.equal(jobKey({ chainId: 'SN_MAIN', kind: 'dca', registry: 2748n, jobId: '0x11' }), k)
  assert.deepEqual(parseJobKey(k), { chainId: 'SN_MAIN', kind: 'dca', registry: '0xabc', jobId: '0x11' })
  assert.throws(() => parseJobKey('SN_MAIN:dca:0x0abc:0x11'), /canonical/)
  assert.throws(() => jobKey({ chainId: 'SN_MAIN', kind: 'a:b', registry: '1', jobId: '1' }))
  assert.throws(() => canonicalFelt('-1'))
  assert.deepEqual([...JOB_STATES], ['idle', 'scheduled', 'executing', 'submitted', 'blocked', 'done'])
})

test('Pragma decoder reads decimals from the response (S2), SPIKES.md §4 raw results', () => {
  assert.equal(GET_DATA_MEDIAN_SELECTOR, hash.getSelectorFromName('get_data_median'))
  assert.deepEqual(spotMedianCalldata(PRAGMA_PAIRS.BTC_USD.id), ['0x0', '0x4254432f555344'])
  const btc = decodeSpotMedian(['0x4550d9052aa', '0x8', '0x6b186200', '0xa', '0x0', '0x0'])
  assert.equal(btc.price, 0x4550d9052aan)
  assert.equal(btc.decimals, 8)
  assert.equal((Number(btc.price) / 10 ** btc.decimals).toFixed(2), '47633.46') // SPIKES rounds to 2 dp
  assert.equal(btc.lastUpdated, 1796760064)
  assert.equal(btc.numSources, 10)
  assert.equal(btc.expiration, null)
  assert.deepEqual(btc.expirationRaw, { variant: 'Some', value: 0n }) // Option::Some is variant 0 in the ABI
  assert.equal(medianAge(btc, 1796760064 + 487), 487)
  const usdc = decodeSpotMedian(['0xf41c7', '0x6', '0x6b186200', '0x9', '0x0', '0x0'])
  assert.equal(usdc.decimals, 6)
  assert.equal(Number(usdc.price) / 10 ** usdc.decimals, 0.999879)
  assert.deepEqual(decodeSpotMedian(['0x1', '0x8', '0x1', '0x3', '0x1']).expirationRaw, { variant: 'None' })
  assert.equal(decodeSpotMedian(['0x1', '0x8', '0x1', '0x3', '0x0', '0x6b186300']).expiration, 0x6b186300)
  assert.throws(() => decodeSpotMedian(['0x1', '0x8', '0x1']))
  assert.throws(() => decodeSpotMedian(['0x1', '0x100000000', '0x1', '0x3', '0x1']))
})

test('AVNU mainnet Route serialization (S1): Direct = sell, buy, 0, exchange, percent, len, params', () => {
  const r = serializeRoutes([{ sellToken: '0xa', buyToken: '0xb', swap: { Direct: { exchangeAddress: '0xe', percent: AVNU_PERCENT_100, additionalSwapParams: ['0x1', '0x2'] } } }])
  assert.deepEqual(r, ['0x1', '0xa', '0xb', '0x0', '0xe', '0xe8d4a51000', '0x2', '0x1', '0x2'])
  const b = serializeRoutes([{ sellToken: 1, buyToken: 2, swap: { Branch: {
    principal: { exchangeAddress: 3, percent: 4, additionalSwapParams: [] },
    alternatives: [{ exchangeAddress: 5, percent: 6, additionalSwapParams: [7] }],
  } } }])
  assert.deepEqual(b, ['0x1', '0x1', '0x2', '0x1', '0x3', '0x4', '0x0', '0x1', '0x5', '0x6', '0x1', '0x7'])
  assert.deepEqual(u256((1n << 128n) + 5n), ['0x5', '0x1'])
})

test('multi_route_swap head matches the recorded mainnet AVNU build (indices 0-10)', () => {
  const fx = JSON.parse(readFileSync(new URL('../fixtures/conversion.json', import.meta.url)))
  const d = fx.avnu.calls[1].calldata
  const head = multiRouteSwapCalldata({
    sellToken: SN_MAIN.tokens.usdc.address, sellAmount: fx.avnu.sellAmount, buyToken: SN_MAIN.tokens.strkbtc.address,
    buyAmount: fx.avnu.buyAmount, buyMin: d[6], beneficiary: fx.account,
  }, []).slice(0, MULTI_ROUTE_SWAP_INDEX.routesLength)
  assert.deepEqual(head, d.slice(0, 11).map((x) => '0x' + BigInt(x).toString(16)))
  // The 2026-10-31 build's routes are in the LEGACY flat layout (exchange right after buy_token, no variant felt).
  const legacy = serializeLegacyRoutes([{ sellToken: d[12], buyToken: d[13], exchangeAddress: d[14], percent: d[15], additionalSwapParams: d.slice(17) }])
  assert.deepEqual(legacy, d.slice(11).map((x) => '0x' + BigInt(x).toString(16)))
})

const PK = 'a'.repeat(64)
const content = {
  app: 'starknet-job-worker', name: 'K1', version: '0.1.0', protocol: 2, chainId: 'SN_SEPOLIA', gasOk: true, paused: false,
  adapters: [{ kind: 'dca', classHashes: ['0x1'] }], feePolicy: { feePerBuyUsdc: '0.05', minAmountInUsdc: '20' }, at: 1_800_000_000_000,
}
const ev = (o = {}) => ({ id: 'e1', kind: 39930, pubkey: PK, created_at: 1_800_000_000, tags: [['d', 'status'], ['expiration', '1800000180']], content: JSON.stringify(content), ...o })

test('status selection: pinned pubkey + d tag, no gas balance passes through (L4)', () => {
  const now = 1_800_000_010
  assert.deepEqual(selectStatus(ev(), PK, now).status, content)
  assert.equal(selectStatus(ev({ pubkey: 'b'.repeat(64) }), PK, now), null)
  assert.equal(selectStatus(ev({ tags: [['d', 'other']] }), PK, now), null)
  assert.equal(selectStatus(ev({ tags: [] }), PK, now), null)
  assert.equal(selectStatus(ev({ kind: 30000 }), PK, now), null)
  assert.equal(selectStatus(ev(), PK, 1_800_000_200), null) // expired
  const leaky = parseStatusContent(JSON.stringify({ ...content, gasBalance: '123', workerAddress: '0x9', registries: ['0x1'] }))
  assert.deepEqual(Object.keys(leaky).sort(), Object.keys(content).sort())
  assert.equal(parseStatusContent(JSON.stringify({ ...content, feePolicy: { feePerBuyUsdc: 'free', minAmountInUsdc: '20' } })), null)
})
