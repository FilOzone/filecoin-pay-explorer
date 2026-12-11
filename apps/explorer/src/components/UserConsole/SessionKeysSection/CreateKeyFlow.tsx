"use client";
import { Button } from "@filecoin-foundation/ui-filecoin/Button";
import { Input } from "@filecoin-foundation/ui-filecoin/Input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@filecoin-pay/ui/components/dialog";
import { Label } from "@filecoin-pay/ui/components/label";
import clsx from "clsx";
import { Loader2 } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Abi, Hex } from "viem";
import { isAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { useReadContracts } from "wagmi";
import CopyButton from "@/components/shared/CopyButton";
import { Notice } from "@/components/shared/Notice";
import { getChain } from "@/constants/chains";
import { useContractTransaction } from "@/hooks/useContractTransaction";
import type { SessionKeysIdentity } from "@/hooks/useSessionKeys";
import type { Network } from "@/types";
import { presetScopeStates } from "@/utils/authorizeParam";
import { download } from "@/utils/download";
import { formatAddress, formatDateTime } from "@/utils/formatter";
import { trackSessionKeyCreated } from "@/utils/funnel-analytics";
import {
  buildEnvSnippet,
  buildLoginArgs,
  DEFAULT_EXPIRY_DAYS,
  type ExistingKeyPrefill,
  earliestLiveExpiry,
  isScopeActive,
  isScopeShortened,
  MAX_EXPIRY_SEC,
  normalizeKeyName,
  remainingExpiryDays,
  resolveExpiry,
  SCOPE_BY_ID,
  type ScopeId,
  SESSION_KEY_SCOPES,
  type SessionKeyRecord,
} from "@/utils/sessionKeys";

interface CreateKeyFlowProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  network: Network;
  account: Hex;
  registry: { address: Hex; abi: Abi };
  /** Block explorer base URL for the transaction link in toasts. */
  explorerUrl?: string;
  prefillAddress?: Hex | null;
  prefillScopes?: ScopeId[] | null;
  /** Key name the link suggests. Editable; overrides an existing key's name when present. */
  prefillName?: string | null;
  /** Expiry in days the link suggests. Editable; honored on existing keys too. */
  prefillDays?: number | null;
  /**
   * Turns the dialog into an add-scopes or renewal flow for a key already in this browser's list.
   */
  existingKey?: ExistingKeyPrefill | null;
  /**
   * Live on-chain expiries (unix seconds) for the requested scopes, when known.
   * Lets the dialog show current expiries, offer in-place updates, and avoid
   * silently shortening scopes that already expire later than the selected days.
   */
  currentScopeExpiries?: Partial<Record<ScopeId, bigint>> | null;
  /** `identity` is the wallet and network at submit time, so a late callback still lands in the right inventory. */
  onCreated: (record: SessionKeyRecord, identity: SessionKeysIdentity) => void;
  /** Fires with the signer when its login tx is confirmed onchain. */
  onConfirmed?: (sessionKeyPublic: Hex) => void;
  /** Fires when a submitted login tx fails onchain — removes the optimistically added row. */
  onFailed?: (sessionKeyPublic: Hex, identity: SessionKeysIdentity) => void;
}

interface GeneratedKey {
  privateKey: Hex;
  address: Hex;
  /** The wallet that authorized the key. Pinned at generation so a later wallet switch cannot relabel the snippet. */
  walletAddress: Hex;
}

// "wallet": the wallet has the request and has not answered. "pending": it answered with a tx hash.
type TxState = "idle" | "wallet" | "pending" | "confirmed" | "failed";

/** A submitted login, read back from the registry until its grant lands (see `finish` in handleCreate). */
type AwaitedGrant = {
  signer: Hex;
  checks: { permission: Hex; previousExpiry: bigint }[];
  expiry: bigint;
  finish: () => void;
};

function permissionLanded(result: unknown, submittedExpiry: bigint, previousExpiry: bigint): boolean {
  if (typeof result !== "bigint") return false;
  if (submittedExpiry > previousExpiry) return result >= submittedExpiry;
  if (submittedExpiry < previousExpiry) return result === submittedExpiry;
  return false;
}

type CreateMode = "update" | "renew" | "add" | "new";

/**
 * A submission's story, captured in handleCreate so the success screens
 * describe what was actually sent onchain rather than the live form.
 */
interface SubmittedLogin {
  mode: CreateMode;
  name: string;
  signer: Hex;
  /** The connected wallet that signed the grant; it may switch before the transaction confirms. */
  grantor: Hex;
  scopes: ScopeId[];
}

/** Success-state title per submission mode: an existing key gaining scopes or updating was never "registered". */
const SUCCESS_TITLES: Record<CreateMode, string> = {
  new: "Session key registered",
  add: "Scopes added",
  renew: "Session key renewed",
  update: "Session key updated",
};

// Nothing is pre-selected: the owner ticks each scope the key holder needs.
const EMPTY_SELECTION = Object.fromEntries(SESSION_KEY_SCOPES.map((s) => [s.id, false])) as Record<ScopeId, boolean>;

/**
 * Create flow + reveal. One wallet transaction calling the registry's
 * `login(signer, expiry, [scopes], name)` — "login" is SessionKeyRegistry's
 * ABI name for granting an authorization, not a wallet connect.
 * The session signer is either generated locally in the browser — its private key
 * never exists onchain, on our servers, or anywhere else — or a public address the
 * caller already controls. On the bring-your-own-address path no secret ever
 * touches the console; the login call simply authorizes the pasted address.
 */
export const CreateKeyFlow: React.FC<CreateKeyFlowProps> = ({
  open,
  onOpenChange,
  network,
  account,
  registry,
  explorerUrl,
  prefillAddress,
  prefillScopes,
  prefillName,
  prefillDays,
  existingKey,
  currentScopeExpiries,
  onCreated,
  onConfirmed,
  onFailed,
}) => {
  const [step, setStep] = useState<"form" | "reveal" | "registered">("form");
  const [txState, setTxState] = useState<TxState>("idle");
  const [name, setName] = useState("");
  const [checkedScopes, setCheckedScopes] = useState<Record<ScopeId, boolean>>(EMPTY_SELECTION);
  const [days, setDays] = useState(String(DEFAULT_EXPIRY_DAYS));
  const [signerMode, setSignerMode] = useState<"generate" | "own">("generate");
  const [ownAddress, setOwnAddress] = useState("");
  const [generated, setGenerated] = useState<GeneratedKey | null>(null);
  const [expirySec, setExpirySec] = useState<bigint>(0n);
  // What this attempt sent onchain, frozen at submit. The success screens
  // read only this, never the live form (see submittedScopeLabels below).
  const [submitted, setSubmitted] = useState<SubmittedLogin | null>(null);
  // The attempt the dialog is showing. Cleared on close, so a receipt from
  // an earlier submission cannot touch a fresh form; the row callbacks run
  // for every attempt regardless, since the row exists either way.
  const shownAttemptRef = useRef<object | null>(null);
  // Outlives the dialog: a closed dialog or a wallet that never answers still gets its row once the chain shows the
  // grant. One entry per submission, so a second attempt does not drop the first one's read.
  const [awaitedGrants, setAwaitedGrants] = useState<AwaitedGrant[]>([]);

  const nowMs = Date.now();
  const nowSec = BigInt(Math.floor(nowMs / 1000));
  const hasLiveRequestedScopes =
    prefillScopes != null &&
    prefillScopes.length > 0 &&
    prefillScopes.some((id) => isScopeActive(currentScopeExpiries?.[id] ?? 0n, nowSec));
  const allRequestedLive =
    prefillScopes != null &&
    prefillScopes.length > 0 &&
    prefillScopes.every((id) => isScopeActive(currentScopeExpiries?.[id] ?? 0n, nowSec));
  const isUpdate = prefillAddress != null && allRequestedLive;
  const isExistingKey = prefillAddress != null && (existingKey != null || hasLiveRequestedScopes);
  // A known key with no live expiry and lapsed scopes is being renewed, not
  // extended; one whose scopes were all revoked has nothing to renew.
  const isRenewal =
    prefillAddress != null &&
    !hasLiveRequestedScopes &&
    existingKey != null &&
    existingKey.expirySec == null &&
    existingKey.scopes.length > 0;
  // A renewal also requests the scopes the key held, so ticking only the new
  // one cannot leave the old ones expired by accident. Joined into a string so
  // the memo below does not rebuild on every render.
  const renewedScopes = isRenewal ? existingKey.scopes.join(",") : "";
  // A link locks off every scope it did not name (reduce-only consent); a
  // link without scopes is refused before this dialog ever opens.
  const requestPresets = useMemo(() => {
    if (!prefillAddress) return null;
    const renewed = renewedScopes ? (renewedScopes.split(",") as ScopeId[]) : [];
    // Kept apart from the link's scopes: a renewal must not preselect a destructive scope the link did not ask for.
    return prefillScopes?.length || renewed.length ? presetScopeStates(prefillScopes ?? [], renewed) : null;
  }, [prefillAddress, prefillScopes, renewedScopes]);
  // A link-supplied address is shown, not edited: a wrong address means a bad link, not a typo.
  const addressLocked = prefillAddress != null;

  const chainId = getChain(network).id;
  const { execute } = useContractTransaction({
    account,
    chainId,
    contractAddress: registry.address,
    abi: registry.abi,
    explorerUrl,
  });

  // Privy's embedded wallet answers only after its own receipt wait and an "All Done" click, and never if its
  // dialog is closed after sending, so the grant is read from the registry too.
  const grantChecks = awaitedGrants.flatMap((grant) =>
    grant.checks.map(({ permission, previousExpiry }) => ({ grant, permission, previousExpiry })),
  );
  const { data: grantReads } = useReadContracts({
    contracts: grantChecks.map(({ grant, permission }) => ({
      address: registry.address,
      abi: registry.abi,
      functionName: "authorizationExpiry" as const,
      args: [account, grant.signer, permission],
      chainId,
    })),
    query: { enabled: grantChecks.length > 0, refetchInterval: 5_000 },
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: grantChecks is derived from awaitedGrants
  useEffect(() => {
    if (grantReads?.length !== grantChecks.length) return;
    for (const grant of awaitedGrants) {
      const landed = grantChecks.every(({ grant: checked, previousExpiry }, i) => {
        const read = grantReads[i];
        return checked !== grant || permissionLanded(read.result, grant.expiry, previousExpiry);
      });
      if (landed) grant.finish();
    }
  }, [awaitedGrants, grantReads]);

  const selectedScopes = SESSION_KEY_SCOPES.filter((s) => checkedScopes[s.id]).map((s) => s.id);

  // An unnamed key has name "", which is no name to keep: the link's suggestion fills in instead.
  const existingKeyName = existingKey?.name || null;

  const expiryChoice = () => resolveExpiry(days, Date.now());
  // Read once per render for the date shown and the Authorize check; submitting reads the clock again.
  const expiryPreview = resolveExpiry(days, nowMs);

  const signerValid = signerMode === "generate" || isAddress(ownAddress);
  // name is optional: the chain doesn't require an origin
  const isBusy = txState === "wallet" || txState === "pending";
  // A closed and reopened dialog must not send a second login for a key whose first one is still landing.
  const signerAwaited =
    signerMode === "own" && awaitedGrants.some((grant) => grant.signer.toLowerCase() === ownAddress.toLowerCase());
  const canCreate = selectedScopes.length > 0 && expiryPreview !== null && signerValid && !isBusy && !signerAwaited;
  const allRequestedAlreadyLonger =
    requestPresets !== null &&
    prefillScopes != null &&
    selectedScopes.length === 0 &&
    allRequestedLive &&
    expiryPreview !== null &&
    prefillScopes.every((id) => isScopeShortened(currentScopeExpiries?.[id], expiryPreview, nowSec));
  const disabledReason = (() => {
    if (canCreate || isBusy || signerAwaited) return null;
    if (allRequestedAlreadyLonger) return "Select a scope to shorten, or increase expiration days.";
    if (selectedScopes.length === 0) return "Select at least one scope to continue.";
    if (expiryPreview === null) return "Enter a valid expiration to continue.";
    if (!signerValid) return "Enter a valid session key address to continue.";
    return null;
  })();
  // The bring-your-own path stays on the form while its login confirms; the
  // fields freeze so the success screen shows what was actually submitted.
  const formLocked = isBusy;
  // normalizeKeyName: the raw input reaches toast titles, the dialog chrome,
  // the download filename, and the onchain origin field — strip control/bidi
  // characters and cap the length once, here, before any of those sinks.
  const cleanName = normalizeKeyName(name);
  // What the form is doing, in order of precedence: an already-authorized key is
  // updated in place, an expired one renewed, a partially authorized one extended
  // with missing scopes, and a link-supplied address with no grant is still new.
  function resolveCreateMode(): CreateMode {
    if (isUpdate) return "update";
    if (isRenewal) return "renew";
    if (isExistingKey) return "add";
    return "new";
  }
  const createMode = resolveCreateMode();

  const handleCreate = async () => {
    const expiry = expiryChoice();
    if (!expiry) return;
    let signerAddress: Hex;
    let key: GeneratedKey | null = null;
    if (signerMode === "generate") {
      const privateKey = generatePrivateKey();
      const keyAccount = privateKeyToAccount(privateKey);
      key = { privateKey, address: keyAccount.address, walletAddress: account };
      setGenerated(key);
      signerAddress = keyAccount.address;
    } else {
      // The button is disabled on an invalid address; this guards any other caller.
      if (!isAddress(ownAddress)) return;
      signerAddress = ownAddress;
    }
    // Captured now: the wallet may switch before the submission resolves.
    const identity: SessionKeysIdentity = { network, account };
    setExpirySec(expiry);
    setSubmitted({
      mode: createMode,
      name: cleanName,
      signer: signerAddress,
      grantor: account,
      scopes: selectedScopes,
    });
    const attempt = {};
    shownAttemptRef.current = attempt;
    // The dialog follows its attempt even after a wallet switch: the banner
    // and the reveal describe this login, and a rejection under any wallet
    // must bring the form back rather than leave "Waiting" on screen.
    const shown = () => shownAttemptRef.current === attempt;
    setTxState("wallet");
    // Reveal the secret NOW — before confirmation — so a mid-flight close can
    // never lose the key of an authorization that lands anyway. The BYO path
    // has no secret, so it stays on the form until the login confirms.
    if (key) setStep("reveal");
    // A new signer is listed at submission, so the row is there while the
    // secret is on screen, and removed if the login reverts. A key the list
    // already holds gets its new scopes only once the login confirms: a
    // revert then changes nothing, and the live key is never dropped.
    let txHash: Hex | undefined;
    const commitRow = () =>
      onCreated(
        { name: cleanName, sessionKeyPublic: signerAddress, scopes: selectedScopes, createdAt: Date.now(), txHash },
        identity,
      );
    const loginArgs = buildLoginArgs(signerAddress, expiry, selectedScopes, cleanName);
    // The wallet's receipt and the registry read race; whichever lands first confirms, once.
    let finished = false;
    const settle = () => {
      finished = true;
      setAwaitedGrants((grants) => grants.filter((pending) => pending !== grant));
    };
    const finish = () => {
      if (finished) return;
      settle();
      commitRow();
      if (shown()) {
        setTxState("confirmed");
        setStep((prev) => (prev === "form" ? "registered" : prev)); // BYO path lands on the success state
      }
      onConfirmed?.(signerAddress);
      if (key) trackSessionKeyCreated(network);
    };
    // Only poll permissions whose expiry is actually changing; a same-second rename
    // cannot be distinguished from the prior expiry and waits on the wallet receipt.
    const changingChecks = selectedScopes
      .map((id) => ({
        permission: SCOPE_BY_ID[id].typehash,
        previousExpiry: currentScopeExpiries?.[id] ?? 0n,
      }))
      .filter(({ previousExpiry }) => previousExpiry !== expiry);
    const grant: AwaitedGrant = { signer: signerAddress, checks: changingChecks, expiry, finish };
    if (changingChecks.length > 0) setAwaitedGrants((grants) => [...grants, grant]);
    try {
      txHash = await execute({
        functionName: "login",
        args: loginArgs,
        metadata: { type: isExistingKey ? "authorizeSessionKey" : "createSessionKey", keyName: cleanName },
        onConfirmed: finish,
        onReverted: () => {
          settle();
          if (!isExistingKey) onFailed?.(signerAddress, identity);
          if (shown()) setTxState("failed");
        },
      });
      if (!finished && shown()) setTxState("pending");
      if (!isExistingKey) commitRow();
    } catch {
      // wallet rejected / submission failed: nothing onchain, no row added.
      // Form inputs are preserved so the user can retry without retyping.
      if (finished) return;
      settle();
      if (shown()) {
        shownAttemptRef.current = null;
        setGenerated(null);
        setTxState("idle");
        setStep("form");
      }
    }
  };

  // Shared by `reset` (dialog closing) and the open-transition effect below
  // (dialog reopening). A previous attempt's tx keeps resolving its
  // optimistic row and toast independently of what the dialog shows.
  const resetFormState = useCallback(() => {
    setStep("form");
    setTxState("idle");
    setName("");
    setCheckedScopes(EMPTY_SELECTION);
    setDays(String(DEFAULT_EXPIRY_DAYS));
    setSignerMode("generate");
    setOwnAddress("");
    setGenerated(null);
    setExpirySec(0n);
    setSubmitted(null);
  }, []);

  const reset = () => {
    shownAttemptRef.current = null; // a pending tx keeps confirming in the background
    resetFormState();
  };

  // Reopening always starts a fresh attempt, regardless of how the dialog was
  // last closed. A submitted tx needs nothing from the dialog to resolve, so
  // there's nothing to preserve here.
  useEffect(() => {
    if (open) resetFormState();
  }, [open, resetFormState]);

  // Declared AFTER the fresh-attempt
  // reset effect: both fire on the open transition and run in declaration
  // order, so the reset must never clobber the request's prefill.
  // Applied once per opening and address: a key that becomes known while the
  // form is open (a chain sync, the login confirming) must not wipe what the
  // owner entered.
  const prefillAppliedFor = useRef<Hex | null>(null);
  useEffect(() => {
    if (!open) {
      prefillAppliedFor.current = null;
      return;
    }
    if (!prefillAddress || prefillAppliedFor.current === prefillAddress) return;
    prefillAppliedFor.current = prefillAddress;
    const openNowMs = Date.now();
    const openNowSec = BigInt(Math.floor(openNowMs / 1000));
    setSignerMode("own");
    setOwnAddress(prefillAddress);
    if (prefillName) setName(prefillName);
    else if (existingKeyName != null) setName(existingKeyName);
    const liveBaseline =
      earliestLiveExpiry(prefillScopes ?? [], currentScopeExpiries, openNowSec) ?? existingKey?.expirySec ?? null;
    let initialDays = DEFAULT_EXPIRY_DAYS;
    if (prefillDays != null) {
      initialDays = prefillDays;
    } else if (liveBaseline != null && isScopeActive(liveBaseline, openNowSec)) {
      initialDays = remainingExpiryDays(liveBaseline, openNowMs);
    }
    setDays(String(initialDays));
    if (requestPresets) {
      const initialTargetExpiry = resolveExpiry(String(initialDays), openNowMs);
      setCheckedScopes(
        Object.fromEntries(
          SESSION_KEY_SCOPES.map((s) => {
            const baseChecked = requestPresets[s.id] === "checked";
            const protectLonger =
              baseChecked && isScopeShortened(currentScopeExpiries?.[s.id], initialTargetExpiry, openNowSec);
            return [s.id, baseChecked && !protectLonger];
          }),
        ) as Record<ScopeId, boolean>,
      );
    }
  }, [
    open,
    prefillAddress,
    existingKeyName,
    existingKey?.expirySec,
    prefillName,
    prefillDays,
    prefillScopes,
    currentScopeExpiries,
    requestPresets,
  ]);

  const closeDialog = () => {
    reset();
    onOpenChange(false);
  };

  const handleOpenChange = (next: boolean) => {
    // Dismissing while busy would abandon the attempt in flight.
    if (!next && isBusy) return;
    if (!next && step === "reveal" && generated) {
      // Every dismissal path except the explicit Done button warns first:
      // once this dialog closes, the secret is gone for good.
      const ok = window.confirm(
        "Make sure you have copied or downloaded your session key — it can never be shown again. Close anyway?",
      );
      if (!ok) return;
    }
    if (!next) reset();
    onOpenChange(next);
  };
  const downloadEnv = () => {
    if (!generated) return;
    download(
      // The on-chain name allows characters a filename cannot; only the filename is narrowed.
      `session-key-${cleanName.replace(/[\\/:*?"<>|]/g, "-") || "unnamed"}.env`,
      buildEnvSnippet(generated.privateKey, generated.address, generated.walletAddress),
      "text/plain",
    );
  };

  const expiryLabel = expirySec > 0n ? formatDateTime(Number(expirySec) * 1000) : "—";

  // Success copy comes from `submitted`, not the checkboxes: it must name what
  // was sent onchain, whatever the live form shows once the login confirms.
  const submittedScopeLabels = (submitted?.scopes ?? []).map((id) => SCOPE_BY_ID[id].label).join(", ");
  const submittedKeyLabel = submitted ? submitted.name || formatAddress(submitted.signer) : "";

  const txBanners: Partial<Record<TxState, ReactNode>> = {
    wallet: (
      <Notice tone='info' className='flex items-center gap-2'>
        <Loader2 className='h-4 w-4 animate-spin shrink-0' />
        <span>
          <b>Finish in your wallet.</b> Approve the transaction there. A Privy wallet shows &ldquo;Transaction
          complete&rdquo; once it confirms; click <b>All Done</b> to finish here.
        </span>
      </Notice>
    ),
    pending: (
      <Notice tone='info' className='flex items-center gap-2'>
        <Loader2 className='h-4 w-4 animate-spin shrink-0' />
        <span>
          <b>Waiting for confirmation…</b> keep this window open. Save your session key below in the meantime.
        </span>
      </Notice>
    ),
    failed: (
      <Notice tone='error'>
        <b>Authorization failed.</b> The transaction did not go through, so this key was never registered. Discard it
        and try again.
      </Notice>
    ),
  };
  const txBanner = txBanners[txState] ?? (
    <Notice tone='ok'>
      ✓ <b>{submittedKeyLabel}</b> is now authorized with <b>{submittedScopeLabels}</b> · active until {expiryLabel}
    </Notice>
  );
  const formCopy = {
    update: {
      title: "Update session key",
      description:
        "Update this session key’s expiry or name on chain. Only checked scopes are sent in the transaction; unchecked scopes keep their current expiry.",
      submit: "Update session key",
    },
    renew: {
      title: "Renew session key",
      description:
        "This key has expired. Its previous scopes are checked again, except destructive ones the link did not request. Every scope you select gets the new expiry; unselected scopes stay expired.",
      submit: "Renew key",
    },
    add: {
      title: "Add scopes to session key",
      description: "Selected scopes are authorized until the new expiry. Unchecked scopes keep their current expiry.",
      submit: "Authorize scopes",
    },
    new: {
      title: "New session key",
      description: "All selected scopes share the same expiry.",
      submit: "Create session key",
    },
  }[createMode];
  // On the link flow the button names the signing account, so it is the last
  // thing read before the wallet prompt.
  const submitLabel = addressLocked ? `Authorize as ${formatAddress(account)}` : formCopy.submit;

  const snippet = generated ? buildEnvSnippet(generated.privateKey, generated.address, generated.walletAddress) : "";

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className='sm:max-w-xl max-h-[85vh] overflow-y-auto'>
        {step === "form" && (
          <>
            <DialogHeader>
              <DialogTitle>{formCopy.title}</DialogTitle>
              <DialogDescription>{formCopy.description}</DialogDescription>
            </DialogHeader>
            {/* Only the bring-your-own path fails while still on the form; the generated path is already on reveal. */}
            {(txState === "wallet" || txState === "failed") && txBanner}
            {addressLocked && (
              <Notice tone='info' className='p-3'>
                Authorizing as <span className='font-mono break-all font-semibold'>{account}</span>. The session key
                will act on behalf of this wallet.
              </Notice>
            )}

            <div className='flex flex-col gap-5'>
              <div className='flex flex-col gap-1.5'>
                <Label htmlFor='sk-name'>
                  Name{" "}
                  {!isExistingKey && (
                    <span className='text-zinc-500 font-normal'>(optional — what is this key for?)</span>
                  )}
                </Label>
                <Input
                  id='sk-name'
                  placeholder='e.g. ci-uploader'
                  value={name}
                  onChange={setName}
                  disabled={formLocked}
                />
                {isExistingKey && existingKeyName && cleanName !== existingKeyName ? (
                  <p className='text-xs text-zinc-500'>
                    Currently &ldquo;{existingKeyName}&rdquo;. Saved on chain with the key, so it is{" "}
                    <b>public and permanent</b>. Don&apos;t put secrets in it.
                  </p>
                ) : (
                  <p className='text-xs text-zinc-500'>
                    Saved on chain with the key, so it is <b>public and permanent</b>. Don&apos;t put secrets in it.
                  </p>
                )}
              </div>

              <div className='flex flex-col gap-2'>
                <Label>Scopes</Label>
                {SESSION_KEY_SCOPES.map((scope) => {
                  const preset = requestPresets?.[scope.id] ?? null;
                  const lockedOff = preset === "locked-off";
                  const currentExpiry = currentScopeExpiries?.[scope.id];
                  const scopeLive = currentExpiry !== undefined && isScopeActive(currentExpiry, nowSec);
                  const wouldShorten = isScopeShortened(currentExpiry, expiryPreview, nowSec);
                  return (
                    <label
                      key={scope.id}
                      className={clsx(
                        "flex items-start gap-3 rounded-lg border p-3",
                        lockedOff ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                        scope.destructive
                          ? "border-amber-300 dark:border-amber-800"
                          : "border-zinc-200 dark:border-zinc-700",
                      )}
                    >
                      <input
                        type='checkbox'
                        className='mt-1'
                        disabled={lockedOff || formLocked}
                        checked={checkedScopes[scope.id]}
                        onChange={(e) => setCheckedScopes((prev) => ({ ...prev, [scope.id]: e.target.checked }))}
                      />
                      <span>
                        <span className='block text-sm font-medium'>
                          {scope.label}
                          {scope.destructive && (
                            <span className='ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'>
                              destructive
                            </span>
                          )}
                          {lockedOff && <span className='ml-2 text-xs font-normal text-zinc-500'>Not requested</span>}
                        </span>
                        <span className='block text-xs text-zinc-500'>{scope.description}</span>
                        {scopeLive && (
                          <span className='block text-xs mt-1 text-zinc-500'>
                            Currently active until {formatDateTime(Number(currentExpiry) * 1000)}.
                          </span>
                        )}
                        {wouldShorten && checkedScopes[scope.id] && expiryPreview !== null && (
                          <span className='block text-xs mt-1 text-amber-700 dark:text-amber-400'>
                            Shortens this scope from {formatDateTime(Number(currentExpiry) * 1000)} to{" "}
                            {formatDateTime(Number(expiryPreview) * 1000)}.
                          </span>
                        )}
                        {wouldShorten && !checkedScopes[scope.id] && (
                          <span className='block text-xs mt-1 text-zinc-500'>
                            Already expires later than the selected date. Leave unchecked to keep its current expiry.
                          </span>
                        )}
                        {prefillScopes?.includes(scope.id) && scope.destructive && checkedScopes[scope.id] && (
                          <span className='block text-xs mt-1 text-amber-700 dark:text-amber-400'>
                            Requested by the link. Untick it unless this key should be able to do this.
                          </span>
                        )}
                        {preset === "unchecked" && !checkedScopes[scope.id] && (
                          <span className='block text-xs mt-1 text-amber-700 dark:text-amber-400'>
                            This key held it before. Check to renew it too.
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
                {requestPresets && prefillScopes ? (
                  <>
                    {prefillScopes.some(
                      (id) => !checkedScopes[id] && !isScopeActive(currentScopeExpiries?.[id] ?? 0n, nowSec),
                    ) && (
                      <p className='text-xs text-amber-700 dark:text-amber-400'>
                        Granting fewer scopes than requested — some operations may fail.
                      </p>
                    )}
                    {allRequestedAlreadyLonger && (
                      <p className='text-xs text-zinc-500'>
                        Every requested scope already expires after the selected date. Increase the days or check a
                        scope to shorten it.
                      </p>
                    )}
                  </>
                ) : (
                  <p className='text-xs text-zinc-500'>
                    Pick only what the key holder needs. Uploads need "Create data set" and "Add pieces". The two marked
                    destructive let the holder remove data or end service.
                  </p>
                )}
              </div>

              <div className='flex flex-col gap-1.5'>
                <Label htmlFor='sk-expiry'>
                  Expiration <span className='text-zinc-500 font-normal'>(days)</span>
                </Label>
                {/* Text, not number: a number input takes 1e2 or 7.0 as valid, which the form refuses.
                    Native, not the library Input: that one overwrites aria-invalid and aria-describedby. */}
                <input
                  id='sk-expiry'
                  type='text'
                  inputMode='numeric'
                  pattern='[0-9]*'
                  className='rounded-md border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm'
                  value={days}
                  onChange={(e) => setDays(e.target.value)}
                  disabled={formLocked}
                  aria-invalid={!expiryPreview}
                  aria-describedby='sk-expiry-hint'
                />
                {expiryPreview ? (
                  <p id='sk-expiry-hint' className='text-xs text-zinc-500'>
                    The key stops working on {formatDateTime(Number(expiryPreview) * 1000)}. Every key has to expire.
                  </p>
                ) : (
                  <p id='sk-expiry-hint' className='text-xs text-red-600'>
                    Enter a whole number of days, at least 1, ending by {formatDateTime(MAX_EXPIRY_SEC * 1000)}.
                  </p>
                )}
              </div>

              <div className='flex flex-col gap-2'>
                <Label>Session signer</Label>
                {!addressLocked && (
                  <label className='flex items-start gap-3 rounded-lg border border-zinc-200 dark:border-zinc-700 p-3 cursor-pointer'>
                    <input
                      type='radio'
                      disabled={formLocked}
                      name='sk-signer'
                      className='mt-1'
                      checked={signerMode === "generate"}
                      onChange={() => setSignerMode("generate")}
                    />
                    <span>
                      <span className='block text-sm font-medium'>Generate for me (default)</span>
                      <span className='block text-xs text-zinc-500'>
                        Creates a <b>private key + public address keypair</b> in your browser. The private key is
                        revealed on the next screen but is never stored, so{" "}
                        <b>make sure you save it somewhere safe immediately</b>.
                      </span>
                    </span>
                  </label>
                )}
                <label className='flex items-start gap-3 rounded-lg border border-zinc-200 dark:border-zinc-700 p-3 cursor-pointer'>
                  <input
                    type='radio'
                    disabled={formLocked}
                    name='sk-signer'
                    className='mt-1'
                    checked={signerMode === "own"}
                    onChange={() => setSignerMode("own")}
                  />
                  <span className='flex-1'>
                    <span className='block text-sm font-medium'>I'll bring my own address</span>
                    <span className='block text-xs text-zinc-500'>
                      Generate the keypair yourself and paste <b>only</b> the session key's <b>public address</b> — the
                      private key should never touch this console.
                    </span>
                    {signerMode === "own" && addressLocked && (
                      <span className='mt-2 flex items-center gap-2 rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-3 py-2'>
                        <code className='flex-1 text-sm font-mono break-all'>{ownAddress}</code>
                        <CopyButton value={ownAddress} tooltipText='Copy address' successMessage='Address copied' />
                      </span>
                    )}
                    {signerMode === "own" && !addressLocked && (
                      <input
                        type='text'
                        disabled={formLocked}
                        placeholder='0x… session key public address'
                        className='mt-2 w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-2 text-sm font-mono'
                        value={ownAddress}
                        onChange={(e) => setOwnAddress(e.target.value.trim())}
                      />
                    )}
                    {signerMode === "own" && ownAddress.length > 0 && !isAddress(ownAddress) && (
                      <span className='block text-xs text-red-600 mt-1'>Not a valid address.</span>
                    )}
                    {signerMode === "own" && addressLocked && (
                      <span className='block text-xs text-amber-700 dark:text-amber-400 mt-1'>
                        This address came from the link. If it is not the one you expect, do not approve it.
                      </span>
                    )}
                  </span>
                </label>
              </div>
            </div>

            <DialogFooter className='sm:items-center'>
              {disabledReason && (
                <p id='sk-submit-hint' className='text-xs text-zinc-500 sm:mr-auto'>
                  {disabledReason}
                </p>
              )}
              <Button
                variant='primary'
                size='compact'
                disabled={!canCreate}
                aria-describedby={disabledReason ? "sk-submit-hint" : undefined}
                onClick={handleCreate}
              >
                {isBusy || signerAwaited ? (
                  <span className='flex items-center gap-2'>
                    <Loader2 className='h-4 w-4 animate-spin' />{" "}
                    {txState === "wallet" ? "Waiting for your wallet…" : "Waiting for confirmation…"}
                  </span>
                ) : (
                  submitLabel
                )}
              </Button>
            </DialogFooter>
          </>
        )}

        {step === "reveal" && (
          <>
            <DialogHeader>
              <DialogTitle>Your session key</DialogTitle>
            </DialogHeader>

            {txBanner}

            <Notice
              tone='warn'
              title={"⚠ Copy your session key now — it won't be shown again."}
              className='p-4 flex flex-col gap-3'
            >
              <div className='relative'>
                <code className='block rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-3 pr-10 text-xs break-all whitespace-pre-wrap'>
                  {snippet}
                </code>
                <CopyButton
                  value={snippet}
                  tooltipText='Copy session key env snippet'
                  successMessage='Session key copied — it will not be shown again'
                  className='absolute top-2 right-2 bg-white/80 dark:bg-zinc-900/80 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                />
              </div>
              <div className='flex flex-wrap items-center gap-4'>
                <button
                  type='button'
                  onClick={downloadEnv}
                  className='text-xs text-zinc-600 dark:text-zinc-300 underline underline-offset-2'
                >
                  Download .env
                </button>
              </div>
              <p className='text-xs text-amber-900/80 dark:text-amber-200/80'>
                <b>SESSION_KEY is the secret.</b> It was made in your browser and is never stored here; only its address
                went on chain. Anyone who has it can use the scopes above until the key expires, so treat it like a
                password. Save the snippet as a file and point filecoin-pin at it with --credentials-file, or export the
                variables in your app's environment. It is shown only once.
              </p>
            </Notice>

            <DialogFooter>
              <Button variant='primary' size='compact' onClick={closeDialog}>
                {txState === "failed" ? "Close" : "Done — I saved the key"}
              </Button>
            </DialogFooter>
          </>
        )}

        {step === "registered" && submitted && (
          <>
            <DialogHeader>
              <DialogTitle>{SUCCESS_TITLES[submitted.mode]}</DialogTitle>
              <DialogDescription>
                <b>{submittedKeyLabel}</b> is active until {expiryLabel}
              </DialogDescription>
            </DialogHeader>
            <div className='rounded-lg border border-green-200 bg-green-50 dark:bg-green-950 dark:border-green-900 p-4 text-sm text-green-900 dark:text-green-200'>
              <span className='font-mono break-all'>{submitted.signer}</span> is now authorized
              {addressLocked && (
                <>
                  {" "}
                  to act for <span className='font-mono break-all'>{submitted.grantor}</span>
                </>
              )}{" "}
              with <b>{submittedScopeLabels}</b>.
            </div>
            <DialogFooter>
              <Button variant='primary' size='compact' onClick={() => handleOpenChange(false)}>
                Done
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
