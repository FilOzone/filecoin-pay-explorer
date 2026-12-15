import { consoleLink, filecoinPin } from "./filecoin-pin";
import { expect, test } from "./fixtures";
import { loginWithTestAccount } from "./privy";

test.describe("CLI user revokes a session key from `filecoin-pin logout`", () => {
  test("follows the revoke link for a key the wallet never authorized and is told so", async ({ page, baseURL }) => {
    // Two CLI runs (login, then logout) take several seconds each before the page opens.
    test.setTimeout(60_000);
    // `logout` prints the revoke link for the session key `login` saved, approved or not.
    const cli = await filecoinPin(`${baseURL}`);
    await cli.run("login", "--no-browser", "--no-wait");
    const link = consoleLink(await cli.run("logout"), `${baseURL}`);
    // Blockscout's answer for a wallet with no SessionKeyRegistry grants.
    await page.route(
      (url) => url.pathname === "/api" && url.searchParams.get("module") === "logs",
      (route) => route.fulfill({ json: { status: "0", message: "No records found", result: [] } }),
    );
    await page.goto(link);

    await loginWithTestAccount(page);

    await expect(page.getByText("That session key is not in this wallet's list")).toBeVisible();
  });
});
