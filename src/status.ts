/**
 * Public worker status, kind 39930 (ARCHITECTURE.md §3.1). It deliberately carries no gas balance,
 * worker address or registry list (L4). Viewers accept it only from the PINNED worker pubkey with
 * `d = "status"`; this module does the selection and parsing, `nostr/client.ts` the subscription.
 */
import { FRESHNESS_WINDOW_S, STATUS_D_TAG, STATUS_KIND } from './kinds.js'

/** USDC as a decimal string with at most 6 decimals, e.g. "0.05". */
export type UsdcDecimal = string

export interface FeePolicy {
  feePerBuyUsdc: UsdcDecimal
  minAmountInUsdc: UsdcDecimal
}

export interface AdapterSummary {
  kind: string
  classHashes: string[]
}

export interface StatusContent {
  app: string
  name: string
  version: string
  protocol: number
  chainId: string
  gasOk: boolean
  paused: boolean
  adapters: AdapterSummary[]
  feePolicy: FeePolicy
  /** Milliseconds since epoch (WVA). */
  at: number
}

export interface StatusEventLike {
  id: string
  kind: number
  pubkey: string
  created_at: number
  tags: string[][]
  content: string
}

export interface SelectedStatus {
  status: StatusContent
  eventId: string
  createdAt: number
}

const USDC = /^\d{1,12}(\.\d{1,6})?$/
const HEX = /^0x[0-9a-fA-F]{1,64}$/
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const str = (x: unknown, max = 200): x is string => typeof x === 'string' && x.length <= max

/** Validates content and returns ONLY the known fields (anything extra, e.g. a gas balance, is dropped). */
export function parseStatusContent(json: string): StatusContent | null {
  let x: unknown
  try {
    x = JSON.parse(json)
  } catch {
    return null
  }
  if (!isObj(x)) return null
  const { app, name, version, protocol, chainId, gasOk, paused, adapters, feePolicy, at } = x
  if (!str(app) || !str(name) || !str(version) || !str(chainId, 64)) return null
  if (typeof protocol !== 'number' || !Number.isInteger(protocol)) return null
  if (typeof gasOk !== 'boolean' || typeof paused !== 'boolean') return null
  if (typeof at !== 'number' || !Number.isFinite(at)) return null
  if (!Array.isArray(adapters) || adapters.length > 32) return null
  const ads: AdapterSummary[] = []
  for (const a of adapters) {
    if (!isObj(a) || !str(a.kind, 32) || !Array.isArray(a.classHashes) || a.classHashes.length > 32) return null
    if (!a.classHashes.every((h) => typeof h === 'string' && HEX.test(h))) return null
    ads.push({ kind: a.kind, classHashes: [...(a.classHashes as string[])] })
  }
  if (!isObj(feePolicy)) return null
  const { feePerBuyUsdc, minAmountInUsdc } = feePolicy
  if (typeof feePerBuyUsdc !== 'string' || !USDC.test(feePerBuyUsdc)) return null
  if (typeof minAmountInUsdc !== 'string' || !USDC.test(minAmountInUsdc)) return null
  return { app, name, version, protocol, chainId, gasOk, paused, adapters: ads, feePolicy: { feePerBuyUsdc, minAmountInUsdc }, at }
}

const tag = (e: StatusEventLike, name: string): string | undefined => e.tags.find((t) => t[0] === name)?.[1]

/**
 * Returns the parsed status if `event` is a kind-39930 `d=status` event authored by `pinnedPubkey`,
 * not expired and not from the future; otherwise `null`. It does NOT verify the signature: the
 * caller must (the client does, with nostr-tools `verifyEvent`).
 */
export function selectStatus(event: StatusEventLike, pinnedPubkey: string, nowS: number = Math.floor(Date.now() / 1000)): SelectedStatus | null {
  if (event.kind !== STATUS_KIND) return null
  if (event.pubkey.toLowerCase() !== pinnedPubkey.toLowerCase()) return null
  if (tag(event, 'd') !== STATUS_D_TAG) return null
  const exp = Number(tag(event, 'expiration'))
  if (Number.isFinite(exp) && exp <= nowS) return null
  if (event.created_at > nowS + FRESHNESS_WINDOW_S) return null
  const status = parseStatusContent(event.content)
  return status ? { status, eventId: event.id, createdAt: event.created_at } : null
}
