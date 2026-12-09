import test from 'node:test'
import assert from 'node:assert/strict'
import { ec, hash, num } from 'starknet'
import {
  redemptionHash, parseU128, parseFelt, parseU64, verifyRedemptionSignature,
  outsideTypedData, outsideHash, ANY_CALLER,
} from '../dist/index.js'
import { deriveFromMnemonic } from './helpers/derive.js'

// Vector copied byte-for-byte from refill-worker/test/protocol.test.js
// (produced by refill-contracts' Cairo `redemption_hash` under snforge, chain SN_SEPOLIA).
test('SNIP-12 Redemption hash matches the Cairo contract', () => {
  const kiosk = '0x' + Buffer.from('kiosk_account').toString('hex')
  const h = redemptionHash({
    registry: '1870223149319389668473905394488463030892059172586309260945322563556047925702',
    chainId: 'SN_SEPOLIA', signer: '1234', redemptionId: '777', amount: 50_000_000n,
    recipient: kiosk, expiry: 1_000_600, epoch: 3,
  })
  assert.equal(BigInt(h).toString(), '535985014872557819795250610893489582101152690760500235788347708039573621195')
})

test('parseU128 rejects junk and overflow (refill-worker/test/protocol.test.js)', () => {
  assert.throws(() => parseU128('abc', 'x'))
  assert.throws(() => parseU128(String(1n << 128n), 'x'))
  assert.throws(() => parseU128('-1', 'x'))
  assert.equal(parseU128('50000000', 'x'), 50_000_000n)
})

test('felt parsers keep the exact refill-worker error strings', () => {
  assert.throws(() => parseFelt(null, 'registry'), { message: 'registry must be a string or number' })
  assert.throws(() => parseFelt('0xzz', 'signer'), { message: 'signer is not a number' })
  assert.throws(() => parseU64(String(1n << 64n), 'expiry'), { message: 'expiry out of range' })
  assert.equal(parseFelt('0x10', 'x'), 16n)
})

test('verifyRedemptionSignature accepts the real signature and nothing else', () => {
  const pk = '0x' + '1'.repeat(63)
  const signer = num.toHex(ec.starkCurve.getStarkKey(pk))
  const fields = {
    registry: '0x123', chainId: 'SN_SEPOLIA', signer, redemptionId: '0x777', amount: 50_000_000n,
    recipient: '0x' + Buffer.from('kiosk_account').toString('hex'), expiry: 1_000_600, epoch: 3,
  }
  const s = ec.starkCurve.sign(redemptionHash(fields), pk)
  const sig = { r: num.toHex(s.r), s: num.toHex(s.s) }
  assert.equal(verifyRedemptionSignature(fields, sig), true)
  assert.equal(verifyRedemptionSignature({ ...fields, amount: 50_000_001n }, sig), false)
  assert.equal(verifyRedemptionSignature(fields, { r: '0x1', s: sig.s }), false)
  assert.equal(verifyRedemptionSignature(fields, { r: 'junk', s: 'junk' }), false)
})

// Vector copied from refill-worker/test/kiosk-conversion.test.js ("outside-execution hash is pinned").
const M1 = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
test('SNIP-9 outside-execution hash is pinned (M1 account, fixed inputs)', () => {
  const k = deriveFromMnemonic(M1)
  const td = outsideTypedData('SN_MAIN', {
    nonce: '0x1234', executeAfter: 1000, executeBefore: 2000,
    calls: [{ to: '0x4718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d', selector: hash.getSelectorFromName('transfer'), calldata: [k.account, '1', '0'] }],
  })
  const h = outsideHash(k.account, td)
  assert.match(h, /^0x[0-9a-f]+$/)
  assert.equal(h, outsideHash(k.account, td))
  assert.equal(h, '0x513fdb3ea047c097796c6831e90cd1ab12f8cae564b0aff14bcd40d26a8b11c')
  assert.equal(td.message.Caller, ANY_CALLER)
})
