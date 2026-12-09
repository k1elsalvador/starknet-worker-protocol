/**
 * SNIP-12 helpers, moved without behavioural change from
 *   refill-worker/src/protocol.js            (Redemption typed data, hash, signature check, felt parsers)
 *   refill-worker/tools/kiosk-reference/outside.js  (SNIP-9 v2 outside-execution typed data and hash)
 * Both outputs are pinned by vectors in test/snip12.test.js (copied from refill-worker/test).
 * Do not "improve" the typed data: kiosks sign exactly this.
 */
import { ec, num, typedData, type TypedData } from 'starknet'

export const PROTOCOL_VERSION = 1

const U128_MAX = (1n << 128n) - 1n
const U64_MAX = (1n << 64n) - 1n
const FELT_MAX = (1n << 251n) + 17n * (1n << 192n) // < STARK prime

export type BigNumberish = string | number | bigint

/** Parses a decimal or 0x-hex string/number into a bigint, or throws. */
export function parseUint(value: unknown, name: string, max: bigint = FELT_MAX): bigint {
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error(`${name} must be a string or number`)
  if (typeof value === 'string' && !/^(0x[0-9a-fA-F]+|[0-9]+)$/.test(value)) throw new Error(`${name} is not a number`)
  const n = BigInt(value)
  if (n < 0n || n > max) throw new Error(`${name} out of range`)
  return n
}

export const parseFelt = (v: unknown, name: string): bigint => parseUint(v, name)
export const parseU128 = (v: unknown, name: string): bigint => parseUint(v, name, U128_MAX)
export const parseU64 = (v: unknown, name: string): bigint => parseUint(v, name, U64_MAX)

export const hex = (n: BigNumberish): string => num.toHex(n)
export const sameAddress = (a: BigNumberish, b: BigNumberish): boolean => BigInt(a) === BigInt(b)

// ------------------------------------------------------------------ Redemption (RefillRegistry)

export interface RedemptionFields {
  registry: BigNumberish
  /** 'SN_MAIN' | 'SN_SEPOLIA' (shortstring). */
  chainId: string
  /** The kiosk's STARK public key (x-coordinate); the typed data calls it `machine`. */
  signer: BigNumberish
  redemptionId: BigNumberish
  amount: BigNumberish
  /** The kiosk's own account: recipient AND the SNIP-12 signing account. */
  recipient: BigNumberish
  expiry: BigNumberish
  epoch: BigNumberish
}

/**
 * SNIP-12 (revision 1) typed data for a redemption. Must match
 * refill-contracts/src/refill_registry.cairo exactly.
 */
export function redemptionTypedData({ registry, chainId, signer, redemptionId, amount, recipient, expiry, epoch }: RedemptionFields): TypedData {
  return {
    types: {
      StarknetDomain: [
        { name: 'name', type: 'shortstring' },
        { name: 'version', type: 'shortstring' },
        { name: 'chainId', type: 'shortstring' },
        { name: 'revision', type: 'shortstring' },
      ],
      Redemption: [
        { name: 'registry', type: 'ContractAddress' },
        { name: 'machine', type: 'felt' },
        { name: 'id', type: 'felt' },
        { name: 'amount', type: 'u128' },
        { name: 'recipient', type: 'ContractAddress' },
        { name: 'expiry', type: 'u128' },
        { name: 'epoch', type: 'u128' },
      ],
    },
    primaryType: 'Redemption',
    domain: { name: 'K1Refill', version: 'v1', chainId, revision: '1' },
    message: {
      registry: hex(BigInt(registry)),
      machine: hex(BigInt(signer)),
      id: hex(BigInt(redemptionId)),
      amount: BigInt(amount).toString(),
      recipient: hex(BigInt(recipient)),
      expiry: BigInt(expiry).toString(),
      epoch: BigInt(epoch).toString(),
    },
  }
}

export function redemptionHash(fields: RedemptionFields): string {
  return hex(BigInt(typedData.getMessageHash(redemptionTypedData(fields), fields.recipient)))
}

/**
 * Verifies the kiosk's STARK signature locally. Public keys are x-coordinates only, so both
 * y parities are tried (ECDSA verification over the hash is valid for exactly the real one).
 * Never throws: malformed signatures or hashes outside the signable range are simply invalid.
 */
export function verifyRedemptionSignature(fields: RedemptionFields, sig: { r: BigNumberish; s: BigNumberish }): boolean {
  try {
    const hash = BigInt(redemptionHash(fields))
    const signature = new ec.starkCurve.Signature(BigInt(sig.r), BigInt(sig.s))
    const x = BigInt(fields.signer).toString(16).padStart(64, '0')
    return ['02', '03'].some((prefix) => {
      try {
        return ec.starkCurve.verify(signature, hash.toString(16).padStart(64, '0'), prefix + x)
      } catch {
        return false
      }
    })
  } catch {
    return false
  }
}

// ------------------------------------------------------------------ SNIP-9 v2 outside execution

export const ANY_CALLER = '0x414e595f43414c4c4552' // shortstring 'ANY_CALLER'

export const OUTSIDE_TYPES = {
  StarknetDomain: [
    { name: 'name', type: 'shortstring' },
    { name: 'version', type: 'shortstring' },
    { name: 'chainId', type: 'shortstring' },
    { name: 'revision', type: 'shortstring' },
  ],
  OutsideExecution: [
    { name: 'Caller', type: 'ContractAddress' },
    { name: 'Nonce', type: 'felt' },
    { name: 'Execute After', type: 'u128' },
    { name: 'Execute Before', type: 'u128' },
    { name: 'Calls', type: 'Call*' },
  ],
  Call: [
    { name: 'To', type: 'ContractAddress' },
    { name: 'Selector', type: 'selector' },
    { name: 'Calldata', type: 'felt*' },
  ],
}

export interface OutsideCallInput {
  to: string
  /** Hex felt selector. */
  selector: string
  calldata: BigNumberish[]
}

export interface OutsideExecutionInput {
  caller?: string
  nonce: BigNumberish
  executeAfter: BigNumberish
  executeBefore: BigNumberish
  calls: OutsideCallInput[]
}

/** `chain`: 'SN_MAIN' | 'SN_SEPOLIA'. */
export const outsideTypedData = (chain: string, { caller = ANY_CALLER, nonce, executeAfter, executeBefore, calls }: OutsideExecutionInput): TypedData => ({
  types: OUTSIDE_TYPES,
  primaryType: 'OutsideExecution',
  domain: { name: 'Account.execute_from_outside', version: '2', chainId: chain, revision: '1' },
  message: {
    Caller: caller,
    Nonce: nonce,
    'Execute After': executeAfter,
    'Execute Before': executeBefore,
    Calls: calls.map((c) => ({ To: c.to, Selector: c.selector, Calldata: c.calldata })),
  },
})

export const outsideHash = (account: BigNumberish, td: TypedData): string => typedData.getMessageHash(td, account)
