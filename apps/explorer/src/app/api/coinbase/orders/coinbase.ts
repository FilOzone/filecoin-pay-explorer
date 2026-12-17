import { generateJwt } from "@coinbase/cdp-sdk/auth";
import { parseUnits } from "viem";
import { getApplePayMode } from "@/components/UserConsole/FundsSection/data/apple-pay-order";

const COINBASE_HOST = "api.cdp.coinbase.com";
const ORDERS_PATH = "/platform/v2/onramp/orders";
const UPSTREAM_TIMEOUT_MS = 10_000;

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function jsonResponse(body: object, status = 200) {
  return Response.json(body, { headers: { "cache-control": "no-store" }, status });
}

export const errorResponse = (error: string, status: number) => jsonResponse({ error }, status);

/** The route's settings, or the response to send when Apple Pay is off or incompletely configured. */
export function readConfig() {
  const mode = getApplePayMode();
  if (!mode) return errorResponse("Apple Pay is not available", 404);
  const apiKeyId = process.env.CDP_API_KEY_ID?.trim();
  const apiKeySecret = process.env.CDP_API_KEY_SECRET?.trim();
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID?.trim();
  const verificationKey = process.env.PRIVY_VERIFICATION_KEY?.trim();
  if (!apiKeyId || !apiKeySecret || !appId || !verificationKey) {
    console.error(
      "Apple Pay needs CDP_API_KEY_ID, CDP_API_KEY_SECRET, NEXT_PUBLIC_PRIVY_APP_ID and PRIVY_VERIFICATION_KEY",
    );
    return errorResponse("Apple Pay is not configured", 503);
  }
  return { mode, coinbase: { apiKeyId, apiKeySecret }, privy: { appId, verificationKey } };
}

/** Calls Coinbase's onramp orders API; a failure comes back as the response to send. */
export async function callOrders(
  credentials: { apiKeyId: string; apiKeySecret: string },
  { body, method, path = "" }: { body?: object; method: "GET" | "POST"; path?: string },
): Promise<Record<string, unknown> | Response> {
  const requestPath = `${ORDERS_PATH}${path}`;
  try {
    const jwt = await generateJwt({ ...credentials, requestHost: COINBASE_HOST, requestMethod: method, requestPath });
    const upstream = await fetch(`https://${COINBASE_HOST}${requestPath}`, {
      body: body && JSON.stringify(body),
      cache: "no-store",
      headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" },
      method,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    const reply: unknown = await upstream.json().catch(() => undefined);
    if (upstream.ok && isObject(reply)) return reply;
    console.error("Coinbase refused an order request", {
      correlationId: isObject(reply) ? reply.correlationId : undefined,
      errorType: isObject(reply) ? reply.errorType : undefined,
      method,
      status: upstream.status,
    });
    // Coinbase's 401 and 403 are about our API key, not the buyer's sign-in.
    const isBuyerError = [400, 404, 429].includes(upstream.status);
    return errorResponse("Coinbase could not handle this purchase", isBuyerError ? upstream.status : 502);
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    console.error("Coinbase order request failed", { method, reason: timedOut ? "timeout" : "error" });
    return timedOut
      ? errorResponse("Coinbase did not respond in time", 504)
      : errorResponse("Coinbase is unavailable", 502);
  }
}

const isAmount = (value: unknown, decimals: number): value is string =>
  typeof value === "string" && new RegExp(`^\\d{1,6}(\\.\\d{1,${decimals}})?$`).test(value);

/** The order's terms, or null unless it buys USDC on Base for US dollars. */
export function readOrder(reply: Record<string, unknown>) {
  const { order } = reply;
  if (!isObject(order)) return null;
  const { destinationAddress, orderId, paymentSubtotal, paymentTotal, purchaseAmount, status } = order;
  if (
    order.destinationNetwork !== "base" ||
    order.paymentCurrency !== "USD" ||
    order.purchaseCurrency !== "USDC" ||
    typeof destinationAddress !== "string" ||
    typeof orderId !== "string" ||
    typeof status !== "string" ||
    !isAmount(paymentSubtotal, 6) ||
    !isAmount(paymentTotal, 6) ||
    !isAmount(purchaseAmount, 6)
  )
    return null;
  const total = parseUnits(paymentTotal, 6);
  const fees = total - parseUnits(paymentSubtotal, 6);
  if (fees < 0n) return null;
  return { destinationAddress: destinationAddress.toLowerCase(), fees, orderId, purchaseAmount, status, total };
}
