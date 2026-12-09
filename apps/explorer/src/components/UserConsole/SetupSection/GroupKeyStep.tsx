"use client";
import { Button } from "@filecoin-foundation/ui-filecoin/Button";
import { ExternalTextLink } from "@filecoin-foundation/ui-filecoin/TextLink/ExternalTextLink";
import { Switch } from "@filecoin-pay/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@filecoin-pay/ui/components/tooltip";
import { paginate } from "@filoz/synapse-core";
import { dataSetLiveCall } from "@filoz/synapse-core/pdp-verifier";
import {
  getAllDataSetMetadataCall,
  getClientDataSetIds,
  parseAllDataSetMetadata,
} from "@filoz/synapse-core/warm-storage";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CircleHelp } from "lucide-react";
import { useState } from "react";
import type { Hex, WalletClient } from "viem";
import { usePublicClient, useWalletClient } from "wagmi";
import CopyButton from "@/components/shared/CopyButton";
import { Notice } from "@/components/shared/Notice";
import { getChain } from "@/constants/chains";
import type { Network } from "@/types";
import { formatDateTime } from "@/utils/formatter";
import {
  type ChosenGroupKey,
  chooseGroupKey,
  GROUP_KEY_ID_KEY,
  type GroupGrantNode,
  type GroupKeyDataSet,
  groupOf,
  issueGroupKeyGrant,
} from "@/utils/groupKeyGrant";
import { waitForPrivyModalToClose } from "@/utils/privy-modal";
import { DEFAULT_EXPIRY_DAYS, MAX_EXPIRY_SEC, resolveExpiry } from "@/utils/sessionKeys";
import { type KeyAgreementRequest, verifyKeyAgreementKey } from "@/utils/setupLink";
import { type GroupKeyPhase, groupKeyPhase } from "./data/setupStatus";
import { GroupTree } from "./GroupTree";
import { Detail, SetupStep, type StepTone } from "./SetupStep";

/** What signing gives away, for the node it signs for. */
export function groupKeyWarning(node: GroupGrantNode): string {
  const group = groupOf(node);
  const what =
    group === null
      ? "every data set created and every piece uploaded under this group key"
      : `every piece uploaded under the group "${group}" and the groups beneath it`;
  const under = group === null ? "this group key" : "this group";
  return `Only continue if you trust this key with ${what}. Revoking the session key or letting it expire only ends its scopes — it does not take back the encryption key: anyone who obtained it keeps decrypting everything under ${under}, existing and future uploads, and can share the contents or the key with others.`;
}

/**
 * Which group key the owner's live data sets settle on, by the rule shared with
 * filecoin-pin. Reads the liveness and metadata of every data set the owner pays
 * for, a page at a time (never its provider), and keeps the live ones that record
 * a group key. Read once per page load, since the
 * scan is O(data sets) and the group key shown must be the one signed for: a
 * remount, or another setup link opened in this tab within the query cache's
 * lifetime, reuses the result.
 */
function useGroupKeyChoice(network: Network, owner: Hex, enabled: boolean) {
  const client = usePublicClient({ chainId: getChain(network).id });
  return useQuery({
    queryKey: ["group-key-choice", network, owner.toLowerCase()],
    enabled: enabled && !!client,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () => {
      if (!client) throw new Error("No client for this network");
      // Only what the choice reads: a page of ids, then each one's liveness and metadata in one multicall.
      const readPage = async ({ cursor }: { cursor: bigint }) => {
        const { items: ids, nextCursor } = await getClientDataSetIds(client, { address: owner, cursor });
        if (ids.length === 0) return { items: [], nextCursor };
        const results = await client.multicall({
          allowFailure: false,
          contracts: ids.flatMap((dataSetId) => [
            dataSetLiveCall({ chain: client.chain, dataSetId }),
            getAllDataSetMetadataCall({ chain: client.chain, dataSetId }),
          ]),
        });
        // The results alternate by data set: dataSetLive, then getAllDataSetMetadata.
        const items = ids.map((dataSetId, i) => ({
          dataSetId,
          live: results[2 * i] === true,
          metadata: parseAllDataSetMetadata(results[2 * i + 1] as Parameters<typeof parseAllDataSetMetadata>[0]),
        }));
        return { items, nextCursor };
      };
      const tagged: GroupKeyDataSet[] = [];
      for await (const dataSet of paginate(readPage)) {
        if (dataSet.live && typeof dataSet.metadata[GROUP_KEY_ID_KEY] === "string") {
          tagged.push({ dataSetId: dataSet.dataSetId, metadata: dataSet.metadata });
        }
      }
      return chooseGroupKey(owner, tagged);
    },
  });
}

const SIGN = "Sign to share the group key";

/**
 * Each phase's status, and its sign button: hidden where the step offers no
 * signing at all, else shown with `button` (default {@link SIGN}) as its label.
 */
const GROUP_KEY_STATUS: Record<
  GroupKeyPhase["phase"],
  { tone: StepTone; label: string; sign: "hidden" | "disabled" | "enabled"; button?: string }
> = {
  issued: { tone: "done", label: "Encryption Grant created — copy it to your terminal", sign: "hidden" },
  "unsigned-pubkey": { tone: "problem", label: "Key not signed by the session key", sign: "hidden" },
  "checking-key": { tone: "waiting", label: "Checking session key…", sign: "disabled" },
  "key-refresh-failed": { tone: "problem", label: "Could not refresh the session key’s expiry", sign: "disabled" },
  "read-failed": { tone: "problem", label: "Could not read your data sets", sign: "disabled" },
  "inconsistent-default": { tone: "problem", label: "Could not choose a group key", sign: "disabled" },
  choosing: { tone: "waiting", label: "Finding the group key…", sign: "disabled" },
  // useWalletClient resolves after a connect or chain switch; until then nothing can sign.
  "connecting-wallet": {
    tone: "waiting",
    label: "Connecting wallet…",
    sign: "disabled",
    button: "Connecting wallet…",
  },
  "invalid-expiry": { tone: "problem", label: "Choose a valid expiration", sign: "disabled" },
  signing: {
    tone: "waiting",
    label: "Waiting for wallet signatures…",
    sign: "disabled",
    button: "Waiting for wallet signatures…",
  },
  "sign-failed": {
    tone: "problem",
    label: "Encryption Grant was not created",
    sign: "enabled",
    button: "Try signing again",
  },
  ready: { tone: "todo", label: "Ready to share", sign: "enabled" },
};

/** The one notice a phase shows, if any. */
const GroupKeyNotice = ({
  phase,
  onRetryRead,
  onRetryKeyRefresh,
}: {
  phase: GroupKeyPhase;
  onRetryRead: () => void;
  onRetryKeyRefresh?: () => void;
}) => {
  switch (phase.phase) {
    case "unsigned-pubkey":
      return (
        <Notice tone='error' role='alert' title='Encryption recipient could not be verified' className='mt-4'>
          <p className='mt-1 text-xs'>
            This encryption public key was not signed by the session key above. No Grant was created. Run the command
            again for a new setup link.
          </p>
        </Notice>
      );
    case "key-refresh-failed":
      return (
        <Notice tone='error' role='alert' title='Could not refresh the session key’s expiry' className='mt-4'>
          <p>
            The updated session key expiry could not be read from the chain. Retry before sharing an encryption key so
            the Grant uses the new expiry.
          </p>
          {onRetryKeyRefresh && (
            <Button variant='ghost' size='compact' className='mt-2' onClick={onRetryKeyRefresh}>
              Retry
            </Button>
          )}
        </Notice>
      );
    case "read-failed":
      return (
        <Notice tone='error' role='alert' title='Could not check your encryption group' className='mt-4'>
          <p>Your data sets could not be read. Retry before sharing an encryption key.</p>
          <Button variant='ghost' size='compact' className='mt-2' onClick={onRetryRead}>
            Retry
          </Button>
        </Notice>
      );
    case "inconsistent-default":
      return (
        <Notice tone='error' role='alert' title='Encryption group records disagree' className='mt-4'>
          <p className='mt-1 text-xs'>
            Data sets {phase.dataSetIds.join(", ")} record conflicting encryption details for group {phase.groupKeyId}.
            No Grant was created. Resolve these records before continuing.
          </p>
        </Notice>
      );
    case "sign-failed":
      return (
        <Notice tone='error' role='alert' title='Encryption Grant was not created' className='mt-4'>
          <p className='mt-1 text-xs break-words'>The signing process did not complete. {phase.message}</p>
        </Notice>
      );
    case "issued":
    case "checking-key":
    case "choosing":
    case "connecting-wallet":
    case "invalid-expiry":
    case "signing":
    case "ready":
      return null;
    default:
      return phase satisfies never;
  }
};

const GrantOutput = ({ id, node, grant }: { id: string; node: GroupGrantNode; grant: string }) => (
  <div className='mt-4 flex flex-col gap-2'>
    <label htmlFor={id} className='text-sm font-medium'>
      {node === "groupKey" ? "Encryption Grant for this session key" : `Encryption Grant for group ${groupOf(node)}`}
    </label>
    <div className='flex items-start gap-2'>
      <textarea
        id={id}
        readOnly
        rows={4}
        value={grant}
        className='min-w-0 flex-1 resize-none rounded-lg border bg-muted/40 p-3 font-mono text-xs break-all'
      />
      <CopyButton value={grant} tooltipText='Copy Grant' successMessage='Grant copied' />
    </div>
  </div>
);

/** The chosen group key: a new one, or the one the owner's data sets record. */
const GroupKeyDetail = ({ groupKey, whole }: { groupKey: ChosenGroupKey | null; whole: boolean }) => {
  if (!groupKey) return "Not chosen yet";
  return (
    <>
      <span className='font-mono text-xs break-all'>{groupKey.groupKeyId}</span>
      <span className='mt-0.5 block text-xs text-muted-foreground'>
        {whole
          ? "Public identifier, not the secret key. Access covers everything encrypted with this group key — existing and future uploads."
          : "Public identifier, not the secret key. The group below sits inside this group key."}
      </span>
    </>
  );
};

/** The group the Grant opens, in plain words. */
const AccessText = ({ node }: { node: GroupGrantNode }) => {
  const group = groupOf(node);
  if (group === null) {
    return (
      <span className='block'>
        <span className='font-medium'>Whole group key.</span> This key can read and write everything under this group
        key.
      </span>
    );
  }
  return (
    <span className='block'>
      This key can read and write <code className='font-mono'>{group}</code> only, with the groups beneath it. The group
      name is visible in every encrypted piece written under it.
    </span>
  );
};

const ExpiryDetail = ({
  expires,
  issued,
  expiryPreview,
  days,
  onDaysChange,
  readOnly,
  disabled,
}: {
  expires: bigint | null;
  issued: boolean;
  expiryPreview: bigint | null;
  days: string;
  onDaysChange: (value: string) => void;
  readOnly: boolean;
  disabled: boolean;
}) => {
  if (issued && expires !== null) {
    return <span>{formatDateTime(Number(expires) * 1000)}</span>;
  }
  if (expires !== null) {
    return (
      <>
        <span>{formatDateTime(Number(expires) * 1000)}</span>
        <span className='mt-0.5 block text-xs text-muted-foreground'>Matches the session key’s on-chain expiry.</span>
      </>
    );
  }
  if (readOnly) {
    return <span>{expiryPreview ? formatDateTime(Number(expiryPreview) * 1000) : "—"}</span>;
  }
  return (
    <div className='flex flex-col gap-1.5'>
      <label htmlFor='group-key-expiry' className='text-xs text-muted-foreground'>
        Days until this Grant expires
      </label>
      <input
        id='group-key-expiry'
        type='text'
        inputMode='numeric'
        pattern='[0-9]*'
        className='w-32 rounded-md border border-zinc-300 dark:border-zinc-700 bg-transparent px-3 py-1.5 text-sm'
        value={days}
        onChange={(e) => onDaysChange(e.target.value)}
        disabled={disabled}
        aria-invalid={!expiryPreview}
        aria-describedby='group-key-expiry-hint'
      />
      {expiryPreview ? (
        <p id='group-key-expiry-hint' className='text-xs text-muted-foreground'>
          The Grant expires on {formatDateTime(Number(expiryPreview) * 1000)}.
        </p>
      ) : (
        <p id='group-key-expiry-hint' className='text-xs text-red-600'>
          Enter a whole number of days, at least 1, ending by {formatDateTime(MAX_EXPIRY_SEC * 1000)}.
        </p>
      )}
    </div>
  );
};

/** The warning and the sign button; nothing where the phase offers no signing. */
const SignArea = ({
  phase,
  warning,
  whole,
  onSign,
}: {
  phase: GroupKeyPhase["phase"];
  warning: string;
  whole: boolean;
  onSign: () => void;
}) => {
  const { sign, button = SIGN } = GROUP_KEY_STATUS[phase];
  if (sign === "hidden") return null;
  return (
    <>
      <Notice tone='warn' title='Encryption access cannot be revoked' className='mt-4'>
        <p className='mt-1'>
          <span>{warning}</span> Read more about{" "}
          <ExternalTextLink href='https://docs.filecoin.cloud/developer-guides/encryption/share-encrypted-data/#limits'>
            lifecycle and limits
          </ExternalTextLink>
          .
        </p>
      </Notice>
      <p className='mt-4 text-sm'>
        Your wallet signs 2 messages (3 for a new group key). No transaction or network fee.
      </p>
      <details className='mt-2 rounded-lg border border-zinc-200 dark:border-zinc-700 px-4 py-3 text-sm'>
        <summary className='cursor-pointer font-medium'>What will my wallet sign?</summary>
        <ol className='mt-2 list-decimal space-y-1 pl-5 text-zinc-600 dark:text-zinc-400'>
          <li>A signature that derives the group key.</li>
          <li>For a new group key, the same signature again, to check it is reproducible.</li>
          <li>
            A signature that authorizes the {whole ? "group key's" : "group's"} encrypted delivery to this session key.
          </li>
        </ol>
        <p className='mt-2 text-zinc-600 dark:text-zinc-400'>
          Encryption is optional and per-upload; it never changes files already uploaded. Read more in the{" "}
          <ExternalTextLink href='https://docs.filecoin.cloud/developer-guides/encryption/keysmith-encryption-keys/'>
            encryption guide
          </ExternalTextLink>
          .
        </p>
      </details>
      <div className='mt-4'>
        <Button variant='primary' size='compact' disabled={sign === "disabled"} onClick={onSign}>
          {button}
        </Button>
      </div>
    </>
  );
};

interface GroupKeyStepProps {
  number: number;
  network: Network;
  account: Hex;
  /** The session key the link names: the Grant's only possible holder. */
  sessionKey: Hex;
  keyAgreement: KeyAgreementRequest;
  /** The session key's on-chain authorization expiry (unix seconds) when live, else null to let the owner pick days. */
  expires: bigint | null;
  /** True while the session key's on-chain expiry is loading or refreshing after an update in the previous step. */
  checkingKey?: boolean;
  /** True after a post-login expiry refresh failed, blocking signing until a retry succeeds. */
  keyRefreshFailed?: boolean;
  /** Retries the post-login on-chain expiry refresh. */
  onRetryKeyRefresh?: () => void;
  /** Suggested expiry in days from the setup link, used when `expires` is null. */
  defaultDays?: number | null;
  onIssued: () => void;
}

/**
 * Give the session key the owner's group key, so its holder can encrypt and
 * decrypt without the wallet. The wallet signs for the group key (twice for a
 * new one, to check it signs deterministically), then signs the claim that
 * sets the date the CLI accepts the Grant until. Nothing
 * is written on chain or stored: the Grant is shown once to paste, and a
 * reload offers the step again.
 */
export const GroupKeyStep = ({
  number,
  network,
  account,
  sessionKey,
  keyAgreement,
  expires,
  checkingKey = false,
  keyRefreshFailed = false,
  onRetryKeyRefresh,
  defaultDays,
  onIssued,
}: GroupKeyStepProps) => {
  const chainId = getChain(network).id;
  const { data: wallet } = useWalletClient({ chainId });
  // Checked before anything else: a pubkey the session key did not sign could be anyone's.
  const bound = useQuery({
    queryKey: ["key-agreement-signature", sessionKey, keyAgreement.pubkey, keyAgreement.pubkeysig],
    queryFn: () => verifyKeyAgreementKey(sessionKey, keyAgreement),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const choice = useGroupKeyChoice(network, account, bound.data === true);
  // The owner may narrow the link's request to a group beneath it, added here this visit.
  const [added, setAdded] = useState<GroupGrantNode[]>([]);
  const [node, setNode] = useState<GroupGrantNode>(keyAgreement.node);
  // Used when the session key has no live on-chain expiry (e.g. read-only key or scopes not yet live).
  const [days, setDays] = useState(() => String(defaultDays ?? DEFAULT_EXPIRY_DAYS));
  // Every Grant made this visit, so issuing another keeps the earlier ones on screen to copy.
  const [grants, setGrants] = useState<{ node: GroupGrantNode; grant: string }[]>([]);
  // Narrow only: a link that asks for no onward delegation keeps the switch off.
  const canShareOnward = keyAgreement.maxDepth > 0;
  const [onward, setOnward] = useState(true);
  const shareOnward = canShareOnward && onward;
  const issue = useMutation({
    mutationFn: ({
      wallet,
      chosen,
      expires,
      node,
      maxDepth,
    }: {
      wallet: WalletClient;
      chosen: ChosenGroupKey;
      expires: bigint;
      node: GroupGrantNode;
      maxDepth: number;
    }) =>
      issueGroupKeyGrant(
        {
          // Privy resolves a request while its dialog is still animating closed; the next one
          // must wait for it, or it lands under the old screen and crashes it. See waitForPrivyModalToClose.
          signTypedData: async (args) => {
            await waitForPrivyModalToClose();
            return wallet.signTypedData({ ...args, account });
          },
        },
        {
          owner: account,
          groupKeyId: chosen.groupKeyId,
          commitment: chosen.commitment,
          chainId,
          bearer: sessionKey,
          pubkey: keyAgreement.pubkey,
          node,
          maxDepth,
          expires,
        },
      ),
    onSuccess: (grant, { node }) => {
      setGrants((issued) => [...issued, { node, grant }]);
      onIssued();
    },
  });
  const expiryPreview = expires ?? resolveExpiry(days, Date.now());
  const phase = groupKeyPhase({
    signatureValid: bound.data,
    checkingKey,
    keyRefreshFailed,
    expires: expiryPreview,
    choice: choice.data,
    choiceFailed: choice.isError,
    walletReady: !!wallet,
    issuing: issue.isPending,
    issueError: issue.error,
    grant: issue.data,
  });
  const issuedExpires = phase.phase === "issued" ? (issue.variables?.expires ?? null) : null;
  const groupKey = choice.data && !("error" in choice.data) ? choice.data : null;
  const sign = () => {
    const effectiveExpires = expires ?? resolveExpiry(days, Date.now());
    if (wallet && groupKey && effectiveExpires !== null) {
      issue.mutate({
        wallet,
        chosen: groupKey,
        expires: effectiveExpires,
        node,
        maxDepth: shareOnward ? keyAgreement.maxDepth : 0,
      });
    }
  };
  const issueAnother = () => {
    issue.reset();
    setAdded([]);
    setNode(keyAgreement.node);
  };
  const shownGroup = groupOf(node);

  return (
    <SetupStep
      number={number}
      title='Share encryption access with this key'
      description={
        shownGroup === null ? (
          <p>
            This shares a group key: a secret that can decrypt every upload encrypted under the group ID below —
            existing and future uploads, across every data set that uses this group key. Access is granted per group,
            not per file or per data set.
          </p>
        ) : (
          <p>
            This shares the key to one group: a secret that can decrypt every upload written under{" "}
            <code className='font-mono'>{shownGroup}</code> and the groups beneath it — existing and future uploads,
            across every data set that uses the group key below. Access is granted per group, not per file or per data
            set.
          </p>
        )
      }
      status={{ tone: GROUP_KEY_STATUS[phase.phase].tone, label: GROUP_KEY_STATUS[phase.phase].label }}
    >
      <dl className='divide-y rounded-lg border px-4 text-sm'>
        <Detail term='Recipient session key'>
          <span className='inline-flex max-w-full items-start gap-1.5'>
            <span className='font-mono text-base font-medium break-all'>{sessionKey}</span>
            <CopyButton value={sessionKey} tooltipText='Copy session key address' successMessage='Address copied' />
          </span>
          <span className='mt-0.5 block text-xs text-muted-foreground'>
            Only this session key can open the encryption Grant
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type='button'
                  aria-label='What is a Grant?'
                  className='ml-1 inline-flex align-text-top text-muted-foreground hover:text-foreground'
                >
                  <CircleHelp className='size-3.5' />
                </button>
              </TooltipTrigger>
              <TooltipContent className='max-w-xs'>
                A Grant is a signed permission that lets exactly this session key use your group key, without handing
                the key itself to anyone else. Your wallet key never leaves your wallet.
              </TooltipContent>
            </Tooltip>
            . Check the address against your terminal.
          </span>
        </Detail>
        <Detail
          term={
            <span className='inline-flex items-center gap-1'>
              Group key ID
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type='button'
                    aria-label='What is a group key?'
                    className='inline-flex align-text-top text-muted-foreground hover:text-foreground'
                  >
                    <CircleHelp className='size-3.5' />
                  </button>
                </TooltipTrigger>
                <TooltipContent className='max-w-xs'>
                  A group key is the root encryption key for your uploads — one symmetric secret, not a keypair. Your
                  wallet derives it from a signature, so it is never stored anywhere: signing again re-creates the exact
                  same key. Every upload gets its own key derived beneath it.
                </TooltipContent>
              </Tooltip>
            </span>
          }
        >
          <GroupKeyDetail groupKey={groupKey} whole={shownGroup === null} />
        </Detail>
        <Detail term='Access'>
          <AccessText node={node} />
          {GROUP_KEY_STATUS[phase.phase].sign !== "hidden" && !issue.isPending && (
            <>
              <GroupTree
                root={keyAgreement.node}
                added={added}
                selected={node}
                onSelect={setNode}
                onAdd={(group) => {
                  setAdded((groups) => (groups.includes(group) ? groups : [...groups, group]));
                  setNode(group);
                }}
              />
              <div className='mt-3 flex items-start gap-2'>
                <Switch
                  id='group-key-onward'
                  // Sized to the xs label beside it; the thumb is the Switch's only child span.
                  className='mt-px h-3.5 w-6 [&>span]:size-3'
                  checked={shareOnward}
                  disabled={!canShareOnward}
                  onCheckedChange={setOnward}
                />
                <div className='text-xs text-muted-foreground'>
                  <label htmlFor='group-key-onward'>Let this key share onward</label>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type='button'
                        aria-label='What is sharing onward?'
                        className='ml-1 inline-flex align-text-top text-muted-foreground hover:text-foreground'
                      >
                        <CircleHelp className='size-3.5' />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent className='max-w-xs'>
                      Lets this key pass on access to what it holds, or part of it, to other keys, such as sub-agents or
                      share links for private uploads. Off keeps access to this key only.
                    </TooltipContent>
                  </Tooltip>
                  {!canShareOnward && <p>The link asked for no onward sharing.</p>}
                </div>
              </div>
            </>
          )}
        </Detail>
        <Detail term='Expiration'>
          <ExpiryDetail
            expires={issuedExpires ?? expires}
            issued={issuedExpires !== null}
            expiryPreview={expiryPreview}
            days={days}
            onDaysChange={setDays}
            readOnly={GROUP_KEY_STATUS[phase.phase].sign === "hidden"}
            disabled={issue.isPending}
          />
        </Detail>
      </dl>

      <GroupKeyNotice phase={phase} onRetryRead={() => void choice.refetch()} onRetryKeyRefresh={onRetryKeyRefresh} />
      {grants.map(({ node, grant }, i) => (
        <GrantOutput key={grant} id={`group-key-grant-${i}`} node={node} grant={grant} />
      ))}
      {phase.phase === "issued" ? (
        <div className='mt-4'>
          <Button variant='ghost' size='compact' onClick={issueAnother}>
            Issue another Grant
          </Button>
        </div>
      ) : (
        <SignArea phase={phase.phase} warning={groupKeyWarning(node)} whole={shownGroup === null} onSign={sign} />
      )}
    </SetupStep>
  );
};
