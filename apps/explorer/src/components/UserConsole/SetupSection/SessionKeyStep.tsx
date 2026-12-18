"use client";
import { Button } from "@filecoin-foundation/ui-filecoin/Button";
import { useState } from "react";
import type { Hex } from "viem";
import { useReadContracts } from "wagmi";
import CopyButton from "@/components/shared/CopyButton";
import { Notice } from "@/components/shared/Notice";
import { CreateKeyFlow } from "@/components/UserConsole/SessionKeysSection/CreateKeyFlow";
import { getChain } from "@/constants/chains";
import type { SessionKeyWithStatus, useSessionKeys } from "@/hooks/useSessionKeys";
import type { Network } from "@/types";
import { formatDateTime } from "@/utils/formatter";
import {
  DEFAULT_EXPIRY_DAYS,
  type ExistingKeyPrefill,
  existingKeyPrefill,
  hasUniformExpiry,
  isScopeActive,
  SCOPE_BY_ID,
  type ScopeId,
} from "@/utils/sessionKeys";
import type { SessionKeyRequest } from "@/utils/setupLink";
import { type KeyGrant, keyGrant, SETUP_POLL_MS } from "./data/setupStatus";
import { Detail, SetupStep, type StepTone } from "./SetupStep";

const nowSec = () => BigInt(Math.floor(Date.now() / 1000));

/** A link naming the connected wallet itself, which can never be its own session key. */
const isOwnWallet = (key: Hex, account: Hex) => key.toLowerCase() === account.toLowerCase();

/** Once every scope is granted there is nothing left to wait for, so the poll only watches for a revoke or expiry. */
const AUTHORIZED_POLL_MS = 60_000;

/**
 * The registry's live answer for each scope the link requests, polled so a
 * grant sent elsewhere shows up too. Not read for the wallet's own address,
 * which can never be authorized.
 */
export function useKeyGrant(network: Network, account: Hex, request: SessionKeyRequest | null) {
  const chain = getChain(network);
  const registry = chain.contracts.sessionKeyRegistry;
  const isSelf = request !== null && isOwnWallet(request.address, account);
  const scopes = request?.scopes ?? [];
  const { data, dataUpdatedAt, isError, refetch } = useReadContracts({
    contracts: request
      ? request.scopes.map((scopeId) => ({
          address: registry.address,
          abi: registry.abi,
          functionName: "authorizationExpiry" as const,
          args: [account, request.address, SCOPE_BY_ID[scopeId].typehash] as const,
          chainId: chain.id,
        }))
      : [],
    query: {
      enabled: request !== null && !isSelf,
      refetchInterval: (query) =>
        keyGrant(scopes, query.state.data, nowSec()).state === "authorized" ? AUTHORIZED_POLL_MS : SETUP_POLL_MS,
    },
  });
  if (!request || isSelf) {
    return { grant: { state: "none", scopeExpiries: {} } as KeyGrant, dataUpdatedAt: 0, isError: false, refetch };
  }
  // Measured at the last read, so a grant that expires while the page is open stops counting at the next poll.
  return {
    grant: keyGrant(request.scopes, data, BigInt(Math.floor(dataUpdatedAt / 1000))),
    dataUpdatedAt,
    isError,
    refetch,
  };
}

const GRANT_STATUS: Record<KeyGrant["state"], StepTone> = {
  loading: "waiting",
  unreadable: "problem",
  none: "todo",
  partial: "problem",
  authorized: "done",
};

function grantLabel(grant: KeyGrant) {
  switch (grant.state) {
    case "loading":
      return "Checking authorization…";
    case "unreadable":
      return "Could not read its status";
    case "none":
      return "Not authorized";
    case "partial":
      return "Some requested actions are missing";
    case "authorized":
      return `Authorized until ${formatDateTime(Number(grant.expiresAt) * 1000)}`;
  }
}

function stepStatus(grant: KeyGrant, updatePending: boolean, refreshing: boolean): { tone: StepTone; label: string } {
  if (refreshing) return { tone: "waiting", label: "Refreshing authorization…" };
  if (grant.state === "authorized" && updatePending) {
    return { tone: "todo", label: "Authorized · update requested" };
  }
  return { tone: GRANT_STATUS[grant.state], label: grantLabel(grant) };
}

const formatDaysFromSubmission = (days: number) => `${days} ${days === 1 ? "day" : "days"} from submission`;

/**
 * What the step shows for expiration: an already-authorized key shows its live
 * on-chain expiry (with the link's requested days beside it if given); otherwise
 * the link's requested days, the known active key's expiry, or the default days.
 */
function expiryText(grant: KeyGrant, existing: ExistingKeyPrefill | null, requestedDays: number | null) {
  if (grant.state === "authorized") return formatDateTime(Number(grant.expiresAt) * 1000);
  if (requestedDays !== null) return formatDaysFromSubmission(requestedDays);
  if (existing?.expirySec != null) return formatDateTime(Number(existing.expirySec) * 1000);
  return formatDaysFromSubmission(DEFAULT_EXPIRY_DAYS);
}

interface SessionKeyStepProps {
  number: number;
  network: Network;
  account: Hex;
  request: SessionKeyRequest;
  grant: KeyGrant;
  sessionKeys: ReturnType<typeof useSessionKeys>;
  listed?: SessionKeyWithStatus;
  updatePending: boolean;
  refreshing?: boolean;
  onGranted: () => void;
  encryption?: boolean;
}

/**
 * Authorize the key the link names. The New session key dialog does the
 * signing: it opens with the link's address, scopes, name and days, and the
 * owner can still narrow the scopes or change the name and expiry.
 */
export const SessionKeyStep = ({
  number,
  network,
  account,
  request,
  grant,
  sessionKeys,
  listed,
  updatePending,
  refreshing = false,
  onGranted,
  encryption,
}: SessionKeyStepProps) => {
  const [open, setOpen] = useState(false);
  const { addKey, removeKey, refetchStatuses, statusReadsPending, markConfirmed, registry } = sessionKeys;
  const explorerUrl = getChain(network).blockExplorers?.default.url;
  const isSelf = isOwnWallet(request.address, account);
  // A key this browser already lists opens as an add-scopes or renewal form, which needs its
  // live reads first: opening before they resolve would offer a fresh expiry for a key that may be active.
  const listedPending = listed?.status === "unknown";
  const listedUnreadable = listedPending && !statusReadsPending;
  const existing = existingKeyPrefill(listed);
  const currentName = listed?.name || null;
  const grantScopeExpiries =
    grant.state === "authorized" || grant.state === "partial" || grant.state === "none"
      ? grant.scopeExpiries
      : undefined;
  const currentScopeExpiries: Partial<Record<ScopeId, bigint>> | null =
    listed?.scopeExpiries || grantScopeExpiries ? { ...listed?.scopeExpiries, ...grantScopeExpiries } : null;
  const showPerScopeExpiry =
    (grant.state === "authorized" && !hasUniformExpiry(request.scopes, grant.scopeExpiries)) ||
    grant.state === "partial";
  const now = nowSec();

  const action = (() => {
    if (isSelf) return null;
    if (listedUnreadable) {
      return (
        <Button variant='ghost' size='compact' onClick={() => refetchStatuses()}>
          Retry status check
        </Button>
      );
    }
    if (grant.state === "authorized") {
      return (
        <Button
          variant={updatePending ? "primary" : "ghost"}
          size='compact'
          disabled={listedPending}
          onClick={() => setOpen(true)}
        >
          {listedPending ? "Checking key status…" : "Update session key"}
        </Button>
      );
    }
    return (
      <Button variant='primary' size='compact' disabled={listedPending} onClick={() => setOpen(true)}>
        {listedPending ? "Checking key status…" : "Review permissions"}
      </Button>
    );
  })();

  return (
    <SetupStep
      number={number}
      title='Authorize a session key'
      description='A session key is a separate credential held by this tool. It can perform the storage actions you allow without asking your wallet each time. It cannot withdraw funds, but its storage actions can incur charges under your Warm Storage approval.'
      status={stepStatus(grant, updatePending, refreshing)}
    >
      <dl className='divide-y rounded-lg border px-4 text-sm'>
        <Detail term='Session key'>
          <span className='inline-flex max-w-full items-start gap-1.5'>
            <span className='font-mono text-xs break-all leading-5'>{request.address}</span>
            <CopyButton
              value={request.address}
              tooltipText='Copy session key address'
              successMessage='Address copied'
            />
          </span>
          <span className='mt-0.5 block text-xs text-muted-foreground'>
            Public address of the tool’s credential. Check it matches your terminal.
          </span>
        </Detail>
        {(currentName || request.name) && (
          <Detail term='Name'>
            {listed !== undefined && request.name && listed.name !== request.name ? (
              <>
                <span className={currentName ? undefined : "text-muted-foreground"}>{currentName ?? "Unnamed"}</span>
                <span className='mt-0.5 block text-xs text-muted-foreground'>
                  Link requests &ldquo;{request.name}&rdquo;
                </span>
              </>
            ) : (
              (request.name ?? currentName)
            )}
          </Detail>
        )}
        <Detail term='Scopes'>
          <ul className='flex flex-col gap-0.5'>
            {request.scopes.map((id) => {
              const scopeExpiry = grantScopeExpiries?.[id];
              const scopeLive = scopeExpiry !== undefined && isScopeActive(scopeExpiry, now);
              return (
                <li key={id}>
                  {SCOPE_BY_ID[id].label}
                  {/* The badge the New session key dialog puts on the same scopes. */}
                  {SCOPE_BY_ID[id].destructive && (
                    <span className='ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'>
                      Can remove stored data
                    </span>
                  )}
                  {showPerScopeExpiry && (
                    <span className='ml-2 text-xs text-muted-foreground'>
                      {scopeLive ? `until ${formatDateTime(Number(scopeExpiry) * 1000)}` : "(not authorized)"}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </Detail>
        <Detail term='Expiration'>
          {expiryText(grant, existing, request.days)}
          {grant.state === "authorized" && request.days !== null && (
            <span className='mt-0.5 block text-xs text-muted-foreground'>
              Link requests {formatDaysFromSubmission(request.days)}
            </span>
          )}
          {encryption && (
            <p className='mt-1 text-xs text-muted-foreground'>
              This expiry does not take back an encryption key you share in the next step.
            </p>
          )}
        </Detail>
      </dl>
      {isSelf ? (
        <Notice tone='error' role='alert' title='Use a separate session key' className='mt-4'>
          <p className='text-xs mt-1'>
            This is your connected wallet’s address. Run the command again to create a separate credential for the tool.
          </p>
        </Notice>
      ) : (
        action && <div className='mt-4'>{action}</div>
      )}

      <CreateKeyFlow
        open={open}
        onOpenChange={setOpen}
        network={network}
        account={account}
        registry={registry}
        explorerUrl={explorerUrl}
        prefillAddress={request.address}
        prefillScopes={request.scopes}
        prefillName={request.name}
        prefillDays={request.days}
        existingKey={existing}
        currentScopeExpiries={currentScopeExpiries}
        onCreated={addKey}
        onConfirmed={(signer) => {
          markConfirmed(signer);
          onGranted();
        }}
        onFailed={removeKey}
      />
    </SetupStep>
  );
};
