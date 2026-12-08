import { Button } from "@filecoin-foundation/ui-filecoin/Button";
import { Input } from "@filecoin-foundation/ui-filecoin/Input";
import { Label } from "@filecoin-pay/ui/components/label";
import { AlertCircle, Loader2, Wallet } from "lucide-react";
import { formatUnits } from "viem";
import type { TokenSelection } from "../hooks";

export const DepositField = ({
  tokenSelection: { token, supportsPermit, balance, isLoadingBalance },
  amount,
  onAmountChange,
  isDepositing,
  hasSufficientBalance,
  disabled,
}: {
  tokenSelection: TokenSelection;
  amount: string;
  onAmountChange: (amount: string) => void;
  isDepositing: boolean;
  hasSufficientBalance: boolean;
  disabled: boolean;
}) => {
  if (!token) return null;
  if (!supportsPermit) {
    return (
      <p className='flex items-center gap-2 text-xs text-muted-foreground'>
        <AlertCircle className='h-4 w-4 shrink-0 text-amber-500' />
        This token doesn't support gasless deposits (EIP-2612). Add the service now and deposit this token separately.
      </p>
    );
  }
  return (
    <div className='grid gap-2'>
      <div className='flex items-center justify-between'>
        <Label htmlFor='amount'>Deposit amount</Label>
        {(balance !== undefined || isLoadingBalance) && (
          <div className='flex items-center gap-2 text-xs text-muted-foreground'>
            <Wallet className='h-3 w-3' />
            <span>
              Balance:{" "}
              {isLoadingBalance || balance === undefined ? (
                <Loader2 className='h-3 w-3 animate-spin inline' />
              ) : (
                <span className='font-medium text-foreground'>
                  {Number(formatUnits(balance, token.decimals)).toLocaleString(undefined, {
                    maximumFractionDigits: 6,
                  })}{" "}
                  {token.symbol}
                </span>
              )}
            </span>
          </div>
        )}
      </div>
      <div className='relative'>
        <Input
          id='amount'
          type='number'
          placeholder='0.0'
          value={amount}
          onChange={onAmountChange}
          min='0'
          step='any'
          disabled={disabled}
          className='text-lg pr-16'
        />
        <Button
          type='button'
          variant='ghost'
          className='absolute right-1 top-1/2 -translate-y-1/2 h-7 px-2 text-xs font-semibold'
          onClick={() => {
            if (balance !== undefined) onAmountChange(formatUnits(balance, token.decimals));
          }}
          disabled={disabled || balance === undefined || isLoadingBalance}
        >
          MAX
        </Button>
      </div>
      {isDepositing && balance !== undefined && !hasSufficientBalance && (
        <p className='flex items-center gap-2 text-xs text-destructive'>
          <AlertCircle className='h-3.5 w-3.5 shrink-0' />
          Insufficient balance for this deposit.
        </p>
      )}
      {!!amount.trim() && !isDepositing && (
        <p className='flex items-center gap-2 text-xs text-destructive'>
          <AlertCircle className='h-3.5 w-3.5 shrink-0' />
          Enter a valid amount.
        </p>
      )}
      <p className='text-xs text-muted-foreground'>
        Funds stay in your account and the service bills them as you use it. Leave empty to add the service without
        depositing.
      </p>
    </div>
  );
};
