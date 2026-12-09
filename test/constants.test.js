import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  SN_MAIN, SN_SEPOLIA, CHAINS, nullPaths, missingPins, assertPinned, assertNoMainnetOverride, resolveChainConstants,
  PRAGMA_PAIRS, MAX_SOURCE_TIMELOCK, BANNED_RPC_HOSTS, getChainConstants,
} from '../dist/index.js'

const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)))
const fx = json('../fixtures/conversion.json')
const eq = (a, b) => BigInt(a) === BigInt(b)

test('SN_MAIN has no null except the listed placeholders', () => {
  assert.deepEqual(nullPaths(SN_MAIN).sort(), ['dcaRegistry', 'defaultWorker.executorAddress', 'defaultWorker.npub'])
  assert.deepEqual(missingPins(SN_MAIN).sort(), ['dcaRegistry', 'defaultWorker.executorAddress', 'defaultWorker.npub'])
  assert.throws(() => assertPinned(SN_MAIN), /not pinned yet/)
  // and nothing is undefined anywhere
  const walk = (o, p = '') => Object.entries(o).forEach(([k, v]) => {
    assert.notEqual(v, undefined, `${p}${k}`)
    if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, `${p}${k}.`)
  })
  walk(SN_MAIN)
})

test('mainnet values match the convert-checks PINNED table and the recorded AVNU/Garden fixture', () => {
  // refill-worker/tools/kiosk-reference/convert-checks.js:10-17
  assert.equal(SN_MAIN.tokens.usdc.address, '0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb')
  assert.equal(SN_MAIN.tokens.strkbtc.address, '0x0787150e306e6eae6e3f79dea881770e8bbff2c1b8eb490f969669ee945b3135')
  assert.equal(SN_MAIN.avnu.exchange, '0x04270219d365d6b017231b52e92b3fb5d7c8378b05e9abc97724537a80e93b0f')
  assert.equal(SN_MAIN.garden.htlc, '0x03ea2a07a13b899994c25da0ff2c68815468a4e4cc00a3eb8b15be94000631d0')
  const [approve, swap] = fx.avnu.calls
  assert.ok(eq(approve.contractAddress, SN_MAIN.tokens.usdc.address))
  assert.ok(eq(swap.contractAddress, SN_MAIN.avnu.exchange))
  assert.ok(eq(swap.calldata[3], SN_MAIN.tokens.strkbtc.address))
  assert.ok(eq(fx.garden.record.source_swap.htlc_address, SN_MAIN.garden.htlc))
  assert.ok(eq(fx.garden.record.source_swap.token_address, SN_MAIN.tokens.strkbtc.address))
  // N2: the fixture order's timelock fits the bound (the old 2 × min_timelock would have refused it)
  assert.ok(Number(fx.garden.record.source_swap.timelock) <= MAX_SOURCE_TIMELOCK)
  assert.ok(Number(fx.garden.record.source_swap.timelock) > 2 * SN_MAIN.garden.minTimelock.source)
})

test('pinned scalar facts', () => {
  assert.equal(SN_MAIN.MAX_SOURCE_TIMELOCK, 86400)
  assert.equal(SN_SEPOLIA.MAX_SOURCE_TIMELOCK, 86400)
  assert.equal(PRAGMA_PAIRS.BTC_USD.id, '0x4254432f555344')
  assert.equal(BigInt(PRAGMA_PAIRS.BTC_USD.id), 18669995996566340n)
  assert.equal(PRAGMA_PAIRS.USDC_USD.id, '0x555344432f555344')
  assert.equal(Buffer.from(PRAGMA_PAIRS.BTC_USD.id.slice(2), 'hex').toString(), 'BTC/USD')
  assert.equal(Buffer.from(SN_MAIN.chainIdHex.slice(2), 'hex').toString(), 'SN_MAIN')
  assert.equal(Buffer.from(SN_SEPOLIA.chainIdHex.slice(2), 'hex').toString(), 'SN_SEPOLIA')
  assert.equal(SN_MAIN.garden.minSats, 10_000)
  assert.deepEqual(SN_MAIN.garden.minTimelock, { source: 3600, bitcoin: 12 })
  assert.equal(SN_SEPOLIA.avnu.routeLayout, 'legacy')
  assert.equal(getChainConstants('SN_MAIN'), SN_MAIN)
  assert.throws(() => getChainConstants('SN_GOERLI'))
})

test('S5: no blastapi anywhere in the default RPCs; all https', () => {
  for (const c of Object.values(CHAINS)) {
    assert.ok(c.rpcUrls.length > 0)
    for (const u of c.rpcUrls) {
      const url = new URL(u)
      assert.equal(url.protocol, 'https:')
      assert.ok(!BANNED_RPC_HOSTS.includes(url.hostname))
      assert.ok(!u.includes('blastapi'))
    }
  }
})

test('ABI fixtures are the pinned classes and carry the expected types (S1)', () => {
  const am = json('../fixtures/avnu_abi_mainnet.json')
  const as = json('../fixtures/avnu_abi_sepolia.json')
  const pr = json('../fixtures/pragma_oracle_abi.json')
  const gh = json('../fixtures/garden_htlc_abi.json')
  assert.equal(am.classHash, SN_MAIN.avnu.classHash)
  assert.equal(as.classHash, SN_SEPOLIA.avnu.classHash)
  assert.equal(pr.classHash, SN_MAIN.pragma.classHash)
  assert.equal(gh.classHash, SN_MAIN.garden.htlcClassHash)
  assert.equal(gh.classHash, SN_SEPOLIA.garden.htlcClassHash)
  const find = (abi, name) => abi.abi.find((e) => e.name === name)
  assert.deepEqual(find(am, 'avnu::models::Route').members.map((m) => m.name), ['sell_token', 'buy_token', 'swap'])
  assert.deepEqual(find(am, 'avnu::models::RouteSwap').variants.map((v) => v.name), ['Direct', 'Branch'])
  assert.deepEqual(find(as, 'avnu::models::Route').members.map((m) => m.name), ['sell_token', 'buy_token', 'exchange_address', 'percent', 'additional_swap_params'])
  assert.deepEqual(find(pr, 'core::option::Option::<core::integer::u64>').variants.map((v) => v.name), ['Some', 'None'])
  const fns = (abi) => abi.abi.flatMap((e) => (e.type === 'interface' ? e.items : [e])).filter((e) => e.type === 'function').map((f) => f.name)
  for (const f of ['initiate', 'refund', 'get_order', 'initiate_with_destination_data', 'initiate_with_signature']) assert.ok(fns(gh).includes(f), f)
  assert.ok(fns(am).includes('multi_route_swap'))
  assert.ok(fns(pr).includes('get_data_median'))
})

test('assertNoMainnetOverride throws on VITE_DCA_REGISTRY_SN_MAIN (N4)', () => {
  assert.throws(() => assertNoMainnetOverride({ VITE_DCA_REGISTRY_SN_MAIN: '0x1234' }), /VITE_DCA_REGISTRY_SN_MAIN/)
  assert.throws(() => assertNoMainnetOverride({ VITE_RPC_URLS_SN_MAIN: 'https://evil.example' }), /N4/)
  assert.throws(() => assertNoMainnetOverride({ VITE_SN_MAIN_WORKER_NPUB: 'npub1x' }))
  assert.doesNotThrow(() => assertNoMainnetOverride({ VITE_DCA_REGISTRY_SN_SEPOLIA: '0x1', VITE_DCA_REGISTRY_SN_MAIN: '' }))
  assert.doesNotThrow(() => assertNoMainnetOverride({ VITE_DCA_REGISTRY_SN_MAIN: undefined, PATH: '/usr/bin' }))
  // resolve refuses to build anything while a mainnet override exists, even for Sepolia
  assert.throws(() => resolveChainConstants('SN_SEPOLIA', { VITE_DCA_REGISTRY_SN_MAIN: '0x1' }))
})

test('resolveChainConstants honours overrides on Sepolia only', () => {
  const s = resolveChainConstants('SN_SEPOLIA', {
    VITE_DCA_REGISTRY_SN_SEPOLIA: '0xabc',
    VITE_RPC_URLS_SN_SEPOLIA: 'https://a.example/rpc, https://b.example/rpc',
  })
  assert.equal(s.dcaRegistry, '0xabc')
  assert.deepEqual([...s.rpcUrls], ['https://a.example/rpc', 'https://b.example/rpc'])
  assert.equal(SN_SEPOLIA.dcaRegistry, null) // committed source untouched
  assert.equal(resolveChainConstants('SN_MAIN', { VITE_DCA_REGISTRY_SN_SEPOLIA: '0xabc' }), SN_MAIN)
  assert.throws(() => resolveChainConstants('SN_SEPOLIA', { VITE_DCA_REGISTRY_SN_SEPOLIA: 'not-hex' }))
  assert.throws(() => resolveChainConstants('SN_SEPOLIA', { VITE_RPC_URLS_SN_SEPOLIA: 'http://plain.example' }))
  assert.throws(() => resolveChainConstants('SN_SEPOLIA', { VITE_RPC_URLS_SN_SEPOLIA: 'https://starknet-mainnet.public.blastapi.io' }))
})
