/**
 * A "permission" in SessionKeyRegistry is the EIP-712 typehash of the FWSS
 * operation the key may sign. The hashes come from
 * `@filoz/synapse-core/session-key`; the unit tests recompute them from the
 * preimages in filecoin-services v1.3.0 `SignatureVerificationLib.sol` to
 * guard against drift.
 *
 * NOTE: this module stays free of `@/` imports and side effects so its logic
 * stays unit-testable in isolation.
 */

import {
  AddPiecesPermission,
  CreateDataSetPermission,
  SchedulePieceRemovalsPermission,
  TerminateServicePermission,
} from "@filoz/synapse-core/session-key";
import { type Address, type Hex, isAddress } from "viem";

export type ScopeId = "createDataSet" | "addPieces" | "schedulePieceRemovals" | "terminateService";

export interface SessionKeyScope {
  id: ScopeId;
  label: string;
  description: string;
  /** bytes32 EIP-712 typehash, not an address. */
  typehash: Hex;
  /** Grants the key power to remove data or end service — UI flags these. */
  destructive?: boolean;
}

export const SESSION_KEY_SCOPES: SessionKeyScope[] = [
  {
    id: "createDataSet",
    label: "Create data set",
    description: "Key may create new Warm Storage data sets billed to your account.",
    typehash: CreateDataSetPermission,
  },
  {
    id: "addPieces",
    label: "Add pieces",
    description: "Key may add pieces to your existing data sets.",
    typehash: AddPiecesPermission,
  },
  {
    id: "schedulePieceRemovals",
    label: "Schedule piece removals",
    description: "Key may schedule pieces for removal from your data sets. Removed data is gone once the removal runs.",
    typehash: SchedulePieceRemovalsPermission,
    destructive: true,
  },
  {
    id: "terminateService",
    label: "Terminate service",
    description: "Key may end storage service for whole data sets, which stops proving and payment for them.",
    typehash: TerminateServicePermission,
    destructive: true,
  },
];

export const SCOPE_BY_ID: Record<ScopeId, SessionKeyScope> = Object.fromEntries(
  SESSION_KEY_SCOPES.map((s) => [s.id, s]),
) as Record<ScopeId, SessionKeyScope>;

/**
 * Arguments for SessionKeyRegistry `login(signer, expiry, permissions[], origin)`.
 * A permission is the scope's FWSS typehash; `origin` is the public key name.
 */
export function buildLoginArgs(
  signer: Address,
  expiry: bigint,
  scopes: ScopeId[],
  name: string,
): [Address, bigint, Hex[], string] {
  return [signer, expiry, scopes.map((id) => SCOPE_BY_ID[id].typehash), name];
}

/** Arguments for SessionKeyRegistry `revoke(signer, permissions[], origin)`: login with expiry 0. */
export function buildRevokeArgs(signer: Address, scopes: ScopeId[], name: string): [Address, Hex[], string] {
  return [signer, scopes.map((id) => SCOPE_BY_ID[id].typehash), name];
}

export type SessionKeyStatus = "active" | "expired" | "revoked";

/** Contract check is `authorizationExpiry(...) >= block.timestamp`, so expiry == now is still active. */
export function isScopeActive(expiry: bigint, nowSec: bigint): boolean {
  return expiry !== 0n && expiry >= nowSec;
}

/**
 * Word shown beside a scope that is no longer live, so its state is not
 * carried by color alone. Null while the scope is live or its expiry has
 * not been read yet.
 */
export function scopeStatusWord(expiry: bigint | undefined, active: boolean | undefined): "expired" | "revoked" | null {
  if (active !== false) return null;
  return expiry === 0n ? "revoked" : "expired";
}

/**
 * Whole-key status from the per-scope expiries the key was granted:
 * any live scope -> active; all zero -> revoked; otherwise -> expired.
 */
export function deriveKeyStatus(expiries: bigint[], nowSec: bigint): SessionKeyStatus {
  if (expiries.some((e) => isScopeActive(e, nowSec))) return "active";
  if (expiries.every((e) => e === 0n)) return "revoked";
  return "expired";
}

/**
 * True when every granted scope shares the same expiry
 * False once scopes diverge (e.g. scopes were added to an existing key at a different
 * expiry than its original grant), at which point each scope needs its own
 * date rather than one shared summary.
 */
export function hasUniformExpiry(scopes: ScopeId[], scopeExpiries: Partial<Record<ScopeId, bigint>>): boolean {
  const values = new Set(scopes.map((id) => (scopeExpiries[id] ?? 0n).toString()));
  return values.size <= 1;
}

/** What the consent dialog needs to know about a key this browser already lists. */
export interface ExistingKeyPrefill {
  name: string;
  /** Non-revoked scopes the key holds or held; a renewal pre-checks them so none is left expired by accident. */
  scopes: ScopeId[];
  /** Kept expiry for an active key; null means the owner picks a new one. */
  expirySec: bigint | null;
}

/** The listed key's fields the prefill is derived from. */
export type ExistingKeyPrefillInput = Pick<
  SessionKeyWithStatus,
  "name" | "scopes" | "scopeExpiries" | "status" | "maxExpiry"
>;

/**
 * Prefill for re-authorizing a signer the list already knows. The name always
 * carries over, since the same signer is granted again and no new key is
 * made. An active key keeps its expiry so new scopes line up with the old
 * ones; any other key gets a fresh expiry from the owner. Only scopes with a
 * live or lapsed grant come along: one revoked to zero on chain was taken
 * away on purpose and must not be re-granted by a renewal, so a fully revoked
 * key brings its name and nothing else.
 */
export function existingKeyPrefill(key: ExistingKeyPrefillInput | undefined): ExistingKeyPrefill | null {
  if (!key) return null;
  const keepExpiry = key.status === "active" && key.maxExpiry > 0n;
  const scopes = key.scopes.filter((id) => (key.scopeExpiries[id] ?? 0n) > 0n);
  return { name: key.name, scopes, expirySec: keepExpiry ? key.maxExpiry : null };
}

/** Days a new key lasts unless the owner or the link picks otherwise. */
export const DEFAULT_EXPIRY_DAYS = 30;

/** The latest expiry (unix seconds) the form offers: the last moment a JS Date can hold, so it always shows as a date. */
export const MAX_EXPIRY_SEC = 8.64e12;

/**
 * A whole number of days, at least 1, or null: every key has to expire. No
 * count past {@link MAX_EXPIRY_SEC} even from the epoch can ever be usable.
 */
export function parseExpiryDays(value: string | null | undefined): number | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const days = Number(trimmed);
  return days >= 1 && days * 86400 <= MAX_EXPIRY_SEC ? days : null;
}

/**
 * Absolute expiry (unix seconds) for the create form: `days` whole days after
 * `nowMs`, or null when the days are unusable or land past {@link MAX_EXPIRY_SEC}.
 */
export function resolveExpiry(days: string, nowMs: number): bigint | null {
  const parsed = parseExpiryDays(days);
  if (parsed == null) return null;
  const expiry = Math.floor(nowMs / 1000) + parsed * 86400;
  return expiry <= MAX_EXPIRY_SEC ? BigInt(expiry) : null;
}

/**
 * Whole days from `nowMs` until `expirySec`, rounded up and clamped to at least 1
 * and within {@link MAX_EXPIRY_SEC}. Used to prefill the days field when updating
 * an active key without a `days` query parameter so nothing is shortened by default.
 */
export function remainingExpiryDays(expirySec: bigint, nowMs: number): number {
  const nowSec = BigInt(Math.floor(nowMs / 1000));
  const maxSec = BigInt(MAX_EXPIRY_SEC);
  const maxDays = maxSec > nowSec ? (maxSec - nowSec) / 86400n : 1n;
  if (expirySec <= nowSec) return 1;
  const diffSec = expirySec - nowSec;
  const ceilDays = (diffSec + 86399n) / 86400n;
  const clamped = ceilDays > maxDays ? maxDays : ceilDays;
  return Number(clamped < 1n ? 1n : clamped);
}

/**
 * True when submitting `targetExpirySec` for a scope would shorten an already-live
 * authorization (`currentExpiry > targetExpirySec`).
 */
export function isScopeShortened(
  currentExpiry: bigint | undefined,
  targetExpirySec: bigint | null,
  nowSec: bigint,
): boolean {
  return (
    currentExpiry !== undefined &&
    targetExpirySec !== null &&
    isScopeActive(currentExpiry, nowSec) &&
    currentExpiry > targetExpirySec
  );
}

/**
 * Earliest active expiry across `scopes`, or null when none are currently live.
 */
export function earliestLiveExpiry(
  scopes: readonly ScopeId[],
  scopeExpiries: Partial<Record<ScopeId, bigint>> | null | undefined,
  nowSec: bigint,
): bigint | null {
  if (!scopeExpiries) return null;
  let min: bigint | null = null;
  for (const id of scopes) {
    const expiry = scopeExpiries[id];
    if (expiry !== undefined && isScopeActive(expiry, nowSec)) {
      if (min === null || expiry < min) min = expiry;
    }
  }
  return min;
}

export interface SessionKeyWithStatus extends SessionKeyRecord {
  /** "unknown" until the first chain read resolves. */
  status: SessionKeyStatus | "unknown";
  scopeExpiries: Partial<Record<ScopeId, bigint>>;
  /** Latest expiry across granted scopes (0n if revoked/never). */
  maxExpiry: bigint;
  scopeActive: Partial<Record<ScopeId, boolean>>;
}

/** One `authorizationExpiry` read, in the shape wagmi's useReadContracts returns. */
export interface ExpiryRead {
  status: "success" | "failure";
  result?: unknown;
}

/**
 * A key created here reads all-zero until its login confirms. Until the
 * receipt is seen (`confirmed`), an all-zero read on a record this recent is
 * "unknown", not "revoked". The time bound covers a login that never lands.
 */
const FRESH_KEY_MS = 3 * 60_000;

/**
 * Joins each record with its chain reads. `reads` is flat, one entry per
 * record scope in record order, which is how the hook builds the contracts
 * list. A missing or failed read leaves the key "unknown".
 */
export function deriveSessionKeys(
  records: SessionKeyRecord[],
  reads: readonly ExpiryRead[] | undefined,
  nowSec: bigint,
  nowMs: number,
  /** Lowercased signers whose login receipt has been seen, or that have read as active. */
  confirmed: ReadonlySet<string> = new Set(),
): SessionKeyWithStatus[] {
  let cursor = 0;
  return records.map((record) => {
    const scopeExpiries: Partial<Record<ScopeId, bigint>> = {};
    const scopeActive: Partial<Record<ScopeId, boolean>> = {};
    const expiries: bigint[] = [];
    let resolved = true;
    for (const scopeId of record.scopes) {
      const read = reads?.[cursor];
      cursor += 1;
      if (read?.status === "success" && typeof read.result === "bigint") {
        scopeExpiries[scopeId] = read.result;
        scopeActive[scopeId] = isScopeActive(read.result, nowSec);
        expiries.push(read.result);
      } else {
        resolved = false;
      }
    }
    const maxExpiry = expiries.reduce((max, e) => (e > max ? e : max), 0n);
    let status: SessionKeyWithStatus["status"] =
      resolved && expiries.length > 0 ? deriveKeyStatus(expiries, nowSec) : "unknown";
    const awaitingLogin = record.txHash !== undefined && !confirmed.has(record.sessionKeyPublic.toLowerCase());
    if (status === "revoked" && awaitingLogin && nowMs - record.createdAt < FRESH_KEY_MS) status = "unknown";
    return { ...record, status, scopeExpiries, scopeActive, maxExpiry };
  });
}

/** The wallet and network a session key inventory belongs to. */
export interface KeyInventoryIdentity {
  network: string;
  account: `0x${string}`;
}

export function isSameIdentity(a: KeyInventoryIdentity, b: KeyInventoryIdentity): boolean {
  return a.network === b.network && a.account.toLowerCase() === b.account.toLowerCase();
}

/**
 * A revoke is sent by the connected wallet, so a target chosen under another
 * wallet or network is not offered: the dialog counts as open only while the
 * identity it was chosen under is still the connected one.
 */
export function pickRevokeTarget<T>(
  chosen: { target: T; identity: KeyInventoryIdentity } | null,
  current: KeyInventoryIdentity,
): T | null {
  return chosen && isSameIdentity(chosen.identity, current) ? chosen.target : null;
}

export interface SessionKeyRecord {
  name: string;
  sessionKeyPublic: `0x${string}`;
  scopes: ScopeId[];
  createdAt: number;
  txHash?: string;
  /** Present when this record came from a chain sync rather than the local create-key flow. */
  source?: "chain";
  /** Timestamp (ms) of the latest onchain revoke event, known only for synced records. */
  revokedAt?: number;
}

/**
 * Guards against forged or drifted localStorage: one malformed record must
 * never crash the page that revokes keys. Unknown scope ids are dropped
 * (SCOPE_BY_ID lookups on them would throw); records without a valid
 * address or any known scope are rejected entirely.
 */
export function sanitizeRecords(value: unknown): SessionKeyRecord[] {
  if (!Array.isArray(value)) return [];
  const out: SessionKeyRecord[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    // Strict: viem throws on a mixed-case address with a wrong checksum, which would take down every read.
    if (typeof r.sessionKeyPublic !== "string" || !isAddress(r.sessionKeyPublic, { strict: true })) continue;
    if (!Array.isArray(r.scopes)) continue;
    const scopes = r.scopes.filter((s): s is ScopeId => typeof s === "string" && Object.hasOwn(SCOPE_BY_ID, s));
    if (scopes.length === 0) continue;
    // Rebuilt field by field: a field not listed here is dropped on every load.
    out.push({
      name: normalizeKeyName(typeof r.name === "string" ? r.name : ""),
      sessionKeyPublic: r.sessionKeyPublic as `0x${string}`,
      scopes,
      createdAt: typeof r.createdAt === "number" && Number.isFinite(r.createdAt) ? r.createdAt : 0,
      ...(typeof r.txHash === "string" ? { txHash: r.txHash } : {}),
      ...(r.source === "chain" ? { source: "chain" as const } : {}),
      // Known only for synced records; a local record cannot claim a revocation time.
      ...(r.source === "chain" && typeof r.revokedAt === "number" && Number.isFinite(r.revokedAt)
        ? { revokedAt: r.revokedAt }
        : {}),
    });
  }
  return out;
}

/**
 * Key names reach trusted chrome (toast titles, dialog titles, the download
 * filename) and are stored onchain as the public `origin` field. Cap the
 * length and strip control + bidi-override codepoints so a crafted name
 * can't spoof UI text or disguise the downloaded file's extension.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping controls is the point
const UNSAFE_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

export function normalizeKeyName(name: string): string {
  return name.replace(UNSAFE_NAME_CHARS, "").trim().slice(0, 64);
}

/**
 * .env download offered on the reveal screen. A dotenv file filecoin-pin
 * reads as-is through `--credentials-file`, or whose variables can be
 * exported: SESSION_KEY and WALLET_ADDRESS, session address as a comment.
 */
export function buildEnvSnippet(privateKey: string, sessionKeyAddress: string, accountWalletAddress: string): string {
  return [
    "# Session key for Filecoin Warm Storage.",
    "# Use with filecoin-pin --credentials-file <this file>, or export the variables below.",
    "# Treat SESSION_KEY like a password: anyone holding it can use its scopes until expiry.",
    `# session address: ${sessionKeyAddress}`,
    `SESSION_KEY=${privateKey}`,
    `WALLET_ADDRESS=${accountWalletAddress}`,
    "",
  ].join("\n");
}
