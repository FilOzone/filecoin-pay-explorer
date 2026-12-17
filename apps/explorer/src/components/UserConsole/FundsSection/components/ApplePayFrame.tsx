"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { COINBASE_PAY_ORIGIN } from "../data/apple-pay-order";

const REGION = "Apple Pay purchases aren't available in your region. Choose another way to add funds.";
const LIMIT = "You've reached Coinbase's limit for guest purchases. Choose another way to add funds.";

const ERROR_MESSAGES = new Map([
  ["ASSET_NOT_TRADABLE", REGION],
  ["ERROR_CODE_NETWORK_NOT_TRADEABLE", REGION],
  ["ERROR_CODE_GUEST_REGION_FORBIDDEN", REGION],
  ["ERROR_CODE_GUEST_REGION_MISMATCH", REGION],
  ["ERROR_CODE_GUEST_TRANSACTION_LIMIT", LIMIT],
  ["ERROR_CODE_GUEST_TRANSACTION_COUNT", LIMIT],
  ["ERROR_CODE_GUEST_DAILY_TRANSACTION_COUNT", LIMIT],
  ["ERROR_CODE_LIMITS_UPGRADE_BLOCKED", LIMIT],
  ["ERROR_CODE_INIT", "This checkout has expired. Choose Start over to open a new one."],
]);

const ERROR_EVENTS = new Set([
  "onramp_api.load_error",
  "onramp_api.validate_merchant_error",
  "onramp_api.commit_error",
  "onramp_api.session_error",
]);

/** Android sends its events as JSON text; browsers send objects. */
function readEvent(data: unknown): { eventName?: unknown; data?: { errorCode?: unknown } } | null {
  try {
    const event = typeof data === "string" ? JSON.parse(data) : data;
    return typeof event === "object" ? event : null;
  } catch {
    return null;
  }
}

/** Coinbase's Apple Pay button for one order. Its events are hints; the order status decides what was paid. */
export function ApplePayFrame({ onApproved, paymentUrl }: { onApproved: () => void; paymentUrl: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [error, setError] = useState<string | null>(null);

  const receive = useEffectEvent((message: MessageEvent<unknown>) => {
    if (message.origin !== COINBASE_PAY_ORIGIN || message.source !== frame.current?.contentWindow) return;
    const event = readEvent(message.data);
    if (typeof event?.eventName !== "string") return;
    if (event.eventName === "onramp_api.commit_success") return onApproved();
    if (!ERROR_EVENTS.has(event.eventName)) return;
    const code = event.data?.errorCode;
    // Coinbase shows a QR code for an iPhone instead, so there is nothing to report.
    if (code === "ERROR_CODE_GUEST_APPLE_PAY_NOT_SUPPORTED") return;
    setError(
      (typeof code === "string" && ERROR_MESSAGES.get(code)) ||
        "Coinbase couldn't take this payment. Try again, or choose another way to add funds.",
    );
  });

  useEffect(() => {
    const listener = (message: MessageEvent<unknown>) => receive(message);
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);

  return (
    <>
      <iframe
        allow='payment'
        className='h-[min(28rem,60dvh)] w-full rounded-lg border bg-white'
        ref={frame}
        referrerPolicy='no-referrer'
        sandbox='allow-scripts allow-same-origin'
        src={paymentUrl}
        title='Apple Pay by Coinbase'
      />
      {error ? (
        <p className='text-sm text-destructive' role='alert'>
          {error}
        </p>
      ) : null}
    </>
  );
}
