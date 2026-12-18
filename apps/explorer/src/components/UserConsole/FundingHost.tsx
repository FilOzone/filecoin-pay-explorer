"use client";

import { useWallets } from "@privy-io/react-auth";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useConnection } from "wagmi";
import { useFundingLaunch } from "@/components/UserConsole/providers/FundingLaunchContext";
import { useConsoleNetwork } from "@/components/UserConsole/useConsoleNetwork";
import { CONSOLE_TOKEN_PAGE_SIZE, useAccountTokens } from "@/hooks/useAccountDetails";
import { trackAddFundsMethod, trackCardUsdcLanded } from "@/utils/funnel-analytics";
import { toAccountId } from "@/utils/hexUtils";
import { invalidateSourceBalanceQueries } from "@/utils/query-invalidation";
import { isPrivyEmbeddedWallet } from "./console-wallet";
import { DepositDialog } from "./DepositDialog";
import { AddFundsDialog, type AddFundsMethod, ApplePayDialog } from "./FundsSection/components";
import {
  DirectSquidDepositDialog,
  type SquidDepositInitialSource,
} from "./FundsSection/components/DirectSquidDepositDialog";
import { getApplePayMode, loadApplePayOrder } from "./FundsSection/data/apple-pay-order";
import { CARD_CHAIN_ID, CARD_USDC, CARD_USDC_DECIMALS, useCardPurchase } from "./FundsSection/hooks/useCardPurchase";

export function FundingHost() {
  const { address, chainId } = useConnection();
  if (!address) return null;
  return <FundingDialogs address={address} chainId={chainId} key={address} />;
}

function FundingDialogs({ address, chainId }: { address: string; chainId: number | undefined }) {
  const launch = useFundingLaunch();
  const queryClient = useQueryClient();
  const { wallets } = useWallets();
  // A new Filecoin Pay wallet holds nothing to swap, so card leads; other wallets swap what they hold.
  const isEmbeddedWallet = wallets.some(
    (wallet) => wallet.address.toLowerCase() === address.toLowerCase() && isPrivyEmbeddedWallet(wallet),
  );
  const [isDepositOpen, setDepositOpen] = useState(false);
  const [isApplePayOpen, setApplePayOpen] = useState(false);
  const [cardSource, setCardSource] = useState<SquidDepositInitialSource>();
  const { network, isFilecoinChain: isWalletOnFilecoin, isSquidSourceChain } = useConsoleNetwork();
  // An undefined chain id only occurs while wagmi reconnects; treat it as the default network.
  const isFilecoinChain = chainId === undefined || isWalletOnFilecoin;
  const isMainnet = isFilecoinChain && network === "mainnet";
  const isCalibration = isFilecoinChain && network === "calibration";
  // The effect below closes Filecoin-network dialogs after a chain change, but that runs one
  // render late. Comparing against the last committed chain id keeps the dialogs
  // closed during that render so nothing reopens on the new network.
  const previousChainId = useRef(chainId);
  const chainChanged = previousChainId.current !== chainId;
  const { data } = useAccountTokens(address, 1, {
    enabled: isFilecoinChain,
    networkOverride: network,
    pageSize: CONSOLE_TOKEN_PAGE_SIZE,
  });
  // Card and Apple Pay purchases both end as USDC on Base, which Squid then swaps and deposits.
  const depositPurchasedUsdc = (amount: bigint) => {
    trackCardUsdcLanded();
    setCardSource({ amount, chainId: CARD_CHAIN_ID, decimals: CARD_USDC_DECIMALS, token: CARD_USDC });
    launch.openSquid();
  };
  const card = useCardPurchase({
    address,
    // The recipient check covers the account; a network switch after buying is not a wallet change.
    contextKey: address,
    isPickerOpen: launch.isAddFundsOpen,
    onPurchased: depositPurchasedUsdc,
  });

  useEffect(() => {
    previousChainId.current = chainId;
    setDepositOpen(false);
    launch.closeAddFunds();
  }, [chainId, launch.closeAddFunds]);

  // FundingDialogs remounts per address (see the key above), so a Squid dialog left open
  // by the previous wallet must not carry over into the new one.
  useEffect(() => launch.closeSquid(), [launch.closeSquid]);

  const handleDepositOpenChange = (open: boolean) => {
    setDepositOpen(open);
    if (!open) launch.closeAddFunds();
  };

  const depositDialog =
    isMainnet || isCalibration ? (
      <DepositDialog
        depositToken={launch.depositToken}
        key={network}
        network={network}
        onOpenChange={handleDepositOpenChange}
        open={!chainChanged && (isDepositOpen || (isCalibration && launch.isAddFundsOpen))}
        tokens={data?.userTokens ?? []}
      />
    ) : null;

  if (!isMainnet && !isSquidSourceChain) return depositDialog;

  // Coinbase's server route only funds a Privy embedded wallet.
  const applePay =
    launch.isAddFundsOpen && isEmbeddedWallet && getApplePayMode()
      ? { isPending: loadApplePayOrder(address) !== null }
      : undefined;

  const chooseMethod = (method: AddFundsMethod) => {
    const isResuming = method === "card" ? card.canStartOver : method === "apple-pay" && applePay?.isPending;
    if (!isResuming) trackAddFundsMethod(method);
    if (method === "card") {
      // The picker stays open: it shows the purchase status and Start over, and it
      // refuses to close while Privy's window is open.
      void card.buyWithCard();
      return;
    }
    launch.closeAddFunds();
    if (method === "squid") launch.openSquid();
    else if (method === "apple-pay") setApplePayOpen(true);
    else setDepositOpen(true);
  };

  return (
    <>
      {isMainnet ? (
        <AddFundsDialog
          applePay={applePay}
          cardFirst={isEmbeddedWallet}
          cardLabel={card.label}
          cardStatus={card.statusMessage}
          isBusy={card.isBusy}
          isCardChecking={card.isChecking}
          onCardStartOver={card.canStartOver ? card.startOver : undefined}
          onOpenChange={(open) => (open ? launch.openAddFunds(launch.depositToken) : launch.closeAddFunds())}
          onSelect={chooseMethod}
          open={!chainChanged && launch.isAddFundsOpen}
          squidAvailable
        />
      ) : null}
      {isApplePayOpen ? (
        <ApplePayDialog
          address={address}
          onClose={() => setApplePayOpen(false)}
          onPurchased={(amount) => {
            setApplePayOpen(false);
            void invalidateSourceBalanceQueries(queryClient, address, CARD_CHAIN_ID);
            depositPurchasedUsdc(amount);
          }}
        />
      ) : null}
      {depositDialog}
      <DirectSquidDepositDialog
        accountId={toAccountId(address)}
        initialSource={cardSource}
        onBuyWithCard={
          isMainnet
            ? () => {
                setCardSource(undefined);
                launch.openAddFunds();
              }
            : undefined
        }
        onOpenChange={(open) => {
          if (open) launch.openSquid();
          else {
            launch.closeSquid();
            setCardSource(undefined);
          }
        }}
        open={launch.isSquidOpen}
      />
    </>
  );
}
