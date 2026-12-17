import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./[orderId]/route";
import { POST } from "./route";

const { generateJwt } = vi.hoisted(() => ({ generateJwt: vi.fn() }));
vi.mock("@coinbase/cdp-sdk/auth", () => ({ generateJwt }));

const ADDRESS = "0xABCDEF0000000000000000000000000000000001";
const OTHER = "0x2222222222222222222222222222222222222222";
const ORDER_ID = "123e4567-e89b-12d3-a456-426614174000";
const PAYMENT_URL = "https://pay.coinbase.com/v2/api-onramp/apple-pay?sessionToken=abc";
const embedded = { type: "wallet", wallet_client_type: "privy", chain_type: "ethereum", address: ADDRESS };
const order = {
  destinationAddress: ADDRESS,
  destinationNetwork: "base",
  orderId: ORDER_ID,
  paymentCurrency: "USD",
  paymentSubtotal: "19.60",
  paymentTotal: "20",
  purchaseAmount: "19.595196",
  purchaseCurrency: "USDC",
  status: "ONRAMP_ORDER_STATUS_PENDING_PAYMENT",
};
const keys = await generateKeyPair("ES256");
const otherKeys = await generateKeyPair("ES256");
const publicKey = await exportSPKI(keys.publicKey);
const upstream = vi.fn<typeof fetch>();

function identity(claims: Record<string, unknown> = {}, key = keys.privateKey) {
  return new SignJWT({
    aud: "app-id",
    exp: Math.floor(Date.now() / 1000) + 60,
    iss: "privy.io",
    linked_accounts: JSON.stringify([{ type: "email", address: "a@b.test" }, embedded]),
    sub: "did:privy:buyer",
    ...claims,
  })
    .setProtectedHeader({ alg: "ES256", typ: "JWT" })
    .sign(key);
}

const create = (token: string | null, body: unknown = { address: ADDRESS, paymentAmount: "20" }) =>
  POST(
    new Request("https://pay.filecoin.cloud/api/coinbase/orders", {
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: token ? { authorization: `Bearer ${token}` } : {},
      method: "POST",
    }),
  );
const check = (token: string, orderId = ORDER_ID) =>
  GET(
    new Request(`https://pay.filecoin.cloud/api/coinbase/orders/${orderId}`, {
      headers: { authorization: `Bearer ${token}` },
    }),
    { params: Promise.resolve({ orderId }) },
  );

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_COINBASE_APPLE_PAY", "live");
  vi.stubEnv("NEXT_PUBLIC_PRIVY_APP_ID", "app-id");
  vi.stubEnv("PRIVY_VERIFICATION_KEY", publicKey.replaceAll("\n", "\\n"));
  vi.stubEnv("CDP_API_KEY_ID", "key-id");
  vi.stubEnv("CDP_API_KEY_SECRET", "key-secret");
  vi.stubGlobal("fetch", upstream);
  vi.spyOn(console, "error").mockImplementation(() => {});
  generateJwt.mockResolvedValue("signed");
  upstream.mockImplementation(async () =>
    Response.json({ order, paymentLink: { url: PAYMENT_URL }, userAuthToken: "private" }, { status: 201 }),
  );
});

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("POST /api/coinbase/orders", () => {
  it("creates an order for the buyer's own wallet and returns only its terms and payment link", async () => {
    const response = await create(await identity());

    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      feeTotal: "0.40",
      orderId: ORDER_ID,
      paymentTotal: "20.00",
      paymentUrl: PAYMENT_URL,
      purchaseAmount: "19.595196",
    });
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe("https://api.cdp.coinbase.com/platform/v2/onramp/orders");
    expect(init?.headers).toMatchObject({ authorization: "Bearer signed" });
    expect(JSON.parse(String(init?.body))).toEqual({
      destinationAddress: ADDRESS.toLowerCase(),
      destinationNetwork: "base",
      domain: "pay.filecoin.cloud",
      partnerUserRef: expect.stringMatching(/^[a-f\d]{32}$/),
      paymentAmount: "20.00",
      paymentCurrency: "USD",
      paymentMethod: "GUEST_CHECKOUT_APPLE_PAY",
      purchaseCurrency: "USDC",
    });
  });

  it("marks the order and the payment link as sandbox in sandbox mode", async () => {
    vi.stubEnv("NEXT_PUBLIC_COINBASE_APPLE_PAY", "sandbox");
    const response = await create(await identity());

    expect((await response.json()).paymentUrl).toBe(`${PAYMENT_URL}&useApplePaySandbox=true`);
    expect(JSON.parse(String(upstream.mock.calls[0][1]?.body)).partnerUserRef).toMatch(/^sandbox-[a-f\d]{32}$/);
  });

  it.each([
    ["no token", async () => null],
    ["another signer", () => identity({}, otherKeys.privateKey)],
    ["an expired token", () => identity({ exp: Math.floor(Date.now() / 1000) - 60 })],
    ["another Privy app", () => identity({ aud: "other-app" })],
    ["another issuer", () => identity({ iss: "evil.test" })],
  ])("refuses %s", async (_name, token) => {
    expect((await create(await token())).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuses a wallet that is not the buyer's embedded wallet", async () => {
    const external = { ...embedded, address: OTHER, wallet_client_type: "metamask" };
    const token = await identity({ linked_accounts: JSON.stringify([embedded, external]) });

    expect((await create(token, { address: OTHER, paymentAmount: "20" })).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ["malformed JSON", "{", 400],
    ["a missing amount", { address: ADDRESS }, 400],
    ["an amount above the range", { address: ADDRESS, paymentAmount: "50.01" }, 400],
    ["an oversized request", { address: ADDRESS, paymentAmount: "20", note: "x".repeat(1024) }, 413],
  ])("refuses %s", async (_name, body, status) => {
    expect((await create(await identity(), body)).status).toBe(status);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ["wallet", { order: { ...order, destinationAddress: OTHER } }],
    ["network", { order: { ...order, destinationNetwork: "ethereum" } }],
    ["total", { order: { ...order, paymentTotal: "21" } }],
    ["payment page", { paymentLink: { url: "https://pay.coinbase.com.evil.test/" } }],
  ])("refuses an order whose %s is not what was asked for", async (_name, change) => {
    upstream.mockResolvedValue(Response.json({ order, paymentLink: { url: PAYMENT_URL }, ...change }));
    expect((await create(await identity())).status).toBe(502);
  });

  it.each([
    [400, 400],
    [401, 502],
    [429, 429],
    [500, 502],
  ])("answers Coinbase's %i with %i and none of its details", async (status, expected) => {
    upstream.mockResolvedValue(Response.json({ errorMessage: "internal detail" }, { status }));
    const response = await create(await identity());

    expect(response.status).toBe(expected);
    expect(await response.json()).toEqual({ error: "Coinbase could not handle this purchase" });
  });

  it("reports a timeout and a network failure", async () => {
    upstream.mockRejectedValueOnce(new DOMException("late", "TimeoutError"));
    expect((await create(await identity())).status).toBe(504);
    upstream.mockRejectedValueOnce(new TypeError("offline"));
    expect((await create(await identity())).status).toBe(502);
  });

  it("is absent when off and unavailable without its keys", async () => {
    vi.stubEnv("CDP_API_KEY_SECRET", "");
    expect((await create(await identity())).status).toBe(503);
    vi.stubEnv("NEXT_PUBLIC_COINBASE_APPLE_PAY", "true");
    expect((await create(await identity())).status).toBe(404);
  });
});

describe("GET /api/coinbase/orders/[orderId]", () => {
  it.each([
    ["PENDING_AUTH", "unpaid"],
    ["PENDING_VERIFICATION", "unpaid"],
    ["PENDING_PAYMENT", "unpaid"],
    ["PROCESSING", "processing"],
    ["COMPLETED", "completed"],
    ["FAILED", "failed"],
  ])("reports %s as %s", async (status, expected) => {
    upstream.mockResolvedValue(Response.json({ order: { ...order, status: `ONRAMP_ORDER_STATUS_${status}` } }));
    const response = await check(await identity());

    expect(await response.json()).toEqual({ purchaseAmount: "19.595196", status: expected });
    expect(upstream.mock.calls[0][0]).toBe(`https://api.cdp.coinbase.com/platform/v2/onramp/orders/${ORDER_ID}`);
  });

  it("hides another buyer's order", async () => {
    upstream.mockResolvedValue(Response.json({ order: { ...order, destinationAddress: OTHER } }));
    expect((await check(await identity())).status).toBe(404);
  });

  it("refuses an ID that could reach another Coinbase path", async () => {
    expect((await check(await identity(), "../../accounts")).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuses a status it does not know", async () => {
    upstream.mockResolvedValue(Response.json({ order: { ...order, status: "ONRAMP_ORDER_STATUS_NEW" } }));
    expect((await check(await identity())).status).toBe(502);
  });
});
