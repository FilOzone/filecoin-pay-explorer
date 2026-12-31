"use client";

import { Button } from "@filecoin-foundation/ui-filecoin/Button";
import { ErrorStateCard } from "@filecoin-foundation/ui-filecoin/ErrorStateCard";
import { WarningCircleIcon } from "@phosphor-icons/react";

type ErrorProps = {
  error: Error & { digest?: string };
  reset: () => void;
};

const GENERIC_DESCRIPTION = "An unexpected error occurred. Please try again.";

// Avoid leaking internal error details to end users in production; the raw
// message is only useful during development.
function describeError(error: ErrorProps["error"]): string {
  if (process.env.NODE_ENV === "development") return error.message || GENERIC_DESCRIPTION;
  return error.digest ? `${GENERIC_DESCRIPTION} Reference: ${error.digest}` : GENERIC_DESCRIPTION;
}

export default function ErrorBoundary({ error, reset }: ErrorProps) {
  return (
    <ErrorStateCard
      titleTag='h1'
      IconComponent={WarningCircleIcon}
      title='Something went wrong'
      description={describeError(error)}
    >
      <Button variant='primary' onClick={reset}>
        Try again
      </Button>
    </ErrorStateCard>
  );
}
