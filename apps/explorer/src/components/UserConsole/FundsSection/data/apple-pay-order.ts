export const COINBASE_PAY_ORIGIN = "https://pay.coinbase.com";

/** Off unless the deployment opts in; "sandbox" orders never charge a card. */
export function getApplePayMode(): "live" | "sandbox" | null {
  const mode = process.env.NEXT_PUBLIC_COINBASE_APPLE_PAY?.trim();
  return mode === "live" || mode === "sandbox" ? mode : null;
}

export const APPLE_PAY_MIN_USD = 5;
export const APPLE_PAY_MAX_USD = 50;

/** The amount as Coinbase takes it ("5.00"), or null when it is malformed or out of range. */
export function parseApplePayAmount(input: string): string | null {
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(input)) return null;
  const amount = Number(input);
  return amount >= APPLE_PAY_MIN_USD && amount <= APPLE_PAY_MAX_USD ? amount.toFixed(2) : null;
}

export type ApplePayOrder = {
  orderId: string;
  /** Coinbase's Apple Pay button for this one order, shown in an iframe. */
  paymentUrl: string;
  paymentTotal: string;
  feeTotal: string;
  purchaseAmount: string;
};

export type ApplePayOrderStatus = {
  status: "completed" | "failed" | "processing" | "unpaid";
  purchaseAmount: string;
};

/** `approved` is set once the buyer confirms in Apple Pay, before Coinbase's order status catches up. */
export type SavedApplePayOrder = ApplePayOrder & { approved: boolean };

const ORDER_FIELDS = ["orderId", "paymentUrl", "paymentTotal", "feeTotal", "purchaseAmount"] as const;
const storageKey = (wallet: string) => `filecoin-pay:apple-pay-order:v1:${wallet.toLowerCase()}`;

export function loadApplePayOrder(wallet: string): SavedApplePayOrder | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey(wallet)) ?? "null");
    const isValid = ORDER_FIELDS.every((field) => typeof saved?.[field] === "string");
    return isValid ? { ...saved, approved: saved.approved === true } : null;
  } catch {
    return null;
  }
}

export function saveApplePayOrder(wallet: string, order: SavedApplePayOrder) {
  window.localStorage.setItem(storageKey(wallet), JSON.stringify(order));
}

export function clearApplePayOrder(wallet: string) {
  window.localStorage.removeItem(storageKey(wallet));
}
