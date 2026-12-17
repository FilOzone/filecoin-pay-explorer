// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mainnet } from "@/constants/chains";
import TopAccounts from "./index";

const AXL_USDC = "0xEB466342C4d449BC9f53A865D5Cb90586f405215";

const network = vi.hoisted(() => ({ current: "mainnet" }));
const useAccountsLeaderboard = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/useNetwork", () => ({
  default: () => ({ network: network.current, setNetwork: vi.fn(), subgraphUrl: "" }),
}));
vi.mock("@/hooks/useAccountsLeaderboard", () => ({ default: useAccountsLeaderboard }));
vi.mock("@/components/shared", () => ({
  NetworkLink: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  StyledLink: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock("./components/TopEarnersTable", () => ({
  default: ({ symbol }: { symbol: string }) => <div>{symbol} earned</div>,
}));
vi.mock("./components/TopSpendersTable", () => ({
  default: ({ symbol }: { symbol: string }) => <div>{symbol} spent</div>,
}));

const row = { account: { address: "0x1" }, token: { symbol: "", decimals: "6" } };
const loaded = (rows: unknown[]) => ({
  data: { topEarners: rows, topSpenders: rows },
  isLoading: false,
  isError: false,
  error: null,
  isRefetching: false,
  refetch: vi.fn(),
});

// Radix activates a tab on mouse down, not click.
const select = (symbol: string) => fireEvent.mouseDown(screen.getByRole("tab", { name: symbol }), { button: 0 });

afterEach(() => {
  cleanup();
  useAccountsLeaderboard.mockReset();
  network.current = "mainnet";
});

describe("TopAccounts", () => {
  it("shows the USDFC leaderboard first", () => {
    useAccountsLeaderboard.mockReturnValue(loaded([row]));
    render(<TopAccounts />);

    expect(useAccountsLeaderboard).toHaveBeenLastCalledWith(10, mainnet.contracts.usdfc.address);
    expect(screen.getByRole("tab", { name: "USDFC" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("USDFC spent")).toBeTruthy();
    expect(screen.getByText("USDFC earned")).toBeTruthy();
    expect(screen.getByRole("tabpanel", { name: "USDFC" })).toBeTruthy();
  });

  it("switches the leaderboard to axlUSDC", () => {
    useAccountsLeaderboard.mockReturnValue(loaded([row]));
    render(<TopAccounts />);

    select("axlUSDC");

    expect(useAccountsLeaderboard).toHaveBeenLastCalledWith(10, AXL_USDC);
    expect(screen.getByRole("tab", { name: "axlUSDC" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("axlUSDC spent")).toBeTruthy();
    expect(screen.getByText("axlUSDC earned")).toBeTruthy();
  });

  it("shows the empty state for a token nobody has used", () => {
    useAccountsLeaderboard.mockReturnValue(loaded([]));
    render(<TopAccounts />);

    expect(screen.getByText("No accounts found")).toBeTruthy();
  });

  it("has no toggle or tab panel on a network with one payment token", () => {
    network.current = "calibration";
    useAccountsLeaderboard.mockReturnValue(loaded([row]));
    render(<TopAccounts />);

    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(screen.getByText("USDFC spent")).toBeTruthy();
  });
});
