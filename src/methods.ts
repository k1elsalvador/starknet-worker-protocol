/**
 * Typed params and results of every method (ARCHITECTURE.md §3.4, refill-worker/docs/REFILL-PROTOCOL.md).
 * All felts and amounts are decimal or 0x-hex strings on the wire.
 */
import type { JobState, Receipt } from './job.js'
import type { AdapterSummary, FeePolicy } from './status.js'

type Felt = string
type Amount = string
type Unix = number

// ------------------------------------------------------------------ generic (v2 only)

export interface InfoResult {
  app: 'starknet-job-worker' | (string & {})
  name: string
  version: string
  protocol: number
  methods: string[]
  chainId: string
  paused: boolean
  adapters: AdapterSummary[]
  feePolicy: FeePolicy & { gasMarginPct: number }
  /** Needed so a plan can name this worker as `allowed_executor`. Trust it only from the PINNED npub (N3). */
  executorAddress: Felt
  publicStatus: boolean
}

/** WVA `pair`. */
export interface PairParams {
  invite?: string
  label?: string
}
export interface PairResult {
  status: 'approved' | 'denied' | 'pending'
}

export interface JobRef {
  kind: string
  registry: Felt
  jobId: Felt
}

export interface JobListParams {
  kind: string
  registry: Felt
  owner: Felt
}
export interface JobListEntry {
  jobKey: string
  jobId: Felt
  state: JobState
  nextAt: Unix | null
  lastReceipt: Receipt | null
}
/** At most 100 jobs. */
export interface JobListResult {
  jobs: JobListEntry[]
}

export type JobWatchParams = JobRef
export interface JobWatchResult {
  accepted: boolean
  nextAt: Unix | null
}

export type JobStatusParams = JobRef
export interface JobStatusResult {
  state: JobState
  nextAt: Unix | null
  blockedReason?: string
  lastReceipt?: Receipt
  now: Unix
}

export type JobRunParams = JobRef
/** Arrives after a `{deferred:true, jobKey}` reply; `not_ready` unless the scheduler already has the job ready. */
export interface JobRunResult {
  txHash: Felt
}

export type JobQuoteParams = JobRef
/** DCA quote. No draft form (M2): viewers preview drafts with `quote_min_out` and AVNU's public API. */
export interface JobQuoteResult {
  oracle: {
    price: Amount
    /** Read from the oracle response, never assumed (S2). */
    decimals: number
    updatedAt: Unix
    ageS: number
  }
  minOut: Amount
  avnu: { buyAmount: Amount; quoteId?: string } | null
  workerFee: Amount
  estGasFri: Amount
}

export interface JobReceiptsParams extends JobRef {
  /** ≤ 50. */
  limit?: number
  /** Unix seconds; return receipts strictly older. */
  before?: Unix
}
export interface JobReceiptsResult {
  receipts: Receipt[]
}

// ------------------------------------------------------------------ refill adapter (v1 and v2, unchanged)

export interface RefillInfoResult {
  chainId: string
  workerAddress: Felt
  /** Gas account balance in FRI, scoped to the refill gas lane. */
  gasBalance: Amount
  allowedClassHashes: Felt[]
}

export interface RefillMachineRef {
  registry: Felt
  signer: Felt
}

export interface RefillMachineView {
  exists: boolean
  amount: Amount
  recipient: Felt
  remaining: number
  minInterval: number
  lastRelease: Unix
  epoch: Amount
  generation: number
}

export type RefillStatusParams = RefillMachineRef
export interface RefillStatusResult {
  chainId: string
  registry: Felt
  now: Unix
  machine: RefillMachineView
  nextEligibleAt: Unix
  eligibleNow: boolean
  /** Informational: authorized, eligible and funded are separate facts. */
  treasury: { balance: Amount; allowance: Amount }
}

export type RefillProposeParams = RefillMachineRef
/** UNSIGNED. The kiosk validates every field and recomputes `hash` itself before signing. */
export interface RefillProposeResult {
  registry: Felt
  chainId: string
  signer: Felt
  redemptionId: Felt
  amount: Amount
  recipient: Felt
  expiry: Unix
  epoch: Amount
  hash: Felt
}

export interface RefillSubmitParams extends RefillMachineRef {
  redemptionId: Felt
  amount: Amount
  recipient: Felt
  expiry: Amount | Unix
  epoch: Amount
  sig: { r: Felt; s: Felt }
}
export type RefillSubmitResult =
  | { status: 'submitted'; txHash: Felt; duplicate?: true }
  | { status: 'redeemed'; duplicate: true }

export interface RefillResultParams extends RefillMachineRef {
  redemptionId: Felt
}
export interface RefillResultResult {
  /** From the contract, not the worker's word. */
  redeemed: boolean
  txHash: Felt | null
  tx: unknown
}

// ------------------------------------------------------------------ kiosk conversion (refill adapter, REFILL-PROTOCOL.md)

export type ConvertStage = 'swap' | 'bridge'

export interface OutsideCall {
  to: Felt
  selector: Felt
  calldata: Felt[]
}
export interface OutsideExecution {
  caller: Felt
  nonce: Felt
  executeAfter: Unix | Amount
  executeBefore: Unix | Amount
  calls: OutsideCall[]
}

export interface ConvertStatusParams {
  account: Felt
}
export interface ConvertStatusResult {
  deployed: boolean
  usdc: Amount
  strkbtc: Amount
  stage: 'idle' | 'swap' | 'bridge' | 'waiting'
  reason?: string
}

export interface ConvertProposeParams {
  account: Felt
  stage: ConvertStage
  /** The kiosk's own unused segwit receive address; required for `bridge`. */
  btcDeposit?: string
}
export interface ConvertProposeResult {
  stage: ConvertStage
  chainId: string
  outside: OutsideExecution
  gardenOrderId?: string
  hash: Felt
}

export interface ConvertSubmitParams {
  account: Felt
  stage: ConvertStage
  outside: OutsideExecution
  signature: { r: Felt; s: Felt }
}
export interface ConvertSubmitResult {
  status: 'submitted'
  txHash: Felt
}

export interface ConvertResultParams {
  account: Felt
  stage: ConvertStage
}
export interface ConvertResultResult {
  done: boolean
  txHash?: Felt
  btcTxId?: string
}

export interface ConvertDeployProposeParams {
  account: Felt
}
export interface ConvertDeploySubmitParams {
  account: Felt
  signature: { r: Felt; s: Felt } | Felt[]
}

// ------------------------------------------------------------------ method table

export interface MethodMap {
  info: { params: Record<string, never>; result: InfoResult }
  pair: { params: PairParams; result: PairResult }
  'job.list': { params: JobListParams; result: JobListResult }
  'job.watch': { params: JobWatchParams; result: JobWatchResult }
  'job.status': { params: JobStatusParams; result: JobStatusResult }
  'job.run': { params: JobRunParams; result: JobRunResult }
  'job.quote': { params: JobQuoteParams; result: JobQuoteResult }
  'job.receipts': { params: JobReceiptsParams; result: JobReceiptsResult }
  'refill.info': { params: Record<string, never>; result: RefillInfoResult }
  'refill.status': { params: RefillStatusParams; result: RefillStatusResult }
  'refill.propose': { params: RefillProposeParams; result: RefillProposeResult }
  'refill.submit': { params: RefillSubmitParams; result: RefillSubmitResult }
  'refill.result': { params: RefillResultParams; result: RefillResultResult }
  'convert.status': { params: ConvertStatusParams; result: ConvertStatusResult }
  'convert.propose': { params: ConvertProposeParams; result: ConvertProposeResult }
  'convert.submit': { params: ConvertSubmitParams; result: ConvertSubmitResult }
  'convert.result': { params: ConvertResultParams; result: ConvertResultResult }
  'convert.deploy.propose': { params: ConvertDeployProposeParams; result: Record<string, unknown> }
  'convert.deploy.submit': { params: ConvertDeploySubmitParams; result: ConvertSubmitResult }
}

export type MethodName = keyof MethodMap
export type ParamsOf<M extends MethodName> = MethodMap[M]['params']
export type ResultOf<M extends MethodName> = MethodMap[M]['result']

export const GENERIC_METHODS = ['info', 'pair', 'job.list', 'job.watch', 'job.status', 'job.run', 'job.quote', 'job.receipts'] as const
export const REFILL_METHODS = ['refill.info', 'refill.status', 'refill.propose', 'refill.submit', 'refill.result'] as const
export const CONVERT_METHODS = [
  'convert.status', 'convert.propose', 'convert.submit', 'convert.result', 'convert.deploy.propose', 'convert.deploy.submit',
] as const
/** Methods that may spend the worker's gas (the gate applies chain-state checks before them). */
export const MUTATING_METHODS = ['job.run', 'refill.submit', 'convert.submit', 'convert.deploy.submit'] as const
/** v2-only methods: a v1 request for them gets `Unknown method`. */
export const V2_ONLY_METHODS: readonly string[] = GENERIC_METHODS
