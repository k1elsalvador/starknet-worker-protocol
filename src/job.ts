/** The generic job model (ARCHITECTURE.md §4.1). */

export type JobKind = 'refill' | 'dca' | (string & {})
export type Lane = 'fast' | 'slow'
export type JobState = 'idle' | 'scheduled' | 'executing' | 'submitted' | 'blocked' | 'done'
export type ReceiptStatus = 'ACCEPTED_ON_L2' | 'REVERTED' | 'DROPPED'

export const JOB_STATES: readonly JobState[] = ['idle', 'scheduled', 'executing', 'submitted', 'blocked', 'done']
export const LANES: readonly Lane[] = ['fast', 'slow']
export const RECEIPT_STATUSES: readonly ReceiptStatus[] = ['ACCEPTED_ON_L2', 'REVERTED', 'DROPPED']

/** Felts and amounts travel as decimal or 0x-hex strings; keys use canonical lowercase hex. */
export type Felt = string

export interface Receipt {
  jobKey: string
  /** Unix seconds. */
  at: number
  txHash: Felt
  blockNumber?: number
  eventIndex?: number
  status: ReceiptStatus
  feeFri: string
  maxFeeFri: string
  workerFee?: string
  /** Decoded event fields. A receipt is a pointer: viewers verify it on-chain (§4.4). */
  result: Record<string, unknown>
}

export interface Job {
  jobKey: string
  kind: JobKind
  registry: Felt
  classHash: Felt
  /** refill: the kiosk signer; dca: plan_id. */
  jobId: Felt
  owner: Felt
  schedule: { nextAt: number | null; deadline: number | null }
  /** slow = blocked (unfunded, reverting); exponential backoff up to 1 day. */
  lane: Lane
  state: JobState
  /** "allowance too low", "oracle_stale", "fee_too_low", "reverted x2", "executor paused", ... */
  blockedReason?: string
  reverts: number
  attempts: number
  lastError: string | null
  lastReceipt: Receipt | null
}

/** Canonical felt: lowercase 0x-hex without leading zeros. Throws on anything that is not a non-negative integer. */
export function canonicalFelt(x: string | bigint | number, name = 'value'): string {
  let n: bigint
  try {
    if (typeof x === 'string' && !/^(0x[0-9a-fA-F]+|[0-9]+)$/.test(x)) throw new Error()
    n = BigInt(x)
  } catch {
    throw new Error(`${name} is not a number`)
  }
  if (n < 0n) throw new Error(`${name} out of range`)
  return '0x' + n.toString(16)
}

const KIND = /^[a-z][a-z0-9_-]*$/
const CHAIN = /^[A-Z0-9_]+$/

export interface JobKeyParts {
  chainId: string
  kind: JobKind
  registry: string | bigint
  jobId: string | bigint
}

/** `"<chainId>:<kind>:<registry>:<jobId>"` with canonical hex, so equal jobs always get equal keys. */
export function jobKey({ chainId, kind, registry, jobId }: JobKeyParts): string {
  if (!CHAIN.test(chainId)) throw new Error('chainId must be a Starknet chain id such as SN_MAIN')
  if (!KIND.test(kind)) throw new Error('kind must be lowercase [a-z0-9_-]')
  return `${chainId}:${kind}:${canonicalFelt(registry, 'registry')}:${canonicalFelt(jobId, 'jobId')}`
}

export function parseJobKey(key: string): { chainId: string; kind: JobKind; registry: string; jobId: string } {
  const parts = key.split(':')
  if (parts.length !== 4) throw new Error('jobKey must have 4 parts')
  const [chainId, kind, registry, jobId] = parts as [string, string, string, string]
  const canonical = jobKey({ chainId, kind, registry, jobId })
  if (canonical !== key) throw new Error('jobKey is not canonical')
  return { chainId, kind, registry, jobId }
}
