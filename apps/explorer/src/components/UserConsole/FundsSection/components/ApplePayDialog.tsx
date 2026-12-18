"use client";

import { Button } from "@filecoin-foundation/ui-filecoin/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@filecoin-pay/ui/components/dialog";
import { Input } from "@filecoin-pay/ui/components/input";
import { Label } from "@filecoin-pay/ui/components/label";
import { getIdentityToken } from "@privy-io/react-auth";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { parseUnits } from "viem";
import {
  APPLE_PAY_MAX_USD,
  APPLE_PAY_MIN_USD,
  type ApplePayOrder,
  type ApplePayOrderStatus,
  clearApplePayOrder,
  getApplePayMode,
  loadApplePayOrder,
  parseApplePayAmount,
  type SavedApplePayOrder,
  saveApplePayOrder,
} from "../data/apple-pay-order";
import { ApplePayFrame } from "./ApplePayFrame";

const USDC_DECIMALS = 6;
const STATUS_INTERVAL_MS = 3_000;

const LEGAL_LINKS = [
  { href: "https://www.coinbase.com/legal/guest-checkout/us", label: "Guest Checkout Terms" },
  { href: "https://www.coinbase.com/legal/user_agreement", label: "User Agreement" },
  { href: "https://www.coinbase.com/legal/privacy", label: "Privacy Policy" },
];

async function callOrdersApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getIdentityToken();
  const response = await fetch(`/api/coinbase/orders${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error ?? "Apple Pay is unavailable. Try again.");
  return body;
}

async function createOrder(address: string, paymentAmount: string): Promise<SavedApplePayOrder> {
  // Another tab may have opened a checkout already; pay that one rather than a second.
  const existing = loadApplePayOrder(address);
  if (existing) return existing;
  const created = await callOrdersApi<ApplePayOrder>("", {
    body: JSON.stringify({ address, paymentAmount }),
    method: "POST",
  });
  const order = { ...created, approved: false };
  // Saved before the Apple Pay button shows, so a payment can always be found again after a reload.
  saveApplePayOrder(address, order);
  return order;
}

function AmountForm({ address, onCreated }: { address: string; onCreated: (order: SavedApplePayOrder) => void }) {
  const [input, setInput] = useState("20");
  const amount = parseApplePayAmount(input);
  const create = useMutation({
    mutationFn: (paymentAmount: string) => createOrder(address, paymentAmount),
    onSuccess: onCreated,
  });
  return (
    <form
      className='grid gap-3'
      onSubmit={(event) => {
        event.preventDefault();
        if (amount && !create.isPending) create.mutate(amount);
      }}
    >
      <Label htmlFor='apple-pay-amount'>Amount in USD, including Coinbase's fee</Label>
      <Input
        aria-describedby='apple-pay-range'
        aria-invalid={!amount}
        disabled={create.isPending}
        id='apple-pay-amount'
        inputMode='decimal'
        onChange={(event) => setInput(event.target.value)}
        value={input}
      />
      <p className={`text-xs ${amount ? "text-muted-foreground" : "text-destructive"}`} id='apple-pay-range'>
        Enter ${APPLE_PAY_MIN_USD} to ${APPLE_PAY_MAX_USD}.
      </p>
      {create.error ? (
        <p className='text-sm text-destructive' role='alert'>
          {create.error.message}
        </p>
      ) : null}
      <Button disabled={!amount || create.isPending} type='submit' variant='primary'>
        {create.isPending ? "Opening checkout…" : "Continue"}
      </Button>
    </form>
  );
}

function OrderTerms({ order }: { order: ApplePayOrder }) {
  const rows = [
    ["You pay", `$${order.paymentTotal}`],
    ["Coinbase fee, included", `$${order.feeTotal}`],
    ["You receive on Base", `${order.purchaseAmount} USDC`],
  ];
  return (
    <dl className='grid gap-1 text-sm'>
      {rows.map(([label, value]) => (
        <div className='flex justify-between gap-4' key={label}>
          <dt className='text-muted-foreground'>{label}</dt>
          <dd className='font-medium tabular-nums'>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function OrderCheckout({
  onApproved,
  onCompleted,
  onStartOver,
  order,
}: {
  onApproved: () => void;
  onCompleted: (amount: bigint) => void;
  onStartOver: () => void;
  order: SavedApplePayOrder;
}) {
  const { data, error } = useQuery({
    gcTime: 0,
    queryFn: ({ signal }) => callOrdersApi<ApplePayOrderStatus>(`/${order.orderId}`, { signal }),
    queryKey: ["apple-pay-order", order.orderId],
    refetchInterval: ({ state }) =>
      state.data?.status === "completed" || state.data?.status === "failed" ? false : STATUS_INTERVAL_MS,
    retry: false,
  });
  const status = data?.status;
  const complete = useEffectEvent(() => {
    if (data?.status === "completed") onCompleted(parseUnits(data.purchaseAmount, USDC_DECIMALS));
  });
  useEffect(() => {
    if (status === "completed") complete();
  }, [status]);

  if (status === "failed") {
    return (
      <div className='grid gap-3'>
        <p className='text-sm text-destructive' role='alert'>
          Coinbase couldn't complete this purchase. If your card shows a charge, contact Coinbase with order{" "}
          <span className='break-all font-mono'>{order.orderId}</span>.
        </p>
        <Button onClick={onStartOver} type='button' variant='primary'>
          Start over
        </Button>
      </div>
    );
  }

  const isPaid = order.approved || status === "processing" || status === "completed";
  // A reopened checkout may already be paid, so the button waits for the first status.
  const isChecking = !isPaid && !status && !error;
  return (
    <div className='grid gap-3'>
      <OrderTerms order={order} />
      {isPaid || isChecking ? (
        <p className='flex items-center gap-2 text-sm' role='status'>
          <Loader2 aria-hidden className='size-4 shrink-0 motion-safe:animate-spin' />
          {isPaid ? "Payment approved. Waiting for Coinbase to send your USDC…" : "Checking your order…"}
        </p>
      ) : (
        <>
          <ApplePayFrame onApproved={onApproved} paymentUrl={order.paymentUrl} />
          <p className='text-xs text-muted-foreground'>
            By paying, you agree to Coinbase's{" "}
            {LEGAL_LINKS.map(({ href, label }, index) => (
              <span key={href}>
                {index > 0 ? ", " : null}
                <a className='underline underline-offset-2' href={href} rel='noopener noreferrer' target='_blank'>
                  {label}
                </a>
              </span>
            ))}
            .
          </p>
        </>
      )}
      {error ? (
        <p className='text-sm text-destructive' role='alert'>
          Couldn't check this order: {error.message}
        </p>
      ) : null}
      <button
        className='justify-self-start text-xs underline underline-offset-2'
        onClick={() => {
          if (
            !isPaid ||
            window.confirm(
              "Stop tracking this purchase? Start over only if you didn't approve the payment. USDC that still arrives stays in the wallet on Base.",
            )
          )
            onStartOver();
        }}
        type='button'
      >
        Start over
      </button>
    </div>
  );
}

/** Buys Base USDC with Apple Pay through Coinbase. Closing it keeps the order, which reopening picks up again. */
export function ApplePayDialog({
  address,
  onClose,
  onPurchased,
}: {
  address: string;
  onClose: () => void;
  onPurchased: (amount: bigint) => void;
}) {
  const [order, setOrder] = useState(() => loadApplePayOrder(address));
  return (
    <Dialog onOpenChange={(open) => !open && onClose()} open>
      <DialogContent className='max-h-[calc(100dvh-1.5rem)] overflow-y-auto sm:max-w-[520px]'>
        <DialogHeader>
          <DialogTitle>Buy USDC with Apple Pay</DialogTitle>
          <DialogDescription>
            {getApplePayMode() === "sandbox"
              ? "Test mode: your card isn't charged and no USDC is sent."
              : "Buy USDC on Base from Coinbase, then swap and deposit it into Filecoin Pay. US cards only."}
          </DialogDescription>
        </DialogHeader>
        {order ? (
          <OrderCheckout
            key={order.orderId}
            onApproved={() => {
              const approved = { ...order, approved: true };
              saveApplePayOrder(address, approved);
              setOrder(approved);
            }}
            onCompleted={(amount) => {
              clearApplePayOrder(address);
              onPurchased(amount);
            }}
            onStartOver={() => {
              clearApplePayOrder(address);
              setOrder(null);
            }}
            order={order}
          />
        ) : (
          <AmountForm address={address} onCreated={setOrder} />
        )}
      </DialogContent>
    </Dialog>
  );
}
