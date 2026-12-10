/**
 * Group key Grants for the setup page (Keysmith format 2). Data sets record
 * their group key as `foc/gkid` and its commitment as `foc/kc`. The owner's
 * wallet signs for one group key, and the page wraps that key to the session
 * key's key-agreement key, so the CLI can encrypt and decrypt without the wallet.
 *
 * Which group key is a rule shared with `filecoin-pin add --encrypt`
 * (`src/common/group-key.ts` there), so the console and the CLI always agree.
 */
import {
  COMMITMENT_KEY,
  deriveGroupKey,
  encodeDelivery,
  grantDescriptor,
  groupPath as keysmithGroupPath,
  MAX_CHAIN_LENGTH,
  rootClaim,
  type TypedDataSigner,
  wrapTo,
} from "@filoz/keysmith";
import { type Address, concat, type Hex, keccak256, slice, toHex } from "viem";

/** Data set metadata key that marks a data set as encrypted and versions its rules. */
export const ENCRYPTION_VERSION_KEY = "foc/enc";
const ENCRYPTION_VERSION = "1";

/** Data set metadata key naming its group key, as filecoin-pin writes it. */
export const GROUP_KEY_ID_KEY = "foc/gkid";

/** What the console text calls the Grant: a prefix the CLI checks, then base64url without padding. */
export const GRANT_PREFIX = "fgr1_";

/** What a Grant opens: the whole group key, or one group and everything beneath it. */
export type GroupGrantNode = "groupKey" | `group:${string}`;

/**
 * The most onward delegation a Grant can allow: Keysmith caps a claim chain at
 * {@link MAX_CHAIN_LENGTH} links, root included, so a higher `maxDepth` allows nothing more.
 */
export const MAX_GRANT_DEPTH = MAX_CHAIN_LENGTH - 1;

/**
 * A group path as Keysmith accepts it, or null when Keysmith would refuse it:
 * 1 to 8 names joined by "/", at most 128 bytes, each name 1 to 32 of a-z, 0-9,
 * ".", "_" and "-", starting with a letter or digit. Never throws.
 */
export function groupPath(path: string): string | null {
  try {
    return keysmithGroupPath(path);
  } catch {
    return null;
  }
}

/** The group a node names, or null for the whole group key. */
export const groupOf = (node: GroupGrantNode) => (node === "groupKey" ? null : node.slice("group:".length));

/** A live data set that records a group key; others never take part in the choice. */
export interface GroupKeyDataSet {
  dataSetId: bigint;
  metadata: Record<string, string>;
}

/**
 * The id of an owner's first group key, so every client that sets one up before
 * any upload picks the same one: `keccak256(utf8("filecoin/default-group-key") ‖ owner)[0:16]`,
 * with the owner as 20 raw bytes.
 */
export function defaultGroupKeyId(owner: Address): Hex {
  return slice(keccak256(concat([toHex("filecoin/default-group-key"), owner])), 0, 16);
}

export type GroupKeyChoice =
  /** `commitment` is the group's `foc/kc`, or null for a group key no data set records yet. */
  | { groupKeyId: Hex; commitment: string | null }
  /** The default id is on chain, but its data sets are not a valid group: signing for it would grow a broken one. */
  | { error: "default-group-key-invalid"; groupKeyId: Hex; dataSetIds: bigint[] };

/** A group key id as Keysmith and the default rule write it: 16 bytes, lowercase hex. */
const CANONICAL_GROUP_KEY_ID = /^0x[0-9a-f]{32}$/;

/**
 * "Oldest wins": skip data sets tagged `migrate` or whose `foc/gkid` is not a canonical id, group the
 * rest by it, skip any group whose data sets disagree on `foc/kc` or are not all
 * `foc/enc` "1", and take the group holding the lowest data set id. With none
 * left, the owner's default group key. Ids are never case-folded: a reused id
 * must match the data sets that record it exactly.
 */
export function chooseGroupKey(owner: Address, dataSets: readonly GroupKeyDataSet[]): GroupKeyChoice {
  // filecoin-pin migrate gives each source its own group key; it is never the wallet's general one.
  const canonical = dataSets.filter(
    (dataSet) =>
      dataSet.metadata.migrate !== "true" && CANONICAL_GROUP_KEY_ID.test(dataSet.metadata[GROUP_KEY_ID_KEY] ?? ""),
  );
  const groups = Map.groupBy(canonical, (dataSet) => dataSet.metadata[GROUP_KEY_ID_KEY] as Hex);
  let best: { groupKeyId: Hex; commitment: string; oldest: bigint } | undefined;
  for (const [groupKeyId, members] of groups) {
    const commitment = members[0]?.metadata[COMMITMENT_KEY];
    const agreed = members.every((dataSet) => dataSet.metadata[COMMITMENT_KEY] === commitment);
    const versioned = members.every((dataSet) => dataSet.metadata[ENCRYPTION_VERSION_KEY] === ENCRYPTION_VERSION);
    if (commitment === undefined || !agreed || !versioned) continue;
    const oldest = members.reduce((min, { dataSetId }) => (dataSetId < min ? dataSetId : min), members[0].dataSetId);
    if (!best || oldest < best.oldest) best = { groupKeyId, commitment, oldest };
  }
  if (best) return { groupKeyId: best.groupKeyId, commitment: best.commitment };

  const groupKeyId = defaultGroupKeyId(owner);
  const invalid = canonical.filter((dataSet) => dataSet.metadata[GROUP_KEY_ID_KEY] === groupKeyId);
  if (invalid.length > 0) {
    return { error: "default-group-key-invalid", groupKeyId, dataSetIds: invalid.map(({ dataSetId }) => dataSetId) };
  }
  return { groupKeyId, commitment: null };
}

/** A group key the owner can sign for: the choice when it is not an error. */
export type ChosenGroupKey = Exclude<GroupKeyChoice, { error: string }>;

export interface GroupKeyGrantInput {
  owner: Address;
  groupKeyId: Hex;
  /** The group's `foc/kc`; null for a new group key, which costs a second signature to check determinism. */
  commitment: string | null;
  chainId: number;
  /** The session key's address: the claim's bearer. */
  bearer: Address;
  /** The session key's key-agreement key, which the Grant is wrapped to. */
  pubkey: Hex;
  /** The Keysmith node the Grant opens: the link's, or a group beneath it the owner narrowed to. */
  node: GroupGrantNode;
  /** How many links the session key may add below the root claim, 0 to {@link MAX_GRANT_DEPTH}. */
  maxDepth: number;
  /** Unix seconds: the session key's authorization expiry. Revoking the key does not end the claim sooner. */
  expires: bigint;
}

/**
 * The owner's wallet signs for the group key (once, or twice for a new one),
 * then signs the claim chain's root for the session key; the group key is
 * wrapped to the session key and zeroed. Returns the Grant as the CLI reads it.
 *
 * @throws If the wallet is not the owner, signs non-deterministically, or derives
 * a key that does not match the recorded commitment.
 */
export async function issueGroupKeyGrant(wallet: TypedDataSigner, input: GroupKeyGrantInput): Promise<string> {
  const ref = { owner: input.owner, groupKeyId: input.groupKeyId };
  const { groupKey } = await deriveGroupKey(wallet, ref, input.commitment ? { commitment: input.commitment } : {});
  try {
    const { chain, nodeKey } = await rootClaim(wallet, {
      ...ref,
      chainId: BigInt(input.chainId),
      groupKey,
      node: input.node,
      bearer: input.bearer,
      maxDepth: input.maxDepth,
      expires: Number(input.expires),
    });
    try {
      const grant = await wrapTo(input.pubkey, nodeKey, grantDescriptor(ref, input.node));
      return GRANT_PREFIX + base64url(encodeDelivery(chain, grant));
    } finally {
      nodeKey.fill(0);
    }
  } finally {
    groupKey.fill(0);
  }
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
