"use client";
import { Button } from "@filecoin-foundation/ui-filecoin/Button";
import { EmptyStateCard } from "@filecoin-foundation/ui-filecoin/EmptyStateCard";
import { LoadingStateCard } from "@filecoin-foundation/ui-filecoin/LoadingStateCard";
import { PageSection } from "@filecoin-foundation/ui-filecoin/PageSection";
import { RefreshOverlay } from "@filecoin-foundation/ui-filecoin/RefreshOverlay";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@filecoin-pay/ui/components/tabs";
import { AlertCircle, SearchIcon } from "lucide-react";
import { useState } from "react";
import { NetworkLink, StyledLink } from "@/components/shared";
import { calibration, mainnet } from "@/constants/chains";
import { paymentTokensByChainId } from "@/constants/payment-tokens";
import useAccountsLeaderboard from "@/hooks/useAccountsLeaderboard";
import useNetwork from "@/hooks/useNetwork";
import TopEarnersTable from "./components/TopEarnersTable";
import TopSpendersTable from "./components/TopSpendersTable";

const TopAccounts = () => {
  const { network } = useNetwork();
  const tokens = paymentTokensByChainId[network === "mainnet" ? mainnet.id : calibration.id];
  const [selectedSymbol, setSelectedSymbol] = useState(tokens[0].symbol);
  // The selection is a symbol, so a network without the selected token falls back to its first one.
  const token = tokens.find(({ symbol }) => symbol === selectedSymbol) ?? tokens[0];
  const { data, isLoading, isError, error, isRefetching, refetch } = useAccountsLeaderboard(10, token.address);

  const isEmpty = data && data.topEarners.length === 0 && data.topSpenders.length === 0;
  const hasToggle = tokens.length > 1;

  const leaderboards = (
    <>
      {isLoading && <LoadingStateCard message='Loading Top Accounts...' />}

      {isError && <ErrorState refetch={refetch} error={error} />}

      {data && !isEmpty && (
        <RefreshOverlay isRefetching={isRefetching}>
          <div className='grid grid-cols-1 gap-10 xl:grid-cols-2 xl:gap-6'>
            <div>
              <h3 className='text-xl font-medium mb-3'>Top Earners</h3>
              <TopEarnersTable data={data.topEarners} symbol={token.symbol} />
            </div>
            <div>
              <h3 className='text-xl font-medium mb-3'>Top Spenders</h3>
              <TopSpendersTable data={data.topSpenders} symbol={token.symbol} />
            </div>
          </div>
        </RefreshOverlay>
      )}

      {!isLoading && data && isEmpty && <EmptyState />}
    </>
  );

  return (
    <PageSection backgroundVariant='light'>
      <Tabs value={token.symbol} onValueChange={setSelectedSymbol} className='gap-6 -mt-20'>
        <div className='flex items-center justify-between gap-4'>
          <div className='flex flex-wrap items-center gap-x-4 gap-y-2'>
            <h2 className='text-2xl font-medium'>Accounts Leaderboards</h2>
            {hasToggle && (
              <TabsList aria-label='Leaderboard token'>
                {tokens.map(({ symbol }) => (
                  <TabsTrigger key={symbol} value={symbol} className='px-3'>
                    {symbol}
                  </TabsTrigger>
                ))}
              </TabsList>
            )}
          </div>
          <StyledLink className='text-sm shrink-0 whitespace-nowrap'>
            <NetworkLink href='/accounts'>View All</NetworkLink>
          </StyledLink>
        </div>

        {/* A tab panel is labelled by its tab, so a network with no toggle gets a plain container. */}
        {hasToggle ? (
          <TabsContent value={token.symbol} className='flex flex-col gap-6'>
            {leaderboards}
          </TabsContent>
        ) : (
          <div className='flex flex-col gap-6'>{leaderboards}</div>
        )}
      </Tabs>
    </PageSection>
  );
};

const ErrorState: React.FC<{ refetch: () => void; error: Error }> = ({ refetch, error }) => (
  <EmptyStateCard
    icon={AlertCircle}
    title='Failed to load accounts'
    titleTag='h2'
    description={error?.message || "Something went wrong"}
  >
    <Button onClick={refetch} variant='primary' size='compact'>
      Retry
    </Button>
  </EmptyStateCard>
);

const EmptyState = () => (
  <EmptyStateCard
    icon={SearchIcon}
    title='No accounts found'
    titleTag='h2'
    description='There are no accounts to display at the moment.'
  />
);

export default TopAccounts;
