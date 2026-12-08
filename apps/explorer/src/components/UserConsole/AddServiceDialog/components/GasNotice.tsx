import { Button } from "@filecoin-foundation/ui-filecoin/Button";
import { ExternalTextLink } from "@filecoin-foundation/ui-filecoin/TextLink/ExternalTextLink";
import { Loader2 } from "lucide-react";
import { formatUnits } from "viem";
import { FIL_TRANSACTION_FEE_RESERVE } from "@/components/UserConsole/FundsSection/data/filecoin-gas-balance";
import type { Chain } from "@/constants/chains";
import type { useFilecoinGasBalance } from "../hooks";
import { PreconditionNotice } from "./PreconditionNotice";

const AddFilAction = ({ chain, onAddFil }: { chain: Chain; onAddFil: () => void }) => {
  if (chain.slug === "mainnet") {
    return (
      <Button onClick={onAddFil} size='compact' type='button' variant='primary'>
        Add FIL
      </Button>
    );
  }
  const filFaucet = chain.faucets?.find((faucet) => faucet.asset === "FIL");
  return filFaucet ? <ExternalTextLink href={filFaucet.url}>Get testnet FIL</ExternalTextLink> : null;
};

export const GasNotice = ({
  gasBalance,
  chain,
  onAddFil,
}: {
  gasBalance: ReturnType<typeof useFilecoinGasBalance>;
  chain: Chain;
  onAddFil: () => void;
}) => {
  if (!gasBalance.isCorrectChain) {
    return (
      <PreconditionNotice
        action={
          <Button
            disabled={gasBalance.isSwitchingNetwork}
            onClick={gasBalance.switchToFilecoin}
            size='compact'
            type='button'
            variant='primary'
          >
            {gasBalance.isSwitchingNetwork ? "Switching…" : `Switch to ${chain.label}`}
          </Button>
        }
      >
        Switch back to {chain.label} before adding this service.
      </PreconditionNotice>
    );
  }
  if (gasBalance.status === "loading") {
    return (
      <p className='inline-flex items-center gap-2 text-sm text-muted-foreground' role='status'>
        <Loader2 className='h-4 w-4 animate-spin' /> Checking FIL balance…
      </p>
    );
  }
  if (gasBalance.status === "unavailable") {
    return (
      <PreconditionNotice
        action={
          <Button onClick={() => void gasBalance.refresh()} size='compact' type='button' variant='tertiary'>
            Retry
          </Button>
        }
      >
        Your FIL balance could not be loaded. Retry before adding the service.
      </PreconditionNotice>
    );
  }
  if (gasBalance.status === "insufficient") {
    return (
      <PreconditionNotice action={<AddFilAction chain={chain} onAddFil={onAddFil} />}>
        Add at least {formatUnits(FIL_TRANSACTION_FEE_RESERVE, 18)} FIL for transaction fees before adding this service.
      </PreconditionNotice>
    );
  }
  return null;
};
