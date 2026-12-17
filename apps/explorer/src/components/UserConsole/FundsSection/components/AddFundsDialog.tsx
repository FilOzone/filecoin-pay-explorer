"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@filecoin-pay/ui/components/dialog";
import { ArrowRight, CreditCard, type LucideIcon, Repeat, Smartphone, Wallet } from "lucide-react";
import type { ReactNode } from "react";

export type AddFundsMethod = "apple-pay" | "card" | "deposit" | "squid";

type AddFundsDialogProps = {
  /** Set when this wallet can buy with Apple Pay; `isPending` while it has an unfinished purchase. */
  applePay?: { isPending: boolean };
  cardFirst?: boolean;
  cardLabel?: string;
  cardStatus?: string | null;
  /** Privy's sign-in or purchase window is open over the picker. */
  isBusy?: boolean;
  /** A balance check for a card purchase is running; only the card waits for it. */
  isCardChecking?: boolean;
  /** Present while a card purchase is still being tracked; discards it after a confirmation. */
  onCardStartOver?: () => void;
  onOpenChange: (open: boolean) => void;
  onSelect: (method: AddFundsMethod) => void;
  open: boolean;
  squidAvailable: boolean;
  squidDisabledReason?: string;
};

type MethodCardProps = {
  action?: ReactNode;
  description: ReactNode;
  disabled?: boolean;
  icon: LucideIcon;
  isAvailable?: boolean;
  label: string;
  onSelect: () => void;
  status?: string | null;
  unavailableBadge?: string;
};

const cardBase = "group relative flex items-start gap-4 rounded-lg border p-4 text-left transition-colors";
const enabledCard = `${cardBase} hover:border-primary hover:bg-muted/50`;
const disabledCard = `${cardBase} border-dashed bg-muted/30`;
const iconEnabled = "mt-0.5 rounded-md bg-primary/10 p-2 text-primary";
const iconDisabled = "mt-0.5 rounded-md bg-muted p-2 text-muted-foreground";

function MethodCard({
  action,
  description,
  disabled = false,
  icon: Icon,
  isAvailable = true,
  label,
  onSelect,
  status,
  unavailableBadge,
}: MethodCardProps) {
  return (
    <div className={isAvailable ? enabledCard : disabledCard}>
      {/* Stretched button keeps the whole card clickable without nesting
          interactive elements inside a <button>. */}
      <button
        aria-label={label}
        className={`absolute inset-0 rounded-lg ${isAvailable ? "cursor-pointer disabled:cursor-wait" : "cursor-not-allowed"}`}
        disabled={disabled || !isAvailable}
        onClick={onSelect}
        type='button'
      />
      <span className={isAvailable ? iconEnabled : iconDisabled}>
        <Icon className='h-5 w-5' />
      </span>
      <span className='flex-1'>
        <span className='flex items-center justify-between font-medium'>
          {label}
          {isAvailable ? (
            <ArrowRight className='h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5' />
          ) : (
            <span className='rounded-full border px-2 py-0.5 text-xs font-medium text-muted-foreground'>
              {unavailableBadge}
            </span>
          )}
        </span>
        <span className='mt-1 block text-sm text-muted-foreground'>{description}</span>
        {status ? (
          <span className='mt-1 block text-xs text-muted-foreground' role='status'>
            {status}
          </span>
        ) : null}
        {action}
      </span>
    </div>
  );
}

export function AddFundsDialog({
  applePay,
  cardFirst = false,
  cardLabel = "Buy USDC with card",
  cardStatus,
  isBusy = false,
  isCardChecking = false,
  onCardStartOver,
  onOpenChange,
  onSelect,
  open,
  squidAvailable,
  squidDisabledReason,
}: AddFundsDialogProps) {
  // While Privy's window is open, Escape, an outside click or the close button must not dismiss the
  // picker, which shows how the purchase ended and offers Start over.
  const handleOpenChange = (next: boolean) => {
    if (!next && isBusy) return;
    onOpenChange(next);
  };
  const cardMethod = (
    <MethodCard
      action={
        onCardStartOver ? (
          // `relative` lifts the control above the stretched button so it stays clickable.
          <button
            className='relative mt-1 text-xs underline underline-offset-2'
            disabled={isBusy}
            onClick={() => {
              if (
                window.confirm(
                  "Discard the pending card purchase? USDC that still arrives stays in the wallet on Base.",
                )
              )
                onCardStartOver();
            }}
            type='button'
          >
            Start over
          </button>
        ) : null
      }
      description='Buy USDC on Base, then swap and deposit it into Filecoin Pay. Requires identity verification.'
      disabled={isBusy || isCardChecking}
      icon={CreditCard}
      label={cardLabel}
      onSelect={() => onSelect("card")}
      status={cardStatus}
    />
  );
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className='sm:max-w-[520px]'>
        <DialogHeader>
          <DialogTitle>Add funds</DialogTitle>
          <DialogDescription>Choose how you want to fund your Filecoin Pay account.</DialogDescription>
        </DialogHeader>
        <div className='grid gap-3'>
          {cardFirst ? cardMethod : null}
          {applePay ? (
            <MethodCard
              description='Buy USDC on Base with a US card, then swap and deposit it into Filecoin Pay. No Coinbase account needed.'
              disabled={isBusy}
              icon={Smartphone}
              label={applePay.isPending ? "Continue Apple Pay purchase" : "Buy USDC with Apple Pay"}
              onSelect={() => onSelect("apple-pay")}
            />
          ) : null}
          <MethodCard
            description={
              squidAvailable ? (
                <>
                  Pay USDC from another chain and deposit the resulting USDFC directly into Filecoin Pay via{" "}
                  {/* `relative` lifts the link above the stretched button so it stays clickable. */}
                  <a
                    className='relative underline underline-offset-2'
                    href='https://app.squidrouter.com/'
                    rel='noopener noreferrer'
                    target='_blank'
                  >
                    Squid
                  </a>{" "}
                  to top up.
                </>
              ) : (
                (squidDisabledReason ?? "Available on Filecoin mainnet.")
              )
            }
            disabled={isBusy}
            icon={Repeat}
            isAvailable={squidAvailable}
            label='Swap to USDFC'
            onSelect={() => onSelect("squid")}
            unavailableBadge='Testnet'
          />
          {cardFirst ? null : cardMethod}
          <MethodCard
            description='Already hold USDFC or another token on Filecoin? Deposit it directly.'
            disabled={isBusy}
            icon={Wallet}
            label='Deposit token'
            onSelect={() => onSelect("deposit")}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
