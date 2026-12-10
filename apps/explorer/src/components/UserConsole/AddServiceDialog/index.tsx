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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@filecoin-pay/ui/components/select";
import { AlertCircle, CheckCircle2, Loader2, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { type Hex, maxUint256, parseUnits } from "viem";
import CopyButton from "@/components/shared/CopyButton";
import { Notice } from "@/components/shared/Notice";
import OnchainNameMarker from "@/components/shared/OnchainNameMarker";
import TokenIcon from "@/components/shared/TokenIcon";
import { useFundingLaunch } from "@/components/UserConsole/providers/FundingLaunchContext";
import { getChain } from "@/constants/chains";
import type { ApprovableService } from "@/hooks/useApprovableServices";
import type { Network } from "@/types";
import { formatAddress } from "@/utils/formatter";
import {
  DEFAULT_LIMITS,
  DepositField,
  GasNotice,
  type LimitsForm,
  PreconditionNotice,
  SpendingLimitsField,
} from "./components";
import {
  CUSTOM_OPTION,
  useAddServiceSubmit,
  useExistingApproval,
  useFilecoinGasBalance,
  useServiceSelection,
  useTokenSelection,
} from "./hooks";

/** Values the setup step fills in before the dialog opens. The service is locked to `operator`; the other fields stay editable. */
export interface AddServicePrefill {
  operator: Hex;
  token: Hex;
  /** Decimal amount as typed into the deposit field. */
  amount: string;
}

interface AddServiceDialogProps {
  /** The Filecoin network the approval and deposit go to. */
  network: Network;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prefill?: AddServicePrefill | null;
  /** Approve only: the deposit field is hidden and nothing is deposited, for a caller that funds the account separately. */
  withoutDeposit?: boolean;
}

const ServiceDetailsCard: React.FC<{ service: ApprovableService; explorerUrl?: string }> = ({
  service,
  explorerUrl,
}) => (
  <div className='rounded-lg bg-primary/10 p-3 space-y-1.5 text-xs'>
    <div className='flex items-center justify-between'>
      <span className='flex items-center gap-1 font-medium text-sm'>
        {service.name}
        {service.nameSource === "onchain" && <OnchainNameMarker />}
      </span>
      <span className='flex items-center gap-1 text-muted-foreground'>
        <Users className='h-3 w-3' />
        {service.payerCount} users
      </span>
    </div>
    {service.description && <p className='text-muted-foreground'>{service.description}</p>}
    <div className='flex items-center gap-1 text-muted-foreground'>
      <span>Contract:</span>
      {explorerUrl ? (
        <a
          href={`${explorerUrl}/address/${service.address}`}
          target='_blank'
          rel='noreferrer'
          className='font-mono text-primary hover:underline'
        >
          {formatAddress(service.address)}
        </a>
      ) : (
        <span className='font-mono'>{formatAddress(service.address)}</span>
      )}
      <CopyButton value={service.address} tooltipText='Copy contract address' />
    </div>
    {/* Homepage is untrusted contract text: plain text with a copy affordance, never a hyperlink. */}
    {service.homepage && (
      <div className='flex items-center gap-1 text-muted-foreground'>
        <span>Homepage:</span>
        <span className='select-all'>
          {service.homepage.length > 36 ? `${service.homepage.slice(0, 36)}…` : service.homepage}
        </span>
        <CopyButton value={service.homepage} tooltipText='Copy homepage URL' />
      </div>
    )}
  </div>
);

const SubmitLabel = ({ isBusy, isDepositing }: { isBusy: boolean; isDepositing: boolean }) => {
  if (isBusy) {
    return (
      <span className='flex items-center gap-2'>
        <Loader2 className='h-4 w-4 animate-spin mr-2' />
        Processing…
      </span>
    );
  }
  return isDepositing ? "Deposit and Add Service" : "Add Service";
};

const AddServiceDialog: React.FC<AddServiceDialogProps> = ({
  network,
  open,
  onOpenChange,
  prefill,
  withoutDeposit = false,
}) => {
  const router = useRouter();
  const serviceSelection = useServiceSelection(network);
  // Only the setup step passes a prefill, and it must approve that service, not another.
  const serviceLocked = !!prefill;
  const tokenSelection = useTokenSelection(network, open);
  const [isCheckingPreconditions, setIsCheckingPreconditions] = useState(false);
  const isPreconditionCheckInFlight = useRef(false);
  const { submit, isSubmitting, isExecuting } = useAddServiceSubmit(network, () => onOpenChange(false));
  const isBusy = isCheckingPreconditions || isSubmitting || isExecuting;
  const gasBalance = useFilecoinGasBalance(network, open);
  const funding = useFundingLaunch();
  const formOwner = useRef(gasBalance.owner);
  const wasSquidOpen = useRef(funding.isSquidOpen);

  const [depositAmount, setDepositAmount] = useState("");

  const [limits, setLimits] = useState(DEFAULT_LIMITS);
  const { isUnlimited, lockupAllowance, rateAllowance } = limits;
  const updateLimits = (change: Partial<LimitsForm>) => setLimits((previous) => ({ ...previous, ...change }));

  const chain = getChain(network);
  const explorerUrl = chain.blockExplorers?.default.url;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the reset closures are recreated each render; visibility and owner are the real dependencies
  useEffect(() => {
    const ownerChanged = formOwner.current !== gasBalance.owner;
    formOwner.current = gasBalance.owner;
    if (!open || ownerChanged) {
      serviceSelection.reset();
      tokenSelection.reset();
      setDepositAmount("");
      setLimits(DEFAULT_LIMITS);
    }
  }, [open, gasBalance.owner]);

  useEffect(() => {
    if (wasSquidOpen.current && !funding.isSquidOpen) void gasBalance.refresh();
    wasSquidOpen.current = funding.isSquidOpen;
  }, [funding.isSquidOpen, gasBalance.refresh]);

  const { services, isLoadingServices, serviceChoice, selectedService, operatorAddress } = serviceSelection;
  const { token, supportsPermit, balance } = tokenSelection;
  const existingApproval = useExistingApproval(network, operatorAddress, token?.address, open);
  const alreadyAdded = existingApproval.status === "approved";

  // A funding link fills the form once per opening, after the service list has
  // loaded so a known service is picked by name rather than as a custom address.
  const prefillApplied = useRef(false);
  useEffect(() => {
    if (!open) {
      prefillApplied.current = false;
      return;
    }
    if (!prefill || prefillApplied.current || isLoadingServices) return;
    prefillApplied.current = true;
    const known = services.find((s) => s.address.toLowerCase() === prefill.operator.toLowerCase());
    if (known) {
      serviceSelection.setServiceChoice(known.address);
    } else {
      serviceSelection.setServiceChoice(CUSTOM_OPTION);
      serviceSelection.setCustomServiceInput(prefill.operator);
    }
    const knownToken = tokenSelection.knownTokens.find((t) => t.address.toLowerCase() === prefill.token.toLowerCase());
    if (knownToken) {
      tokenSelection.setTokenChoice(knownToken.address);
    } else {
      tokenSelection.setTokenChoice(CUSTOM_OPTION);
      tokenSelection.setCustomTokenInput(prefill.token);
    }
    setDepositAmount(withoutDeposit ? "" : prefill.amount);
  }, [open, prefill, isLoadingServices, services, serviceSelection, tokenSelection, withoutDeposit]);

  // Amounts are denominated in the token that was on screen when they were
  // typed, so any change of token clears the field rather than reinterpreting it.
  const clearAmounts = () => {
    setDepositAmount("");
    updateLimits({ lockupAllowance: "", rateAllowance: "" });
  };

  // The amount the form acts on. `withoutDeposit` can turn on while the form is
  // open (the funds arrived another way), hiding a field that may still hold a value.
  const effectiveDepositAmount = withoutDeposit ? "" : depositAmount;
  const parsedDeposit = (() => {
    if (!effectiveDepositAmount.trim() || !token) return null;
    try {
      return parseUnits(effectiveDepositAmount.trim(), token.decimals);
    } catch {
      return null;
    }
  })();
  const isDepositing = parsedDeposit !== null && parsedDeposit > 0n;

  // Parsed like the deposit amount: <input type=number> accepts values viem
  // rejects (e.g. 1e5), and an uncaught parseUnits throw in submit would abort
  // with no UI feedback.
  const parseLimit = (input: string): bigint | null => {
    if (!input.trim()) return 0n;
    if (!token) return null;
    try {
      return parseUnits(input.trim(), token.decimals);
    } catch {
      return null;
    }
  };
  const lockupInWei = isUnlimited ? maxUint256 : parseLimit(lockupAllowance);
  const rateInWei = isUnlimited ? maxUint256 : parseLimit(rateAllowance);
  // A 0-rate/0-lockup grant is an on-chain no-op that still costs gas —
  // switching off the unlimited default requires a real limit.
  const areLimitsValid =
    lockupInWei !== null &&
    rateInWei !== null &&
    lockupInWei >= 0n &&
    rateInWei >= 0n &&
    (isUnlimited || lockupInWei > 0n || rateInWei > 0n);

  const isOperatorValid = !!operatorAddress;
  const isDepositValid = !effectiveDepositAmount.trim() || (isDepositing && supportsPermit);
  // Nothing simulates the call client-side, so an over-balance deposit would
  // collect a permit signature and then revert on the ERC-20 transfer.
  const hasSufficientBalance =
    !isDepositing || (balance !== undefined && parsedDeposit !== null && parsedDeposit <= balance);
  const canSubmit =
    isOperatorValid &&
    !!token &&
    isDepositValid &&
    hasSufficientBalance &&
    areLimitsValid &&
    existingApproval.status === "not-approved" &&
    gasBalance.status === "funded" &&
    gasBalance.isCorrectChain &&
    formOwner.current === gasBalance.owner &&
    !isBusy;

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && isBusy) return;
    onOpenChange(nextOpen);
  };

  const handleSubmit = async () => {
    if (isPreconditionCheckInFlight.current || !operatorAddress || !token || lockupInWei === null || rateInWei === null)
      return;
    isPreconditionCheckInFlight.current = true;
    setIsCheckingPreconditions(true);
    try {
      const [approvalStatus, gasStatus] = await Promise.all([existingApproval.refresh(), gasBalance.refresh()]);
      // The cached approval can be stale, and a second grant would replace the owner's limits.
      if (approvalStatus !== "not-approved" || gasStatus !== "funded") return;
      // A wallet or network change after this point is refused by the pinned write itself.
      await submit({
        operatorAddress,
        token,
        parsedDeposit,
        depositAmountLabel: effectiveDepositAmount,
        lockupInWei,
        rateInWei,
      });
    } finally {
      isPreconditionCheckInFlight.current = false;
      setIsCheckingPreconditions(false);
    }
  };

  // A plain button: the shared Button drops onClick when given an href, and this may be the page already open.
  const goToService = () => {
    router.push(`/console/services/${operatorAddress}`);
    onOpenChange(false);
  };

  return (
    <Dialog open={open && !funding.isSquidOpen} onOpenChange={handleDialogOpenChange}>
      <DialogContent className='sm:max-w-[600px] max-h-[90vh] overflow-y-auto' showCloseButton={!isBusy}>
        <DialogHeader>
          <DialogTitle>Add a Service</DialogTitle>
          <DialogDescription>
            Choose a service to pay through your Filecoin Pay account. You can set spending limits and remove it at any
            time.
          </DialogDescription>
        </DialogHeader>

        <div className='grid gap-6 py-4'>
          {/* Service */}
          <div className='grid gap-3'>
            <Label htmlFor='service'>Select Service</Label>
            <Select
              value={serviceChoice}
              onValueChange={serviceSelection.setServiceChoice}
              disabled={isBusy || serviceLocked}
            >
              <SelectTrigger id='service' className='w-full'>
                <SelectValue placeholder={isLoadingServices ? "Loading services…" : "Choose a service…"} />
              </SelectTrigger>
              <SelectContent>
                {services.map((service) => (
                  <SelectItem key={service.address} value={service.address}>
                    <span className='flex items-center gap-2'>
                      <span>{service.name}</span>
                      {service.nameSource === "onchain" && <OnchainNameMarker />}
                      <span className='font-mono text-xs text-muted-foreground'>
                        ({formatAddress(service.address)})
                      </span>
                    </span>
                  </SelectItem>
                ))}
                {services.length > 0 && <SelectSeparator />}
                <SelectItem value={CUSTOM_OPTION}>Custom service address…</SelectItem>
              </SelectContent>
            </Select>

            {selectedService && <ServiceDetailsCard service={selectedService} explorerUrl={explorerUrl} />}

            {serviceChoice === CUSTOM_OPTION && (
              <div className='grid gap-2'>
                <Input
                  id='customService'
                  placeholder='Service contract address 0x…'
                  value={serviceSelection.customServiceInput}
                  onChange={serviceSelection.setCustomServiceInput}
                  disabled={isBusy || serviceLocked}
                />
                {serviceSelection.customServiceInput &&
                  (isOperatorValid ? (
                    <div className='flex items-center gap-2 text-sm text-green-600 dark:text-green-400'>
                      <CheckCircle2 className='h-4 w-4' />
                      <span>Valid service address</span>
                    </div>
                  ) : (
                    <div className='flex items-center gap-2 text-sm text-destructive'>
                      <AlertCircle className='h-4 w-4' />
                      <span>Invalid address format</span>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {/* Payment token */}
          <div className='grid gap-3'>
            <Label htmlFor='paymentToken'>Payment in</Label>
            <Select
              value={tokenSelection.tokenChoice}
              onValueChange={(value) => {
                tokenSelection.setTokenChoice(value);
                clearAmounts();
              }}
              disabled={isBusy}
            >
              <SelectTrigger id='paymentToken' className='w-full'>
                <SelectValue placeholder='Choose a token…' />
              </SelectTrigger>
              <SelectContent>
                {tokenSelection.knownTokens.map((knownToken) => (
                  <SelectItem key={knownToken.address} value={knownToken.address}>
                    <span className='flex items-center gap-2'>
                      <TokenIcon token={knownToken} className='size-5' />
                      <span>{knownToken.symbol}</span>
                      <span className='font-mono text-xs text-muted-foreground'>
                        ({formatAddress(knownToken.address)})
                      </span>
                    </span>
                  </SelectItem>
                ))}
                {tokenSelection.knownTokens.length > 0 && <SelectSeparator />}
                <SelectItem value={CUSTOM_OPTION}>Custom token address…</SelectItem>
              </SelectContent>
            </Select>

            {tokenSelection.tokenChoice === CUSTOM_OPTION && (
              <Input
                id='customToken'
                placeholder='Token contract address 0x…'
                value={tokenSelection.customTokenInput}
                onChange={(value) => {
                  tokenSelection.setCustomTokenInput(value);
                  clearAmounts();
                }}
                disabled={isBusy}
              />
            )}
            {tokenSelection.customTokenState === "invalid" && (
              <div className='flex items-center gap-2 text-sm text-destructive'>
                <AlertCircle className='h-4 w-4' />
                <span>Invalid token address</span>
              </div>
            )}
            {tokenSelection.customTokenState === "loading" && (
              <div className='flex items-center gap-2 text-sm text-muted-foreground'>
                <Loader2 className='h-4 w-4 animate-spin' />
                <span>Loading token details…</span>
              </div>
            )}
            {tokenSelection.customTokenState === "error" && (
              <div className='flex items-center gap-2 text-sm text-destructive'>
                <AlertCircle className='h-4 w-4' />
                <span>Couldn't read this token. Check it is an ERC-20 contract on the connected network.</span>
              </div>
            )}
            {tokenSelection.customTokenState === "loaded" && token && (
              <div className='flex items-center gap-2 text-sm text-green-600 dark:text-green-400'>
                <CheckCircle2 className='h-4 w-4' />
                <span>
                  {token.symbol} · {token.decimals} decimals
                </span>
              </div>
            )}

            {token && (
              <div className='flex items-center gap-1 text-xs text-muted-foreground'>
                <span>Token contract:</span>
                {explorerUrl ? (
                  <a
                    href={`${explorerUrl}/address/${token.address}`}
                    target='_blank'
                    rel='noreferrer'
                    className='font-mono text-primary hover:underline'
                  >
                    {formatAddress(token.address)}
                  </a>
                ) : (
                  <span className='font-mono'>{formatAddress(token.address)}</span>
                )}
                <CopyButton value={token.address} tooltipText='Copy token contract address' />
              </div>
            )}
          </div>

          {existingApproval.status === "loading" && (
            <p className='inline-flex items-center gap-2 text-sm text-muted-foreground' role='status'>
              <Loader2 className='h-4 w-4 animate-spin' /> Checking your existing services…
            </p>
          )}
          {existingApproval.status === "unreadable" && (
            <PreconditionNotice
              action={
                <Button variant='tertiary' size='compact' type='button' onClick={() => void existingApproval.refresh()}>
                  Retry
                </Button>
              }
            >
              Could not check whether you already have this service. Retry before adding it.
            </PreconditionNotice>
          )}

          {alreadyAdded ? (
            <Notice tone='info' role='status' title='You already have this service'>
              <p>It can already charge your Filecoin Pay account in {token?.symbol}, so there is nothing to approve.</p>
              {!serviceLocked && <p>Change its spending limits on the service page.</p>}
            </Notice>
          ) : (
            <>
              {!withoutDeposit && (
                <DepositField
                  tokenSelection={tokenSelection}
                  amount={depositAmount}
                  onAmountChange={setDepositAmount}
                  isDepositing={isDepositing}
                  hasSufficientBalance={hasSufficientBalance}
                  disabled={isBusy}
                />
              )}
              <SpendingLimitsField token={token} limits={limits} onChange={updateLimits} disabled={isBusy} />
              <GasNotice gasBalance={gasBalance} chain={chain} onAddFil={funding.openSquid} />
              <p className='text-xs text-muted-foreground'>
                The service may reserve up to 30 days of upcoming charges from your deposit. You can remove it at any
                time.
              </p>
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant='ghost' onClick={() => handleDialogOpenChange(false)} disabled={isBusy} size='compact'>
            Cancel
          </Button>
          {/* A setup link stays on its page: it still has steps to finish. */}
          {alreadyAdded && !serviceLocked && (
            <Button variant='primary' onClick={goToService} disabled={isBusy} size='compact'>
              Go to service
            </Button>
          )}
          {!alreadyAdded && (
            <Button variant='primary' onClick={() => void handleSubmit()} disabled={!canSubmit} size='compact'>
              <SubmitLabel isBusy={isBusy} isDepositing={isDepositing} />
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AddServiceDialog;
