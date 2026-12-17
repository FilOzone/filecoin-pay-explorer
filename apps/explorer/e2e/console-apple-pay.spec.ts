import type { Page } from "@playwright/test";
import type { Hex } from "viem";
import { installFakeSquid } from "./fake-squid";
import { installFakeUsdcGas } from "./fake-usdc-gas";
import { expect, test } from "./fixtures";
import { loginWithTestAccount } from "./privy";

// Apple Pay in Add funds, with our order routes and Coinbase's payment page both answered here.

test.skip(process.env.E2E_MODE === "real", "needs the fake Coinbase checkout");

const ORDER_ID = "123e4567-e89b-12d3-a456-426614174000";
const PAYMENT_PAGE = `<button onclick="parent.postMessage({ eventName: 'onramp_api.commit_success' }, '*')">Pay</button>
<button onclick="parent.postMessage({ eventName: 'onramp_api.load_error', data: { errorCode: 'ASSET_NOT_TRADABLE' } }, '*')">Fail</button>`;

async function installFakeCoinbase(page: Page) {
  const fake = { created: [] as unknown[], status: "unpaid" };
  await page.route("**/api/coinbase/orders", (route) => {
    fake.created.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        feeTotal: "0.40",
        orderId: ORDER_ID,
        paymentTotal: "20.00",
        paymentUrl: "https://pay.coinbase.com/fake",
        purchaseAmount: "19.6",
      },
      status: 201,
    });
  });
  await page.route(`**/api/coinbase/orders/${ORDER_ID}`, (route) =>
    route.fulfill({ json: { purchaseAmount: "19.6", status: fake.status } }),
  );
  await page.route("https://pay.coinbase.com/**", (route) =>
    route.fulfill({ body: PAYMENT_PAGE, contentType: "text/html" }),
  );
  return fake;
}

async function openAddFunds(page: Page) {
  await page.locator('[data-slot="dropdown-menu-trigger"]:not([aria-label])').click();
  await page.getByRole("menuitem", { name: "Add funds" }).click();
}

async function login(page: Page) {
  await loginWithTestAccount(page);
  await expect(page.getByRole("link", { name: "Session Keys" })).toBeVisible({ timeout: 30_000 });
}

const checkout = (page: Page) => page.getByRole("dialog", { name: "Buy USDC with Apple Pay" });

test.beforeEach(async ({ page }) => {
  await page.route(
    (url) => url.hostname === "api.goldsky.com",
    (route) => {
      const query = route.request().postData() ?? "";
      const data = query.includes("GetAccountTokens") ? { userTokens: [] } : { accounts: [] };
      return route.fulfill({ json: { data } });
    },
  );
  await page.route(
    (url) => url.hostname === "notification-api-production.filoz.workers.dev",
    (route) => route.fulfill({ json: { subscribed: false } }),
  );
});

test("a paid Apple Pay order survives a reload, is never created twice, and opens the deposit", async ({ page }) => {
  const coinbase = await installFakeCoinbase(page);
  await page.goto("/console");
  await login(page);
  await openAddFunds(page);
  await page.getByRole("button", { name: "Buy USDC with Apple Pay" }).click();
  await checkout(page)
    .getByLabel(/^Amount in USD/)
    .fill("51");
  await expect(checkout(page).getByRole("button", { name: "Continue" })).toBeDisabled();
  await checkout(page)
    .getByLabel(/^Amount in USD/)
    .fill("20");
  await checkout(page).getByRole("button", { name: "Continue" }).click();

  await expect(checkout(page).getByText("19.6 USDC")).toBeVisible();
  await page.frameLocator('iframe[title="Apple Pay by Coinbase"]').getByRole("button", { name: "Pay" }).click();
  await expect(checkout(page).getByRole("status")).toContainText("Payment approved");

  // Coinbase still reports the order unpaid here, so only the saved approval keeps the pay button away.
  await page.reload();
  await login(page);
  await openAddFunds(page);
  await page.getByRole("button", { name: "Continue Apple Pay purchase" }).click();
  await expect(checkout(page).getByRole("status")).toContainText("Payment approved");
  await expect(page.locator('iframe[title="Apple Pay by Coinbase"]')).toHaveCount(0);

  const payer = await page.evaluate(
    () => (window as unknown as { __fakePrivyEmbeddedAccount: Hex }).__fakePrivyEmbeddedAccount,
  );
  const gas = await installFakeUsdcGas(page, payer);
  await installFakeSquid(page, payer, { alsoRead: gas.read, payerEth: 0n });
  coinbase.status = "completed";
  // The purchase less the 0.5 USDC held for network fees.
  await expect(page.getByRole("dialog", { name: "Pay with another token" }).getByLabel(/^Amount/)).toHaveValue("19.1", {
    timeout: 15_000,
  });
  expect(coinbase.created).toEqual([{ address: expect.stringMatching(/^0x[a-fA-F\d]{40}$/), paymentAmount: "20.00" }]);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("apple-pay")))).toEqual([]);
});

test("an unpaid Apple Pay order explains a region block and can be discarded", async ({ page }) => {
  await installFakeCoinbase(page);
  await page.goto("/console");
  await login(page);
  await openAddFunds(page);
  await page.getByRole("button", { name: "Buy USDC with Apple Pay" }).click();
  await checkout(page).getByRole("button", { name: "Continue" }).click();
  await page.frameLocator('iframe[title="Apple Pay by Coinbase"]').getByRole("button", { name: "Fail" }).click();
  await expect(checkout(page).getByRole("alert")).toContainText("aren't available in your region");

  await checkout(page).getByRole("button", { name: "Start over" }).click();
  await expect(checkout(page).getByLabel(/^Amount in USD/)).toBeVisible();
  await checkout(page).getByRole("button", { name: "Close" }).click();
  await openAddFunds(page);
  await expect(page.getByRole("button", { name: "Buy USDC with Apple Pay" })).toBeVisible();
});
