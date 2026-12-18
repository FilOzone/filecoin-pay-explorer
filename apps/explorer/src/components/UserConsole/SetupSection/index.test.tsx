// @vitest-environment jsdom
/** The setup page a CLI link opens: which steps it shows, what each step opens, and when it is done. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getAddress, maxUint256 } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getChain } from "@/constants/chains";
import SetupSection from ".";

const OWNER = "0x1111111111111111111111111111111111111111";
const KEY = getAddress("0x00000000000000000000000000000000000000aa");
// Matches KEY_LINK's `days=7` so tests for already-satisfied setup links don't trigger a pending days update.
const FUTURE = BigInt(Math.floor(Date.now() / 1000) + 7 * 86_400);

const state = vi.hoisted(() => ({
  network: "mainnet" as "mainnet" | "calibration",
  approved: false as boolean | undefined,
  grants: undefined as { status: "success"; result: bigint }[] | undefined,
  grantsUpdatedAt: Date.now(),
  /** The account's `funds` in Filecoin Pay, as the chain reports them; null for an account with none. */
  usdfcFunds: null as bigint | null,
  /** Allowances an approved account holds: unlimited unless a test sets limits. */
  limits: null as [bigint, bigint, bigint] | null,
  /** USDFC in the wallet itself, which decides whether approving and depositing merge. */
  walletUsdfc: 0n,
  /** The last approval read failed, while TanStack still holds the answer before it. */
  approvalRefetchFailed: false,
  /** The Filecoin Pay balance has never been read. */
  fundsUnreadable: false,
  /** The approval has never been read. */
  approvalUnreadable: false,
  /** The setup funds (Filecoin Pay account, wallet USDFC, block) have not answered yet. */
  fundsPending: false,
  /** Session keys known in this browser's local inventory. */
  sessionKeys: [] as {
    name: string;
    sessionKeyPublic: string;
    scopes: string[];
    createdAt: number;
    status: "active" | "expired" | "revoked" | "unknown";
    scopeExpiries: Record<string, bigint>;
    maxExpiry: bigint;
    scopeActive: Record<string, boolean>;
  }[],
}));
const refetchApproval = vi.hoisted(() => vi.fn());
const refetchGrant = vi.hoisted(() => vi.fn());
const execute = vi.hoisted(() => vi.fn());
const switchChain = vi.hoisted(() => vi.fn());
const openAddFunds = vi.hoisted(() => vi.fn());
const dialogs = vi.hoisted(() => ({
  createKey: [] as Record<string, unknown>[],
  addService: [] as Record<string, unknown>[],
  deposit: [] as Record<string, unknown>[],
  groupKey: [] as Record<string, unknown>[],
}));

vi.mock("wagmi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("wagmi")>()),
  useConnection: () => ({ address: OWNER, chainId: state.network === "mainnet" ? 314 : 314159 }),
  useSwitchChain: () => ({ switchChain, isPending: false }),
  // Only the Warm Storage approval is a single read.
  useReadContract: () => {
    if (state.approved === undefined) return { data: undefined, isPending: true, isError: false };
    if (state.approvalUnreadable) return { data: undefined, isPending: false, isError: true, refetch: refetchApproval };
    const [rate, lockup, period] = state.approved ? (state.limits ?? [maxUint256, maxUint256, 86_400n]) : [0n, 0n, 0n];
    return {
      data: [state.approved, rate, lockup, 0n, 0n, period],
      isPending: false,
      isError: state.approvalRefetchFailed,
      refetch: refetchApproval,
    };
  },
  // Two batched reads: the setup funds (Filecoin Pay account, wallet USDFC, block) and the key grant.
  useReadContracts: ({ contracts }: { contracts: { functionName: string }[] }) => {
    if (contracts[0]?.functionName !== "accounts") {
      return { data: state.grants, dataUpdatedAt: state.grantsUpdatedAt, isError: false, refetch: refetchGrant };
    }
    if (state.fundsPending) return { data: undefined, isPending: true };
    const account = state.fundsUnreadable
      ? { status: "failure" as const, error: new Error("boom") }
      : { status: "success" as const, result: [state.usdfcFunds ?? 0n, 0n, 0n, 0n] };
    const wallet = { status: "success" as const, result: state.walletUsdfc };
    return { data: [account, wallet, { status: "success" as const, result: 1_000n }], isPending: false };
  },
}));
vi.mock("@/hooks/useContractTransaction", () => ({
  useContractTransaction: () => ({ execute, isExecuting: false }),
}));
vi.mock("@/components/UserConsole/useConsoleNetwork", () => ({
  useConsoleNetwork: () => ({ network: state.network, isFilecoinChain: true, isSquidSourceChain: false }),
}));
vi.mock("@/hooks/useSessionKeys", () => ({
  useSessionKeys: () => ({
    keys: state.sessionKeys,
    addKey: vi.fn(),
    removeKey: vi.fn(),
    refetchStatuses: vi.fn(),
    statusReadsPending: false,
    markConfirmed: vi.fn(),
    registry: { address: "0x00000000000000000000000000000000000000cc", abi: [] },
  }),
}));
// The subgraph only fills in the Deposit dialog's token picker.
vi.mock("@/hooks/useAccountDetails", () => ({
  CONSOLE_TOKEN_PAGE_SIZE: 100,
  useAccountTokens: () =>
    state.fundsUnreadable
      ? { isPending: false, isError: true, data: undefined }
      : {
          isPending: false,
          isError: false,
          data: {
            userTokens:
              state.usdfcFunds === null
                ? []
                : [
                    {
                      id: "usdfc",
                      token: { id: getChain(state.network).contracts.usdfc.address.toLowerCase(), decimals: 18 },
                      funds: state.usdfcFunds.toString(),
                      payout: "0",
                      fundsCollected: "0",
                      lockupCurrent: "0",
                      lockupRate: "0",
                      lockupLastSettledUntilEpoch: "0",
                      lockupLastSettledUntilTimestamp: "0",
                    },
                  ],
          },
        },
}));
vi.mock("@/components/UserConsole/providers/FundingLaunchContext", () => ({
  useFundingLaunch: () => ({ openAddFunds }),
}));
vi.mock("@/components/UserConsole/SessionKeysSection/CreateKeyFlow", () => ({
  CreateKeyFlow: (props: Record<string, unknown>) => {
    dialogs.createKey.push(props);
    return props.open ? <div role='dialog' aria-label='New session key' /> : null;
  },
}));
vi.mock("@/components/UserConsole/DepositDialog", () => ({
  DepositDialog: (props: Record<string, unknown>) => {
    dialogs.deposit.push(props);
    return props.open ? <div role='dialog' aria-label='Deposit' /> : null;
  },
}));
vi.mock("@/components/UserConsole/AddServiceDialog", () => ({
  default: (props: Record<string, unknown>) => {
    dialogs.addService.push(props);
    return props.open ? <div role='dialog' aria-label='Add a Service' /> : null;
  },
}));

// The step's own behaviour is in GroupKeyStep.test.tsx; here, only where it sits and what it is given.
vi.mock("./GroupKeyStep", () => ({
  GroupKeyStep: (props: { number: number; onIssued: () => void } & Record<string, unknown>) => {
    dialogs.groupKey.push(props);
    return (
      <li>
        <h2>
          <span className='sr-only'>Step {props.number}: </span>Share encryption access with this key
        </h2>
        <button type='button' onClick={props.onIssued}>
          Issue
        </button>
      </li>
    );
  },
}));

// A well-formed key-agreement key. The page only checks its signature in the step.
const PUBKEY = `0x04${"ab".repeat(64)}`;
const KEY_LINK = `authorize=${KEY.toLowerCase()}&scopes=createDataSet,addPieces&network=mainnet&name=filecoin-cli&days=7`;
const ONE_USDFC = 10n ** 18n;

async function open(query: string) {
  let rerender!: () => Promise<void>;
  await act(async () => {
    const result = render(<SetupSection query={query} />);
    rerender = () => act(async () => result.rerender(<SetupSection query={query} />));
  });
  return { rerender };
}
const steps = () => screen.queryAllByRole("listitem").filter((item) => item.parentElement?.tagName === "OL");
const stepTitles = () => steps().map((step) => within(step).getByRole("heading", { level: 2 }).textContent);

describe("SetupSection", () => {
  beforeEach(() => {
    state.network = "mainnet";
    state.approved = false;
    state.grants = [
      { status: "success", result: 0n },
      { status: "success", result: 0n },
    ];
    state.grantsUpdatedAt = Date.now();
    state.usdfcFunds = null;
    state.limits = null;
    state.walletUsdfc = 0n;
    state.approvalRefetchFailed = false;
    state.fundsUnreadable = false;
    state.approvalUnreadable = false;
    state.fundsPending = false;
    state.sessionKeys = [];
    refetchApproval.mockReset();
    refetchGrant.mockReset().mockResolvedValue(undefined);
    execute.mockReset().mockResolvedValue("0xhash");
    switchChain.mockReset();
    openAddFunds.mockReset();
    dialogs.createKey = [];
    dialogs.addService = [];
    dialogs.deposit = [];
    dialogs.groupKey = [];
    window.sessionStorage.clear();
  });

  afterEach(cleanup);

  it("refuses a link it cannot read, and offers nothing to approve", async () => {
    await open("authorize=0xnope&scopes=addPieces&network=mainnet");

    expect(screen.getByRole("alert").textContent).toBe(
      "This setup link cannot be usedThe request does not contain a valid session key address. This page has not submitted an approval for this request. Run the command again for a new link.",
    );
    expect(steps()).toEqual([]);
  });

  it("asks for a switch, and shows no steps, when the link is for another network", async () => {
    await open("deposit=2&operator=fwss&network=calibration");

    const notice = screen.getByRole("alert");
    expect(notice.textContent).toContain("Switch to calibration to continue");
    expect(steps()).toEqual([]);
    fireEvent.click(within(notice).getByRole("button", { name: /Switch to/ }));
    expect(switchChain).toHaveBeenCalledWith({ chainId: getChain("calibration").id });
  });

  it("omits the session-key caution line for a link without one, and offers an exit", async () => {
    await open("deposit=2&network=mainnet");
    expect(screen.queryByText(/Compare the session key address below/)).toBeNull();
    expect(screen.getByRole("link", { name: "Go to console" }).getAttribute("href")).toBe("/console");
  });

  it("titles the page statically and offers the full wallet address to copy", async () => {
    await open(KEY_LINK);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Set up your Filecoin Storage");
    expect(screen.getByRole("button", { name: "Copy wallet address" })).toBeTruthy();
  });

  it("does not promise that calibration Add funds acquires USDFC", async () => {
    state.network = "calibration";
    await open("deposit=2&network=calibration");
    expect(steps()[0].textContent).toContain("Get testnet USDFC before depositing");
    expect(steps()[0].textContent).not.toContain("Add funds gets USDFC");
    fireEvent.click(screen.getByRole("button", { name: "Add funds" }));
    expect(openAddFunds).toHaveBeenCalled();
  });

  it("lists the deposit-and-service step and the key, in that order, for a key link", async () => {
    await open(KEY_LINK);

    expect(stepTitles()).toEqual(["Step 1: Deposit and add Warm Storage", "Step 2: Authorize a session key"]);
    expect(steps()[1].textContent).toContain(KEY);
    expect(steps()[1].textContent).toContain("filecoin-cli");
    expect(steps()[1].textContent).toContain("7 days from submission");
  });

  it("adds the group key step right after the key, only for a link with a pubkey, waiting for the authorization", async () => {
    const link = `${KEY_LINK}&pubkey=${PUBKEY}&pubkeysig=0x${"cd".repeat(65)}&node=groupKey`;
    await open(link);
    expect(stepTitles()).toEqual([
      "Step 1: Deposit and add Warm Storage",
      "Step 2: Authorize a session key",
      "Step 3: Share encryption access with this key",
    ]);
    const before = dialogs.groupKey.at(-1);
    expect({ sessionKey: before?.sessionKey, expires: before?.expires, keyAgreement: before?.keyAgreement }).toEqual({
      sessionKey: KEY,
      expires: null,
      keyAgreement: { pubkey: PUBKEY, pubkeysig: `0x${"cd".repeat(65)}`, node: "groupKey", maxDepth: 7 },
    });
    cleanup();

    state.grants = [
      { status: "success", result: FUTURE },
      { status: "success", result: FUTURE + 10n },
    ];
    await open(link);
    expect(dialogs.groupKey.at(-1)?.expires).toBe(FUTURE);
  });

  it("is not complete until the group key Grant is made, when the link asks for one", async () => {
    state.approved = true;
    state.grants = [
      { status: "success", result: FUTURE },
      { status: "success", result: FUTURE },
    ];
    state.usdfcFunds = 2n * ONE_USDFC;
    await open(`${KEY_LINK}&balance=2&pubkey=${PUBKEY}&pubkeysig=0x${"cd".repeat(65)}&node=groupKey`);
    expect(screen.queryByText("Console steps complete — finish in your terminal")).toBeNull();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Issue" })));
    expect(screen.getByText("Console steps complete — finish in your terminal")).toBeTruthy();
  });

  it("tells a Grant link to paste the Grant, and any other link to return to the terminal", async () => {
    state.approved = true;
    state.grants = [
      { status: "success", result: FUTURE },
      { status: "success", result: FUTURE },
    ];
    state.usdfcFunds = 2n * ONE_USDFC;
    await open(`${KEY_LINK}&balance=2&pubkey=${PUBKEY}&pubkeysig=0x${"cd".repeat(65)}&node=groupKey`);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Issue" })));
    expect(screen.getByText(/This package contains the group key encrypted for this session key/)).toBeTruthy();
    expect(screen.getByText(/Once you have imported it, you can close this window\./)).toBeTruthy();
    expect(screen.queryByText(/^Return to your terminal/)).toBeNull();

    cleanup();
    await open(`${KEY_LINK}&balance=2`);
    expect(
      screen.getByText(
        /Return to your terminal; the command continues on its own\. If it already exited, run it again\. You can close this window\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/This package contains the group key/)).toBeNull();
  });

  it("opens the key dialog with the link's request, and only when asked", async () => {
    await open(KEY_LINK);
    expect(screen.queryByRole("dialog", { name: "New session key" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Review permissions" }));

    expect(screen.getByRole("dialog", { name: "New session key" })).toBeTruthy();
    const props = dialogs.createKey.at(-1);
    expect({
      prefillAddress: props?.prefillAddress,
      prefillScopes: props?.prefillScopes,
      prefillName: props?.prefillName,
      prefillDays: props?.prefillDays,
      existingKey: props?.existingKey,
    }).toEqual({
      prefillAddress: KEY,
      prefillScopes: ["createDataSet", "addPieces"],
      prefillName: "filecoin-cli",
      prefillDays: 7,
      existingKey: null,
    });
  });

  it("refuses to authorize the connected wallet as its own session key", async () => {
    await open(`authorize=${OWNER}&scopes=addPieces&network=mainnet`);

    expect(screen.getByRole("alert").textContent).toContain("Use a separate session key");
    expect(screen.queryByRole("button", { name: "Review permissions" })).toBeNull();
  });

  it("shows a key with every scope live as done when nothing changes, and offers Update session key with its live expiries", async () => {
    state.approved = true;
    state.usdfcFunds = 2n * ONE_USDFC;
    state.grants = [
      { status: "success", result: FUTURE },
      { status: "success", result: FUTURE },
    ];
    await open(`${KEY_LINK}&balance=2`);

    expect(steps()[1].textContent).toContain("Authorized until");
    expect(steps()[1].textContent).toContain("Link requests 7 days from submission");
    expect(screen.queryByRole("button", { name: "Review permissions" })).toBeNull();
    const updateButton = screen.getByRole("button", { name: "Update session key" });
    expect(updateButton.className).toContain("button--ghost");
    expect(screen.getByText("Console setup complete")).toBeTruthy();
    fireEvent.click(updateButton);

    expect(screen.getByRole("dialog", { name: "New session key" })).toBeTruthy();
    const props = dialogs.createKey.at(-1);
    expect({
      prefillAddress: props?.prefillAddress,
      prefillScopes: props?.prefillScopes,
      prefillName: props?.prefillName,
      prefillDays: props?.prefillDays,
      currentScopeExpiries: props?.currentScopeExpiries,
    }).toEqual({
      prefillAddress: KEY,
      prefillScopes: ["createDataSet", "addPieces"],
      prefillName: "filecoin-cli",
      prefillDays: 7,
      currentScopeExpiries: { createDataSet: FUTURE, addPieces: FUTURE },
    });
  });

  it("keeps the step actionable and hides the completion banner when extending days without changing name", async () => {
    state.approved = true;
    state.usdfcFunds = 2n * ONE_USDFC;
    state.grants = [
      { status: "success", result: FUTURE },
      { status: "success", result: FUTURE },
    ];
    state.sessionKeys = [
      {
        name: "filecoin-cli",
        sessionKeyPublic: KEY,
        scopes: ["createDataSet", "addPieces"],
        createdAt: 1,
        status: "active",
        scopeExpiries: { createDataSet: FUTURE, addPieces: FUTURE },
        maxExpiry: FUTURE,
        scopeActive: { createDataSet: true, addPieces: true },
      },
    ];
    await open(`${KEY_LINK.replace("days=7", "days=30")}&balance=2`);

    expect(steps()[1].textContent).toContain("Authorized · update requested");
    expect(screen.queryByText("Console setup complete")).toBeNull();
    const updateButton = screen.getByRole("button", { name: "Update session key" });
    expect(updateButton.className).toContain("button--primary");

    const onConfirmed = dialogs.createKey.at(-1)?.onConfirmed as (signer: string) => void;
    await act(async () => onConfirmed(KEY));

    expect(steps()[1].textContent).toContain("Authorized until");
    expect(screen.getByRole("button", { name: "Update session key" }).className).toContain("button--ghost");
    expect(screen.getByText("Console setup complete")).toBeTruthy();
  });

  it("does not block completion when shortening days without changing name, while keeping Update session key available", async () => {
    const thirtyDays = BigInt(Math.floor(Date.now() / 1000) + 30 * 86_400);
    state.approved = true;
    state.usdfcFunds = 2n * ONE_USDFC;
    state.grants = [
      { status: "success", result: thirtyDays },
      { status: "success", result: thirtyDays },
    ];
    state.sessionKeys = [
      {
        name: "filecoin-cli",
        sessionKeyPublic: KEY,
        scopes: ["createDataSet", "addPieces"],
        createdAt: 1,
        status: "active",
        scopeExpiries: { createDataSet: thirtyDays, addPieces: thirtyDays },
        maxExpiry: thirtyDays,
        scopeActive: { createDataSet: true, addPieces: true },
      },
    ];
    await open(`${KEY_LINK}&balance=2`);

    expect(steps()[1].textContent).toContain("Authorized until");
    expect(screen.getByText("Console setup complete")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update session key" }).className).toContain("button--ghost");
  });

  it("keeps the step actionable and hides the completion banner until a requested rename runs", async () => {
    state.approved = true;
    state.usdfcFunds = 2n * ONE_USDFC;
    state.grants = [
      { status: "success", result: FUTURE },
      { status: "success", result: FUTURE },
    ];
    state.sessionKeys = [
      {
        name: "old-name",
        sessionKeyPublic: KEY,
        scopes: ["createDataSet", "addPieces"],
        createdAt: 1,
        status: "active",
        scopeExpiries: { createDataSet: FUTURE, addPieces: FUTURE },
        maxExpiry: FUTURE,
        scopeActive: { createDataSet: true, addPieces: true },
      },
    ];
    await open(`${KEY_LINK}&balance=2`);

    expect(steps()[1].textContent).toContain("old-name");
    expect(steps()[1].textContent).toContain("Link requests “filecoin-cli”");
    expect(steps()[1].textContent).toContain("Authorized · update requested");
    expect(screen.queryByText("Console setup complete")).toBeNull();
    expect(screen.getByRole("button", { name: "Update session key" }).className).toContain("button--primary");

    const onConfirmed = dialogs.createKey.at(-1)?.onConfirmed as (signer: string) => void;
    await act(async () => onConfirmed(KEY));

    expect(steps()[1].textContent).toContain("Authorized until");
    expect(screen.getByRole("button", { name: "Update session key" }).className).toContain("button--ghost");
    expect(screen.getByText("Console setup complete")).toBeTruthy();
  });

  it("treats mixed expiries as done when the earliest scope already meets the requested days, and actionable when extending", async () => {
    const later = FUTURE + 7n * 86_400n;
    state.approved = true;
    state.usdfcFunds = 2n * ONE_USDFC;
    state.grants = [
      { status: "success", result: later },
      { status: "success", result: FUTURE },
    ];
    await open(`${KEY_LINK}&balance=2`);

    expect(steps()[1].textContent).toContain("Authorized until");
    expect(screen.getByText("Console setup complete")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update session key" }).className).toContain("button--ghost");
    expect(dialogs.createKey.at(-1)?.currentScopeExpiries).toEqual({ createDataSet: later, addPieces: FUTURE });

    cleanup();
    await open(`${KEY_LINK.replace("days=7", "days=30")}&balance=2`);

    expect(steps()[1].textContent).toContain("Authorized · update requested");
    expect(screen.queryByText("Console setup complete")).toBeNull();
    expect(screen.getByRole("button", { name: "Update session key" }).className).toContain("button--primary");
  });

  it("refreshes the key's on-chain expiry before Grant issuance when updated in the same visit", async () => {
    let resolveRefetch!: () => void;
    refetchGrant.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveRefetch = resolve;
        }),
    );
    state.grants = [
      { status: "success", result: FUTURE },
      { status: "success", result: FUTURE },
    ];
    const link = `${KEY_LINK}&pubkey=${PUBKEY}&pubkeysig=0x${"cd".repeat(65)}&node=groupKey`;
    const { rerender } = await open(link);
    expect(dialogs.groupKey.at(-1)?.expires).toBe(FUTURE);
    expect(dialogs.groupKey.at(-1)?.checkingKey).toBe(false);

    // Step 2 confirms an in-place extension: Step 3 holds while refetchGrant runs.
    const onConfirmed = dialogs.createKey.at(-1)?.onConfirmed as (signer: string) => void;
    await act(async () => onConfirmed(KEY));
    expect(refetchGrant).toHaveBeenCalledTimes(1);
    expect(dialogs.groupKey.at(-1)?.checkingKey).toBe(true);

    // Once refetchGrant settles with the extended expiry, Step 3 inherits it.
    const extended = FUTURE + 30n * 86_400n;
    state.grants = [
      { status: "success", result: extended },
      { status: "success", result: extended },
    ];
    await act(async () => {
      resolveRefetch();
    });
    await rerender();
    expect(dialogs.groupKey.at(-1)?.checkingKey).toBe(false);
    expect(dialogs.groupKey.at(-1)?.keyRefreshFailed).toBe(false);
    expect(dialogs.groupKey.at(-1)?.expires).toBe(extended);
  });

  it("keeps Grant issuance blocked with retry when the post-login expiry refresh fails or is unreadable", async () => {
    state.grants = [
      { status: "success", result: FUTURE },
      { status: "success", result: FUTURE },
    ];
    refetchGrant.mockResolvedValueOnce({ isError: true, data: state.grants });
    const link = `${KEY_LINK}&pubkey=${PUBKEY}&pubkeysig=0x${"cd".repeat(65)}&node=groupKey`;
    await open(link);

    const onConfirmed = dialogs.createKey.at(-1)?.onConfirmed as (signer: string) => void;
    await act(async () => onConfirmed(KEY));
    expect(dialogs.groupKey.at(-1)?.checkingKey).toBe(false);
    expect(dialogs.groupKey.at(-1)?.keyRefreshFailed).toBe(true);

    // Retrying with an unreadable multicall item stays blocked.
    refetchGrant.mockResolvedValueOnce({
      isError: false,
      data: [{ status: "failure" }, { status: "success", result: FUTURE }],
    });
    const retry = dialogs.groupKey.at(-1)?.onRetryKeyRefresh as () => void;
    await act(async () => retry());
    expect(dialogs.groupKey.at(-1)?.keyRefreshFailed).toBe(true);

    // Retrying with a readable result unblocks Grant issuance.
    const shortened = FUTURE - 3_600n;
    state.grants = [
      { status: "success", result: shortened },
      { status: "success", result: shortened },
    ];
    refetchGrant.mockResolvedValueOnce({ isError: false, data: state.grants });
    const retryAgain = dialogs.groupKey.at(-1)?.onRetryKeyRefresh as () => void;
    await act(async () => retryAgain());
    expect(dialogs.groupKey.at(-1)?.keyRefreshFailed).toBe(false);
    expect(dialogs.groupKey.at(-1)?.expires).toBe(shortened);
  });

  it("accepts a Grant link without addPieces and lets Step 3 run before scopes are live", async () => {
    state.grants = [{ status: "success", result: 0n }];
    const link = `authorize=${KEY.toLowerCase()}&scopes=createDataSet&days=14&network=mainnet&pubkey=${PUBKEY}&pubkeysig=0x${"cd".repeat(65)}&node=groupKey`;
    await open(link);

    expect(stepTitles()).toEqual([
      "Step 1: Deposit and add Warm Storage",
      "Step 2: Authorize a session key",
      "Step 3: Share encryption access with this key",
    ]);
    expect(dialogs.groupKey.at(-1)).toMatchObject({
      sessionKey: KEY,
      expires: null,
      checkingKey: false,
      defaultDays: 14,
    });
  });

  it("omits the session-key step for a Grant-only link without scopes, and completes once the Grant is issued", async () => {
    state.approved = true;
    state.usdfcFunds = 2n * ONE_USDFC;
    const link = `authorize=${KEY.toLowerCase()}&days=14&network=mainnet&pubkey=${PUBKEY}&pubkeysig=0x${"cd".repeat(65)}&node=groupKey`;
    await open(link);

    expect(stepTitles()).toEqual([
      "Step 1: Deposit and add Warm Storage",
      "Step 2: Share encryption access with this key",
    ]);
    expect(dialogs.groupKey.at(-1)).toMatchObject({
      number: 2,
      sessionKey: KEY,
      expires: null,
      checkingKey: false,
      defaultDays: 14,
    });
    expect(screen.queryByText("Console steps complete — finish in your terminal")).toBeNull();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Issue" })));
    expect(screen.getByText("Console steps complete — finish in your terminal")).toBeTruthy();
  });

  it("approves and deposits in one step when the wallet holds the deposit, filled with the link's amount", async () => {
    state.walletUsdfc = 2n * ONE_USDFC;
    await open("deposit=2&operator=fwss&network=mainnet");

    expect(stepTitles()).toEqual(["Step 1: Deposit and add Warm Storage"]);
    // One transaction: the approval carries the deposit, so neither a separate deposit nor Add funds is offered.
    expect(
      within(steps()[0])
        .queryAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Review approval and 2 USDFC deposit"]);
    fireEvent.click(screen.getByRole("button", { name: "Review approval and 2 USDFC deposit" }));

    expect(screen.getByRole("dialog", { name: "Add a Service" })).toBeTruthy();
    expect(dialogs.addService.at(-1)?.prefill).toEqual({
      token: getChain("mainnet").contracts.usdfc.address,
      operator: getChain("mainnet").contracts.fwss.address,
      amount: "2",
    });
    expect(dialogs.addService.at(-1)?.withoutDeposit).toBe(false);
  });

  it("never offers the approval again once Warm Storage is approved", async () => {
    state.approved = true;
    await open("operator=fwss&network=mainnet");

    expect(steps()[0].textContent).toContain("Approved");
    expect(screen.queryByRole("button", { name: "Review storage approval" })).toBeNull();
  });

  it("opens the usual Add funds flow when the wallet cannot cover the deposit", async () => {
    await open("network=mainnet");

    fireEvent.click(screen.getByRole("button", { name: "Add funds" }));
    expect(openAddFunds).toHaveBeenCalledWith();
    expect(screen.queryByRole("dialog", { name: "Deposit" })).toBeNull();
  });

  it("adds the link's deposit on top of what Filecoin Pay holds, approving in the same step", async () => {
    // 7.342 already in Filecoin Pay does not count against the 2 to add.
    state.usdfcFunds = 7_342n * 10n ** 15n;
    state.walletUsdfc = 5n * ONE_USDFC;
    await open("deposit=2&operator=fwss&network=mainnet");

    fireEvent.click(screen.getByRole("button", { name: "Review approval and 2 USDFC deposit" }));
    expect(dialogs.addService.at(-1)?.prefill).toEqual(expect.objectContaining({ amount: "2" }));
    expect(dialogs.addService.at(-1)?.withoutDeposit).toBe(false);
  });

  it("approves alone and offers Add funds when the wallet holds less than the deposit, whatever Filecoin Pay holds", async () => {
    // 5 in the wallet, 7.342 in Filecoin Pay, 10 to add.
    state.usdfcFunds = 7_342n * 10n ** 15n;
    state.walletUsdfc = 5n * ONE_USDFC;
    await open("deposit=10&operator=fwss&network=mainnet");

    expect(stepTitles()).toEqual(["Step 1: Deposit and add Warm Storage"]);
    expect(within(steps()[0]).getByRole("button", { name: "Add funds" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review storage approval" }));
    expect(dialogs.addService.at(-1)?.withoutDeposit).toBe(true);
  });

  it("checks a link's balance against what is available, and deposits the gap", async () => {
    state.approved = true;
    state.usdfcFunds = 7_342n * 10n ** 15n;
    state.walletUsdfc = 20n * ONE_USDFC;
    await open("deposit=10&balance=17.342&network=mainnet");

    expect(stepTitles()).toEqual(["Step 1: Deposit and add Warm Storage"]);
    fireEvent.click(screen.getByRole("button", { name: "Review 10 USDFC deposit" }));
    const props = dialogs.deposit.at(-1);
    expect({ amount: props?.initialAmount, token: props?.initialTokenAddress }).toEqual({
      amount: "10",
      token: getChain("mainnet").contracts.usdfc.address,
    });
    expect(openAddFunds).not.toHaveBeenCalled();

    cleanup();
    state.usdfcFunds = 17_342n * 10n ** 15n;
    await open("deposit=10&balance=17.342&network=mainnet");
    expect(steps()[0].textContent).toContain("17.342 USDFC available");
    expect(screen.getByText("Console setup complete")).toBeTruthy();
  });

  it("without a balance, is done once this tab sees the deposit go in, and keeps that across a reload", async () => {
    state.approved = true;
    state.usdfcFunds = 7n * ONE_USDFC;
    state.walletUsdfc = 20n * ONE_USDFC;
    const { rerender } = await open("deposit=2&network=mainnet");
    expect(screen.getByRole("button", { name: "Review 2 USDFC deposit" })).toBeTruthy();

    state.usdfcFunds = 9n * ONE_USDFC;
    await rerender();
    expect(screen.queryByRole("button", { name: /USDFC deposit$/ })).toBeNull();
    expect(screen.getByText("Console setup complete")).toBeTruthy();

    // A reload in this tab remembers where it started.
    cleanup();
    await open("deposit=2&network=mainnet");
    expect(screen.getByText("Console setup complete")).toBeTruthy();

    // Another tab starts from what is there now, so it asks again.
    cleanup();
    window.sessionStorage.clear();
    await open("deposit=2&network=mainnet");
    expect(screen.getByRole("button", { name: "Review 2 USDFC deposit" })).toBeTruthy();
  });

  it("says setup is complete only once every requested step is done", async () => {
    state.approved = true;
    state.grants = [
      { status: "success", result: FUTURE },
      { status: "success", result: FUTURE },
    ];
    state.usdfcFunds = ONE_USDFC;
    await open(`${KEY_LINK}&balance=2`);
    expect(screen.queryByText("Console setup complete")).toBeNull();

    cleanup();
    state.usdfcFunds = 2n * ONE_USDFC;
    await open(`${KEY_LINK}&balance=2`);
    expect(screen.getByText("Console setup complete")).toBeTruthy();
  });

  it("asks for funds too when the link does not say, but not for an approval-only link", async () => {
    state.approved = true;
    state.walletUsdfc = ONE_USDFC;
    await open("network=mainnet");
    expect(stepTitles()).toEqual(["Step 1: Deposit and add Warm Storage"]);
    expect(steps()[0].textContent).toContain("USDFC available");
    expect(screen.queryByText("Console setup complete")).toBeNull();

    cleanup();
    await open("operator=fwss&network=mainnet");
    expect(stepTitles()).toEqual(["Step 1: Deposit and add Warm Storage"]);
    expect(steps()[0].textContent).not.toContain("USDFC available");
    expect(screen.getByText("Console setup complete")).toBeTruthy();
  });

  it("keeps the deposit in the approval for a link without an amount, leaving it for the owner to type", async () => {
    state.walletUsdfc = ONE_USDFC;
    await open("network=mainnet");

    expect(screen.queryByRole("button", { name: "Review storage approval" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review approval and deposit" }));
    expect(dialogs.addService.at(-1)?.prefill).toEqual(expect.objectContaining({ amount: "" }));
    expect(dialogs.addService.at(-1)?.withoutDeposit).toBe(false);
  });

  it("counts the funds as done once Add funds fills Filecoin Pay, keeping the order", async () => {
    const { rerender } = await open("deposit=2&operator=fwss&network=mainnet");
    expect(within(steps()[0]).getByRole("button", { name: "Add funds" })).toBeTruthy();

    // The card or swap route deposited straight into Filecoin Pay.
    state.usdfcFunds = 2n * ONE_USDFC;
    await rerender();

    expect(stepTitles()).toEqual(["Step 1: Deposit and add Warm Storage"]);
    expect(within(steps()[0]).queryByRole("button", { name: "Add funds" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review storage approval" }));
    expect(dialogs.addService.at(-1)?.withoutDeposit).toBe(true);
  });

  it("keeps an approval it has read when a later read fails, rather than offering it again", async () => {
    state.approved = true;
    state.approvalRefetchFailed = true;
    await open("operator=fwss&network=mainnet");

    expect(steps()[0].textContent).toContain("Approved");
    expect(screen.queryByRole("button", { name: "Review storage approval" })).toBeNull();
  });

  it("does not count an earlier request's deposit for a new key asking the same amount in this tab", async () => {
    state.approved = true;
    state.usdfcFunds = 7n * ONE_USDFC;
    state.walletUsdfc = 20n * ONE_USDFC;
    const first = `${KEY_LINK}&deposit=2`;
    const { rerender } = await open(first);
    state.usdfcFunds = 9n * ONE_USDFC;
    await rerender();
    expect(screen.queryByRole("button", { name: /USDFC deposit$/ })).toBeNull();

    cleanup();
    const otherKey = getAddress("0x00000000000000000000000000000000000000bb");
    await open(`${KEY_LINK.replace(KEY.toLowerCase(), otherKey.toLowerCase())}&deposit=2`);
    expect(screen.getByRole("button", { name: "Review 2 USDFC deposit" })).toBeTruthy();
  });

  it("stays complete for this visit once the balance is reached, as lockup draws it down", async () => {
    state.approved = true;
    state.usdfcFunds = 2n * ONE_USDFC;
    const { rerender } = await open("balance=2&network=mainnet");
    expect(screen.getByText("Console setup complete")).toBeTruthy();

    state.usdfcFunds = 2n * ONE_USDFC - 10n ** 15n;
    await rerender();
    expect(screen.getByText("Console setup complete")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /USDFC deposit$/ })).toBeNull();
  });

  it("follows the balance once a read that failed answers, without changing the steps", async () => {
    state.approved = true;
    state.fundsUnreadable = true;
    const { rerender } = await open("balance=2&network=mainnet");
    expect(steps()[0].textContent).toContain(
      "Could not check the available balance. Check it before depositing again.",
    );
    expect(within(steps()[0]).getByRole("button", { name: "Add funds" })).toBeTruthy();

    state.fundsUnreadable = false;
    state.usdfcFunds = 2n * ONE_USDFC;
    await rerender();
    expect(stepTitles()).toEqual(["Step 1: Deposit and add Warm Storage"]);
    expect(within(steps()[0]).queryByRole("button")).toBeNull();
    expect(screen.getByText("Console setup complete")).toBeTruthy();
  });

  it("keeps the Deposit dialog mounted from before the approval until after the deposit lands", async () => {
    state.walletUsdfc = 5n * ONE_USDFC;
    const { rerender } = await open("deposit=2&network=mainnet");
    expect(dialogs.deposit.length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Review 2 USDFC deposit" })).toBeNull();

    // Approved with no deposit: the deposit is offered on its own.
    state.approved = true;
    await rerender();
    expect(screen.getByRole("button", { name: "Review 2 USDFC deposit" })).toBeTruthy();

    // The deposit lands; the dialog that sent it is still rendered.
    state.usdfcFunds = 2n * ONE_USDFC;
    const rendered = dialogs.deposit.length;
    await rerender();
    expect(screen.queryByRole("button", { name: "Review 2 USDFC deposit" })).toBeNull();
    expect(dialogs.deposit.length).toBeGreaterThan(rendered);
  });

  it("offers no deposit for a deposit link until it has read where the balance started", async () => {
    state.approved = true;
    state.walletUsdfc = 20n * ONE_USDFC;
    state.fundsUnreadable = true;
    const { rerender } = await open("deposit=2&network=mainnet");
    expect(steps()[0].textContent).toContain(
      "Could not check the available balance. Check it before depositing again.",
    );
    expect(within(steps()[0]).queryByRole("button")).toBeNull();

    // The read recovers: the deposit is measured from here.
    state.fundsUnreadable = false;
    state.usdfcFunds = 7n * ONE_USDFC;
    await rerender();
    expect(screen.getByRole("button", { name: "Review 2 USDFC deposit" })).toBeTruthy();
  });

  it("starts again when the page moves to another setup link without unmounting", async () => {
    state.approved = true;
    state.usdfcFunds = 2n * ONE_USDFC;
    state.walletUsdfc = 20n * ONE_USDFC;
    let result!: ReturnType<typeof render>;
    await act(async () => {
      result = render(<SetupSection query='balance=2&network=mainnet' />);
    });
    expect(screen.getByText("Console setup complete")).toBeTruthy();

    await act(async () => result.rerender(<SetupSection query='balance=10&network=mainnet' />));
    expect(screen.queryByText("Console setup complete")).toBeNull();
    expect(screen.getByRole("button", { name: "Review 8 USDFC deposit" })).toBeTruthy();
  });

  it("counts an approval and its deposit as soon as the chain shows them, offering no second deposit", async () => {
    state.walletUsdfc = 5n * ONE_USDFC;
    const { rerender } = await open("deposit=2&operator=fwss&network=mainnet");
    expect(screen.getByRole("button", { name: "Review approval and 2 USDFC deposit" })).toBeTruthy();

    // The receipt lands: approval and deposit in the same read, whatever the subgraph has indexed.
    state.approved = true;
    state.usdfcFunds = 2n * ONE_USDFC;
    state.walletUsdfc = 3n * ONE_USDFC;
    await rerender();
    expect(screen.queryByRole("button", { name: /USDFC deposit$/ })).toBeNull();
    expect(screen.getByText("Console setup complete")).toBeTruthy();
  });

  it("offers no approval for a deposit link until it has read the balance, so a quick click cannot approve alone", async () => {
    state.fundsPending = true;
    state.walletUsdfc = 5n * ONE_USDFC;
    const { rerender } = await open("deposit=2&operator=fwss&network=mainnet");
    const checking = screen.getByRole<HTMLButtonElement>("button", { name: "Checking balance…" });
    expect(checking.disabled).toBe(true);
    fireEvent.click(checking);
    expect(screen.queryByRole("dialog", { name: "Add a Service" })).toBeNull();

    // The reads answer with the deposit in the wallet: approving carries it.
    state.fundsPending = false;
    await rerender();
    const approve = screen.getByRole<HTMLButtonElement>("button", { name: "Review approval and 2 USDFC deposit" });
    expect(approve.disabled).toBe(false);
  });

  it("offers a Retry, not an approval, when the approval could not be read", async () => {
    state.approvalUnreadable = true;
    state.walletUsdfc = 5n * ONE_USDFC;
    await open("deposit=2&operator=fwss&network=mainnet");

    expect(steps()[0].textContent).toContain("Could not read the approval");
    // Only the Retry is offered: no approval, no deposit, no Add funds, until the read answers.
    expect(
      within(steps()[0])
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Retry"]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetchApproval).toHaveBeenCalledTimes(1);
  });

  it("names the key's details as the New session key dialog does, marking destructive scopes", async () => {
    await open(KEY_LINK.replace("createDataSet,addPieces", "addPieces,schedulePieceRemovals"));

    const details = within(steps()[1]);
    expect(details.getAllByRole("term").map((term) => term.textContent)).toEqual([
      "Session key",
      "Name",
      "Scopes",
      "Expiration",
    ]);
    expect(
      within(details.getAllByRole("definition")[2])
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Add pieces", "Schedule piece removalsCan remove stored data"]);
  });

  it("says a one-day key expires after 1 day", async () => {
    await open(KEY_LINK.replace("days=7", "days=1"));

    expect(steps()[1].textContent).toContain("1 day from submission");
  });

  describe("a link asking for unlimited approval", () => {
    const LIMITS: [bigint, bigint, bigint] = [10n ** 18n, 5n * 10n ** 18n, 2_880n];

    it("keeps the owner's limits as approved when the link does not ask", async () => {
      state.approved = true;
      state.limits = LIMITS;
      await open("operator=fwss&network=mainnet");

      expect(steps()[0].textContent).toContain("Approved");
      expect(screen.queryByRole("button", { name: "Review removal of limits" })).toBeNull();
      expect(screen.getByText("Console setup complete")).toBeTruthy();
    });

    it("shows the owner's limits beside what the tool needs, and is not done", async () => {
      state.approved = true;
      state.limits = LIMITS;
      await open("operator=fwss&network=mainnet&approval=unlimited");

      const rows = within(steps()[0])
        .getAllByRole("row")
        .map((row) => row.textContent);
      expect(rows).toEqual([
        "LimitCurrentRequested",
        "Maximum storage charge rate1.000 USDFC per epoch (too low)Unlimited",
        "Maximum funds reserved for storage5.000 USDFC (too low)Unlimited",
        "Maximum reservation period1 day (too low)At least 30 days",
      ]);
      expect(steps()[0].textContent).toContain("Approved with limits");
      expect(screen.queryByText("Console setup complete")).toBeNull();
    });

    it("lifts every limit after the owner confirms, keeping it on Warm Storage and USDFC", async () => {
      state.approved = true;
      state.limits = LIMITS;
      await open("operator=fwss&network=mainnet&approval=unlimited");

      fireEvent.click(screen.getByRole("button", { name: "Review removal of limits" }));
      expect(execute).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Remove limits" }));
      });

      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute.mock.calls[0][0].functionName).toBe("setOperatorApproval");
      expect(execute.mock.calls[0][0].args).toEqual([
        getChain("mainnet").contracts.usdfc.address,
        getChain("mainnet").contracts.fwss.address,
        true,
        maxUint256,
        maxUint256,
        86_400n,
      ]);
    });

    it("counts an unlimited approval as done", async () => {
      state.approved = true;
      await open("operator=fwss&network=mainnet&approval=unlimited");

      expect(steps()[0].textContent).toContain("Approved");
      expect(screen.queryByRole("button", { name: "Review removal of limits" })).toBeNull();
      expect(screen.getByText("Console setup complete")).toBeTruthy();
    });

    it("still offers Add a Service when nothing is approved yet", async () => {
      await open("operator=fwss&network=mainnet&approval=unlimited");

      expect(screen.getByRole("button", { name: "Review storage approval" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Review removal of limits" })).toBeNull();
    });
  });
});
