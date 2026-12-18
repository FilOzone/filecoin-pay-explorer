import type { ApplePayOrderStatus } from "@/components/UserConsole/FundsSection/data/apple-pay-order";
import { callOrders, errorResponse, jsonResponse, readConfig, readOrder } from "../coinbase";
import { verifyPrivyIdentity } from "../privy";

const ORDER_ID = /^[a-f\d-]{36}$/;

const STATUSES = new Map<string, ApplePayOrderStatus["status"]>([
  ["ONRAMP_ORDER_STATUS_PENDING_AUTH", "unpaid"],
  ["ONRAMP_ORDER_STATUS_PENDING_VERIFICATION", "unpaid"],
  ["ONRAMP_ORDER_STATUS_PENDING_PAYMENT", "unpaid"],
  ["ONRAMP_ORDER_STATUS_PROCESSING", "processing"],
  ["ONRAMP_ORDER_STATUS_COMPLETED", "completed"],
  ["ONRAMP_ORDER_STATUS_FAILED", "failed"],
]);

/** Where one of the signed-in user's own orders stands. */
export async function GET(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const config = readConfig();
  if (config instanceof Response) return config;

  const identity = await verifyPrivyIdentity(request, config.privy);
  if (!identity) return errorResponse("Sign in again to check this purchase", 401);

  const { orderId } = await params;
  if (!ORDER_ID.test(orderId)) return errorResponse("This is not an order ID", 400);
  const reply = await callOrders(config.coinbase, { method: "GET", path: `/${orderId}` });
  if (reply instanceof Response) return reply;

  const order = readOrder(reply);
  const status = order && STATUSES.get(order.status);
  if (!status) {
    console.error("Coinbase returned an unreadable order");
    return errorResponse("Coinbase returned an unexpected order", 502);
  }
  // Same answer as an unknown ID, so nobody can probe other buyers' orders.
  if (!identity.embeddedWallets.includes(order.destinationAddress))
    return errorResponse("Coinbase could not handle this purchase", 404);
  const body: ApplePayOrderStatus = { purchaseAmount: order.purchaseAmount, status };
  return jsonResponse(body);
}
