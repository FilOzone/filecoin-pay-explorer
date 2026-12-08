import { Input } from "@filecoin-foundation/ui-filecoin/Input";
import { Label } from "@filecoin-pay/ui/components/label";
import type { TokenSelection } from "../hooks";

// Spending limits are an advanced disclosure; the default grant is unlimited.
export const DEFAULT_LIMITS = { isShown: false, isUnlimited: true, lockupAllowance: "", rateAllowance: "" };
export type LimitsForm = typeof DEFAULT_LIMITS;

export const SpendingLimitsField = ({
  token,
  limits,
  onChange,
  disabled,
}: {
  token: TokenSelection["token"];
  limits: LimitsForm;
  onChange: (change: Partial<LimitsForm>) => void;
  disabled: boolean;
}) => (
  <div className='grid gap-3'>
    <button
      type='button'
      onClick={() => onChange({ isShown: !limits.isShown })}
      disabled={disabled}
      className='text-sm text-primary text-left w-fit hover:underline'
    >
      {limits.isShown ? "Hide spending limits" : "Set spending limits (optional)"}
    </button>
    {limits.isShown && (
      <div className='grid gap-3 rounded-lg border p-3'>
        <label className='flex items-center gap-2 text-sm cursor-pointer'>
          <input
            type='checkbox'
            checked={limits.isUnlimited}
            onChange={(e) => onChange({ isUnlimited: e.target.checked })}
            className='rounded'
            disabled={disabled}
          />
          No spending limit (default)
        </label>
        <div className='grid grid-cols-2 gap-3'>
          <div className='grid gap-2'>
            <Label htmlFor='lockupAllowance' className='text-xs text-muted-foreground'>
              Reserve limit{token ? ` (${token.symbol})` : ""}
            </Label>
            <Input
              id='lockupAllowance'
              type='number'
              placeholder='0.0'
              value={limits.lockupAllowance}
              onChange={(lockupAllowance) => onChange({ lockupAllowance })}
              min='0'
              disabled={limits.isUnlimited || disabled}
            />
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='rateAllowance' className='text-xs text-muted-foreground'>
              Rate limit{token ? ` (${token.symbol} per epoch)` : ""}
            </Label>
            <Input
              id='rateAllowance'
              type='number'
              placeholder='0.0'
              value={limits.rateAllowance}
              onChange={(rateAllowance) => onChange({ rateAllowance })}
              min='0'
              disabled={limits.isUnlimited || disabled}
            />
          </div>
        </div>
        <p className='text-xs text-muted-foreground'>
          Advanced. Limits cap how much the service can reserve and charge; most users keep this unlimited and rely on
          removing the service instead.
        </p>
      </div>
    )}
  </div>
);
