import { createHash } from "node:crypto";
import { formatUnits, parseUnits } from "viem";
import {
  type ApplePayOrder,
  COINBASE_PAY_ORIGIN,
  parseApplePayAmount,
} from "@/components/UserConsole/FundsSection/data/apple-pay-order";
import { callOrders, errorResponse, isObject, jsonResponse, readConfig, readOrder } from "./coinbase";
import { verifyPrivyIdentity } from "./privy";

const MAX_REQUEST_BYTES = 1024;

const formatUsd = (amount: bigint) => Number(formatUnits(amount, 6)).toFixed(2);

function readPaymentUrl(link: unknown, isSandbox: boolean): string | null {
  if (!isObject(link) || typeof link.url !== "string") return null;
  const url = URL.parse(link.url);
  if (url?.origin !== COINBASE_PAY_ORIGIN) return null;
  if (isSandbox) url.searchParams.set("useApplePaySandbox", "true");
  return url.href;
}

/**
 * Creates a Coinbase guest order that buys Base USDC for the signed-in user's own embedded wallet. Creating one
 * charges nothing: the buyer pays by approving it in Apple Pay, inside the returned iframe URL.
 */
export async function POST(request: Request) {
  const config = readConfig();
  if (config instanceof Response) return config;

  const identity = await verifyPrivyIdentity(request, config.privy);
  if (!identity) return errorResponse("Sign in again to use Apple Pay", 401);

  const text = await request.text();
  if (text.length > MAX_REQUEST_BYTES) return errorResponse("Request is too large", 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return errorResponse("Request is not valid JSON", 400);
  }
  if (!isObject(body) || typeof body.address !== "string" || typeof body.paymentAmount !== "string")
    return errorResponse("Send a wallet address and a payment amount", 400);
  const address = body.address.toLowerCase();
  if (!identity.embeddedWallets.includes(address))
    return errorResponse("Apple Pay can only fund your own embedded wallet", 403);
  const paymentAmount = parseApplePayAmount(body.paymentAmount);
  if (!paymentAmount) return errorResponse("The payment amount is out of range", 400);

  const isSandbox = config.mode === "sandbox";
  const userRef = createHash("sha256").update(identity.userId).digest("hex").slice(0, 32);
  const reply = await callOrders(config.coinbase, {
    method: "POST",
    // Without an email and phone number, Coinbase collects and verifies them itself (Embedded Orders).
    body: {
      destinationAddress: address,
      destinationNetwork: "base",
      domain: new URL(request.url).hostname,
      partnerUserRef: isSandbox ? `sandbox-${userRef}` : userRef,
      paymentAmount,
      paymentCurrency: "USD",
      paymentMethod: "GUEST_CHECKOUT_APPLE_PAY",
      purchaseCurrency: "USDC",
    },
  });
  if (reply instanceof Response) return reply;

  const order = readOrder(reply);
  const paymentUrl = readPaymentUrl(reply.paymentLink, isSandbox);
  if (!order || !paymentUrl || order.destinationAddress !== address || order.total !== parseUnits(paymentAmount, 6)) {
    console.error("Coinbase returned an order that does not match the request");
    return errorResponse("Coinbase returned an unexpected order", 502);
  }
  const created: ApplePayOrder = {
    feeTotal: formatUsd(order.fees),
    orderId: order.orderId,
    paymentTotal: formatUsd(order.total),
    paymentUrl,
    purchaseAmount: order.purchaseAmount,
  };
  return jsonResponse(created, 201);
}
