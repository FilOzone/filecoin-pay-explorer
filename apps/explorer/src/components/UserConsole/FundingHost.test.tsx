// @vitest-environment jsdom
import { act as actDom, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FundingLaunchProvider, useFundingLaunch } from "@/components/UserConsole/providers/FundingLaunchContext";
import { TopUpActivityProvider } from "@/components/UserConsole/providers/TopUpActivityContext";
import { FundingHost } from "./FundingHost";
import type { AddFundsMethod } from "./FundsSection/components";
import type { SquidDepositInitialSource } from "./FundsSection/components/DirectSquidDepositDialog";
import { saveApplePayOrder } from "./FundsSection/data/apple-pay-order";

const wallet = vi.hoisted(() => ({
  address: "0xABCDEF0000000000000000000000000000000001" as string | undefined,
  chainId: 314 as number | undefined,
}));
const dialogs = vi.hoisted(() => ({
  accountId: "",
  applePay: undefined as { isPending: boolean } | undefined,
  onApplePayPurchased: undefined as ((amount: bigint) => void) | undefined,
  onSelect: undefined as ((method: AddFundsMethod) => void) | undefined,
  onSquidOpenChange: undefined as ((open: boolean) => void) | undefined,
  squidInitialSource: undefined as { amount: bigint; chainId: number; decimals: number; token: string } | undefined,
  squidOpen: false,
}));
const card = vi.hoisted(() => ({
  buyWithCard: vi.fn(),
  canStartOver: false,
  isBusy: false,
  onPurchased: undefined as ((amount: bigint) => void) | undefined,
  statusMessage: null as string | null,
}));

const trackAddFundsMethod = vi.hoisted(() => vi.fn());
const trackCardUsdcLanded = vi.hoisted(() => vi.fn());

const privy = vi.hoisted(() => ({ wallets: [] as { address: string; walletClientType: string }[] }));
const invalidateSourceBalanceQueries = vi.hoisted(() => vi.fn());

vi.mock("@privy-io/react-auth", () => ({ useWallets: () => privy }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("@/utils/query-invalidation", () => ({ invalidateSourceBalanceQueries }));
vi.mock("wagmi", () => ({ useConnection: () => wallet }));
vi.mock("@/utils/funnel-analytics", () => ({ trackAddFundsMethod, trackCardUsdcLanded }));
vi.mock("@/hooks/useAccountDetails", () => ({
  CONSOLE_TOKEN_PAGE_SIZE: 100,
  useAccountTokens: () => ({ data: { userTokens: [{ id: "token-1" }] } }),
}));
vi.mock("./FundsSection/components", () => ({
  AddFundsDialog: ({
    applePay,
    onSelect,
    open,
  }: {
    applePay?: { isPending: boolean };
    onSelect: (method: AddFundsMethod) => void;
    open: boolean;
  }) => {
    dialogs.applePay = applePay;
    dialogs.onSelect = onSelect;
    return <div data-picker-open={open} />;
  },
  ApplePayDialog: ({ onPurchased }: { onPurchased: (amount: bigint) => void }) => {
    dialogs.onApplePayPurchased = onPurchased;
    return <div>Apple Pay checkout</div>;
  },
}));
vi.mock("./FundsSection/hooks/useCardPurchase", () => ({
  CARD_CHAIN_ID: 8453,
  CARD_USDC: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
  CARD_USDC_DECIMALS: 6,
  useCardPurchase: ({ onPurchased }: { onPurchased: (amount: bigint) => void }) => {
    card.onPurchased = onPurchased;
    return card;
  },
}));
vi.mock("./DepositDialog", () => ({
  DepositDialog: ({
    depositToken,
    onOpenChange,
    open,
    tokens,
  }: {
    depositToken: { id: string } | null;
    onOpenChange: (open: boolean) => void;
    open: boolean;
    tokens: unknown[];
  }) => (
    <button
      data-deposit-open={open}
      data-seed={depositToken?.id ?? ""}
      data-token-count={tokens.length}
      onClick={() => onOpenChange(false)}
      type='button'
    />
  ),
}));
vi.mock("./FundsSection/components/DirectSquidDepositDialog", () => ({
  DirectSquidDepositDialog: ({
    accountId,
    initialSource,
    onOpenChange,
    open,
  }: {
    accountId: string;
    initialSource?: SquidDepositInitialSource;
    onOpenChange: (open: boolean) => void;
    open: boolean;
  }) => {
    dialogs.accountId = accountId;
    dialogs.squidInitialSource = initialSource;
    dialogs.squidOpen = open;
    dialogs.onSquidOpenChange = onOpenChange;
    return <div data-account-id={accountId} data-squid-open={open} />;
  },
}));

function Launcher() {
  const { openAddFunds, openSquid } = useFundingLaunch();
  return (
    <>
      <button aria-label='Open Add funds' data-open onClick={() => openAddFunds()} type='button' />
      <button data-open-seeded onClick={() => openAddFunds({ id: "token-1" } as never)} type='button' />
      <button data-open-squid onClick={openSquid} type='button' />
    </>
  );
}

async function renderHost() {
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      <TopUpActivityProvider>
        <FundingLaunchProvider>
          <Launcher />
          <FundingHost />
        </FundingLaunchProvider>
      </TopUpActivityProvider>,
    );
  });
  return renderer;
}

async function rerenderHost(renderer: ReturnType<typeof create>) {
  await act(async () => {
    renderer.update(
      <TopUpActivityProvider>
        <FundingLaunchProvider>
          <Launcher />
          <FundingHost />
        </FundingLaunchProvider>
      </TopUpActivityProvider>,
    );
  });
}

const find = (renderer: ReturnType<typeof create>, prop: string) =>
  renderer.root.find((node) => typeof node.type === "string" && prop in node.props);

beforeEach(() => {
  wallet.address = "0xABCDEF0000000000000000000000000000000001";
  wallet.chainId = 314;
  dialogs.accountId = "";
  dialogs.squidOpen = false;
  dialogs.squidInitialSource = undefined;
  card.buyWithCard.mockClear();
  card.canStartOver = false;
  trackAddFundsMethod.mockClear();
  trackCardUsdcLanded.mockClear();
  dialogs.onSquidOpenChange = undefined;
  dialogs.applePay = undefined;
  privy.wallets = [];
  vi.unstubAllEnvs();
});

describe("FundingHost", () => {
  it("routes mainnet funding to a direct deposit or direct Squid deposit", async () => {
    const renderer = await renderHost();
    expect(dialogs.accountId).toBe("0xabcdef0000000000000000000000000000000001");

    act(() => renderer.root.findByProps({ "data-open-seeded": true }).props.onClick());
    expect(find(renderer, "data-picker-open").props["data-picker-open"]).toBe(true);
    act(() => dialogs.onSelect?.("deposit"));
    expect(find(renderer, "data-deposit-open").props).toMatchObject({
      "data-deposit-open": true,
      "data-seed": "token-1",
      "data-token-count": 1,
    });
    act(() => find(renderer, "data-deposit-open").props.onClick());
    act(() => renderer.root.findByProps({ "data-open": true }).props.onClick());
    act(() => dialogs.onSelect?.("squid"));
    expect(dialogs.squidOpen).toBe(true);
  });

  it("keeps the picker open while Privy starts a card purchase", async () => {
    const renderer = await renderHost();
    act(() => renderer.root.findByProps({ "data-open": true }).props.onClick());
    act(() => dialogs.onSelect?.("card"));

    expect(card.buyWithCard).toHaveBeenCalledOnce();
    expect(find(renderer, "data-picker-open").props["data-picker-open"]).toBe(true);

    act(() => card.onPurchased?.(12_500_000n));
    expect(dialogs.squidOpen).toBe(true);
    expect(dialogs.squidInitialSource).toEqual({
      amount: 12_500_000n,
      chainId: 8453,
      decimals: 6,
      token: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    });
  });

  it("opens Squid directly and closes it on cancellation", async () => {
    const renderer = await renderHost();
    act(() => renderer.root.findByProps({ "data-open-squid": true }).props.onClick());
    expect(dialogs.squidOpen).toBe(true);

    act(() => dialogs.onSquidOpenChange?.(false));
    expect(dialogs.squidOpen).toBe(false);
  });

  it("keeps Squid open across its intentional source-chain switch", async () => {
    const renderer = await renderHost();
    act(() => renderer.root.findByProps({ "data-open-squid": true }).props.onClick());

    wallet.chainId = 8453;
    await rerenderHost(renderer);

    expect(dialogs.squidOpen).toBe(true);
  });

  it("closes Squid when the connected account changes", async () => {
    const renderer = await renderHost();
    act(() => renderer.root.findByProps({ "data-open-squid": true }).props.onClick());

    wallet.address = "0xABCDEF0000000000000000000000000000000002";
    await rerenderHost(renderer);

    expect(dialogs.squidOpen).toBe(false);
  });

  it("opens direct deposit without a one-choice picker on Calibration", async () => {
    wallet.chainId = 314159;
    const renderer = await renderHost();
    expect(renderer.root.findAll((node) => node.type === "div" && "data-picker-open" in node.props)).toHaveLength(0);
    act(() => renderer.root.findByProps({ "data-open": true }).props.onClick());
    expect(find(renderer, "data-deposit-open").props["data-deposit-open"]).toBe(true);
  });

  it("keeps direct Squid funding open while switching to its source chain", async () => {
    const renderer = await renderHost();
    act(() => renderer.root.findByProps({ "data-open": true }).props.onClick());
    act(() => dialogs.onSelect?.("squid"));
    expect(dialogs.squidOpen).toBe(true);

    wallet.chainId = 8453;
    await rerenderHost(renderer);

    expect(dialogs.squidOpen).toBe(true);
    expect(renderer.root.findAll((node) => node.type === "div" && "data-picker-open" in node.props)).toHaveLength(0);
    expect(renderer.root.findAll((node) => node.type === "button" && "data-deposit-open" in node.props)).toHaveLength(
      0,
    );
  });

  it("closes and resets a direct deposit when the Filecoin network changes", async () => {
    const renderer = await renderHost();
    act(() => renderer.root.findByProps({ "data-open-seeded": true }).props.onClick());
    act(() => dialogs.onSelect?.("deposit"));
    expect(find(renderer, "data-deposit-open").props["data-deposit-open"]).toBe(true);

    wallet.chainId = 314159;
    await rerenderHost(renderer);

    expect(find(renderer, "data-deposit-open").props["data-deposit-open"]).toBe(false);
  });

  it("renders no dialog tree without a connected address", async () => {
    wallet.address = undefined;
    const renderer = await renderHost();
    expect(renderer.root.findAll((node) => node.type === "div" && "data-squid-open" in node.props)).toHaveLength(0);
  });
});

describe("FundingHost funnel events", () => {
  afterEach(cleanup);

  const renderDom = () =>
    render(
      <TopUpActivityProvider>
        <FundingLaunchProvider>
          <Launcher />
          <FundingHost />
        </FundingLaunchProvider>
      </TopUpActivityProvider>,
    );

  it("reports each method chosen, but not a check on a pending card purchase", () => {
    renderDom();
    const choose = (method: "card" | "deposit" | "squid") => {
      fireEvent.click(screen.getByRole("button", { name: "Open Add funds" }));
      actDom(() => dialogs.onSelect?.(method));
    };
    choose("deposit");
    choose("squid");
    choose("card");
    card.canStartOver = true;
    choose("card");
    choose("deposit");

    expect(trackAddFundsMethod.mock.calls).toEqual([["deposit"], ["squid"], ["card"], ["deposit"]]);
    expect(card.buyWithCard).toHaveBeenCalledTimes(2);
  });

  it("reports card-bought USDC when it lands", () => {
    renderDom();
    actDom(() => card.onPurchased?.(12_500_000n));

    expect(trackCardUsdcLanded).toHaveBeenCalledOnce();
  });
});

describe("FundingHost Apple Pay", () => {
  const EMBEDDED = { address: "0xABCDEF0000000000000000000000000000000001", walletClientType: "privy" };

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  const openPicker = () => {
    render(
      <TopUpActivityProvider>
        <FundingLaunchProvider>
          <Launcher />
          <FundingHost />
        </FundingLaunchProvider>
      </TopUpActivityProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open Add funds" }));
  };

  it.each([
    ["an embedded wallet in sandbox mode", "sandbox", EMBEDDED, { isPending: false }],
    ["an embedded wallet in live mode", "live", EMBEDDED, { isPending: false }],
    ["an embedded wallet with Apple Pay off", "", EMBEDDED, undefined],
    ["a connected extension", "live", { ...EMBEDDED, walletClientType: "metamask" }, undefined],
  ])("offers it as expected to %s", (_name, mode, connected, expected) => {
    vi.stubEnv("NEXT_PUBLIC_COINBASE_APPLE_PAY", mode);
    privy.wallets = [connected];
    openPicker();
    expect(dialogs.applePay).toEqual(expected);
  });

  it("hands the purchased USDC to the Squid deposit", () => {
    vi.stubEnv("NEXT_PUBLIC_COINBASE_APPLE_PAY", "live");
    privy.wallets = [EMBEDDED];
    openPicker();
    actDom(() => dialogs.onSelect?.("apple-pay"));
    expect(screen.getByText("Apple Pay checkout")).toBeDefined();

    actDom(() => dialogs.onApplePayPurchased?.(19_600_000n));

    expect(screen.queryByText("Apple Pay checkout")).toBeNull();
    expect(dialogs.squidOpen).toBe(true);
    expect(dialogs.squidInitialSource).toEqual({
      amount: 19_600_000n,
      chainId: 8453,
      decimals: 6,
      token: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    });
    expect(trackAddFundsMethod.mock.calls).toEqual([["apple-pay"]]);
    expect(trackCardUsdcLanded).toHaveBeenCalledOnce();
  });

  it("reopens an unfinished purchase without reporting the method again", () => {
    vi.stubEnv("NEXT_PUBLIC_COINBASE_APPLE_PAY", "live");
    privy.wallets = [EMBEDDED];
    saveApplePayOrder(EMBEDDED.address, {
      approved: true,
      feeTotal: "0.40",
      orderId: "order",
      paymentTotal: "20.00",
      paymentUrl: "https://pay.coinbase.com/order",
      purchaseAmount: "19.6",
    });
    openPicker();
    expect(dialogs.applePay).toEqual({ isPending: true });
    actDom(() => dialogs.onSelect?.("apple-pay"));

    expect(screen.getByText("Apple Pay checkout")).toBeDefined();
    expect(trackAddFundsMethod).not.toHaveBeenCalled();
  });
});
