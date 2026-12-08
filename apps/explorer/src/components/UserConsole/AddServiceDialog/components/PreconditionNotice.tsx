import { AlertCircle } from "lucide-react";
import type { ReactNode } from "react";

export const PreconditionNotice = ({ action, children }: { action: ReactNode; children: ReactNode }) => (
  <div className='flex items-center justify-between gap-3 rounded-lg border p-3 text-sm' role='alert'>
    <span className='inline-flex items-start gap-2'>
      <AlertCircle className='mt-0.5 h-4 w-4 shrink-0 text-amber-500' />
      {children}
    </span>
    {action}
  </div>
);
