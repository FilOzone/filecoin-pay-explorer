import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionKeyRecord } from "@/utils/sessionKeys";
import { type SessionKeyWithStatus, useSessionKeys } from "./useSessionKeys";

const ACCOUNT = "0xF39FD6e51aad88F6F4ce6aB8827279cffFb92266" as const;
const OTHER_ACCOUNT = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as const;
const SIGNER_A = "0x8ba1f109551bD432803012645Ac136ddd64DBA72" as const;
const SIGNER_B = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as const;
const STORAGE_KEY = `fp-session-keys:calibration:${ACCOUNT.toLowerCase()}`;
const OTHER_STORAGE_KEY = `fp-session-keys:calibration:${OTHER_ACCOUNT.toLowerCase()}`;
const IDENTITY = { network: "calibration", account: ACCOUNT } as const;

// One entry per record scope, in record order, the shape useReadContracts returns.
const chain = vi.hoisted(() => ({ reads: undefined as { status: "success"; result: bigint }[] | undefined }));

vi.mock("wagmi", () => ({
  useReadContracts: () => ({ data: chain.reads, refetch: vi.fn() }),
}));

type Hook = ReturnType<typeof useSessionKeys>;
const Probe = ({ account, onRender }: { account: `0x${string}`; onRender: (hook: Hook) => void }) => {
  onRender(useSessionKeys("calibration", account));
  return null;
};

const mounted: ReturnType<typeof create>[] = [];

function mount() {
  let latest: Hook | undefined;
  const onRender = (hook: Hook) => {
    latest = hook;
  };
  act(() => {
    mounted.push(create(<Probe account={ACCOUNT} onRender={onRender} />));
  });
  const hook = () => latest as Hook;
  // Re-renders the same tree for another wallet, the way a wallet switch does.
  const switchAccount = (account: `0x${string}`) => {
    act(() => mounted[mounted.length - 1].update(<Probe account={account} onRender={onRender} />));
  };
  return Object.assign(hook, { switchAccount });
}

const record = (sessionKeyPublic: `0x${string}`, scopes: SessionKeyRecord["scopes"]): SessionKeyRecord => ({
  name: sessionKeyPublic.slice(0, 6),
  sessionKeyPublic,
  scopes,
  createdAt: 1,
});

const statuses = (keys: SessionKeyWithStatus[]) => keys.map((k) => [k.sessionKeyPublic, k.status]);

describe("useSessionKeys", () => {
  const storage = new Map<string, string>();
  const storageListeners = new Set<(event: StorageEvent) => void>();

  beforeEach(() => {
    storage.clear();
    storageListeners.clear();
    chain.reads = undefined;
    const localStorage = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    };
    vi.stubGlobal("window", {
      localStorage,
      addEventListener: (type: string, listener: (event: StorageEvent) => void) => {
        if (type === "storage") storageListeners.add(listener);
      },
      removeEventListener: (type: string, listener: (event: StorageEvent) => void) => {
        if (type === "storage") storageListeners.delete(listener);
      },
      // Looked up per call so fake timers installed later still take over.
      setInterval: (...args: Parameters<typeof setInterval>) => globalThis.setInterval(...args),
      clearInterval: (...args: Parameters<typeof clearInterval>) => globalThis.clearInterval(...args),
    });
  });

  afterEach(() => {
    // Unmount first so the hook's poll interval is cleared before the globals go.
    for (const renderer of mounted.splice(0)) act(() => renderer.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("joins stored records with their reads in record and scope order", () => {
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    storage.set(
      STORAGE_KEY,
      JSON.stringify([record(SIGNER_A, ["createDataSet", "addPieces"]), record(SIGNER_B, ["terminateService"])]),
    );
    chain.reads = [
      { status: "success", result: nowSec + 100n },
      { status: "success", result: 0n },
      { status: "success", result: nowSec - 100n },
    ];
    const hook = mount();
    expect(statuses(hook().keys)).toEqual([
      [SIGNER_A, "active"],
      [SIGNER_B, "expired"],
    ]);
    expect(hook().keys[0].scopeActive).toEqual({ createDataSet: true, addPieces: false });
  });

  it("is unknown before the first read resolves", () => {
    storage.set(STORAGE_KEY, JSON.stringify([record(SIGNER_A, ["addPieces"])]));
    const hook = mount();
    expect(statuses(hook().keys)).toEqual([[SIGNER_A, "unknown"]]);
  });

  it("lets a removeKey captured earlier run against the latest list", () => {
    const hook = mount();
    act(() => hook().addKey(record(SIGNER_A, ["addPieces"]), IDENTITY));
    const removeA = hook().removeKey;
    act(() => hook().addKey(record(SIGNER_B, ["addPieces"]), IDENTITY));
    act(() => removeA(SIGNER_A, IDENTITY));
    expect(hook().keys.map((k) => k.sessionKeyPublic)).toEqual([SIGNER_B]);
    expect(JSON.parse(storage.get(STORAGE_KEY) ?? "[]")).toHaveLength(1);
  });

  it("unions scopes when a known signer is added again", () => {
    const hook = mount();
    act(() => hook().addKey(record(SIGNER_A, ["createDataSet", "addPieces"]), IDENTITY));
    act(() => hook().addKey(record(SIGNER_A, ["terminateService"]), IDENTITY));
    expect(hook().keys).toHaveLength(1);
    expect(hook().keys[0].scopes).toEqual(["createDataSet", "addPieces", "terminateService"]);
  });

  it("updates a known signer's name on rename, and keeps the existing name when a later login has none", () => {
    const hook = mount();
    act(() => hook().addKey({ ...record(SIGNER_A, ["addPieces"]), name: "old-name" }, IDENTITY));
    act(() => hook().addKey({ ...record(SIGNER_A, ["addPieces"]), name: "new-name" }, IDENTITY));
    expect(hook().keys[0].name).toBe("new-name");
    act(() => hook().addKey({ ...record(SIGNER_A, ["addPieces"]), name: "" }, IDENTITY));
    expect(hook().keys[0].name).toBe("new-name");
  });

  it("routes a late addKey to the wallet that submitted it, not the one on screen", () => {
    const hook = mount();
    const addForFirstWallet = hook().addKey;
    hook.switchAccount(OTHER_ACCOUNT);
    expect(hook().keys).toEqual([]);

    act(() => addForFirstWallet(record(SIGNER_A, ["addPieces"]), IDENTITY));

    // Saved under the submitting wallet, invisible to the wallet now on screen.
    expect(JSON.parse(storage.get(STORAGE_KEY) ?? "[]").map((r: SessionKeyRecord) => r.sessionKeyPublic)).toEqual([
      SIGNER_A,
    ]);
    expect(storage.get(OTHER_STORAGE_KEY)).toBeUndefined();
    expect(hook().keys).toEqual([]);

    // Switching back shows it.
    hook.switchAccount(ACCOUNT);
    expect(hook().keys.map((k) => k.sessionKeyPublic)).toEqual([SIGNER_A]);
  });

  it("flips a key to expired when only the clock moves", () => {
    vi.useFakeTimers();
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    storage.set(STORAGE_KEY, JSON.stringify([record(SIGNER_A, ["addPieces"])]));
    chain.reads = [{ status: "success", result: nowSec + 10n }];
    const hook = mount();
    expect(statuses(hook().keys)).toEqual([[SIGNER_A, "active"]]);
    act(() => {
      vi.advanceTimersByTime(31_000);
    });
    expect(statuses(hook().keys)).toEqual([[SIGNER_A, "expired"]]);
  });

  it("reloads the inventory when another tab updates its localStorage key", () => {
    storage.set(STORAGE_KEY, JSON.stringify([{ ...record(SIGNER_A, ["addPieces"]), name: "old-name" }]));
    const hook = mount();
    expect(hook().keys[0].name).toBe("old-name");

    storage.set(STORAGE_KEY, JSON.stringify([{ ...record(SIGNER_A, ["addPieces"]), name: "renamed-in-other-tab" }]));
    // Unrelated storage key does not trigger a reload.
    act(() => {
      for (const listener of storageListeners) {
        listener({ key: OTHER_STORAGE_KEY, storageArea: window.localStorage } as StorageEvent);
      }
    });
    expect(hook().keys[0].name).toBe("old-name");

    // Matching key reloads the updated name without a page reload.
    act(() => {
      for (const listener of storageListeners) {
        listener({ key: STORAGE_KEY, storageArea: window.localStorage } as StorageEvent);
      }
    });
    expect(hook().keys[0].name).toBe("renamed-in-other-tab");
  });
});
