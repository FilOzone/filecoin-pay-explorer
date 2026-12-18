import { gql } from "graphql-request";

export const GET_PAYMENTS_METRICS = gql`
  query GetPaymentsMetrics {
    paymentsMetrics(first: 1) {
      id
      totalRails
      totalOperators
      totalTokens
      totalAccounts
      totalFilBurned
      totalRailSettlements
      totalZeroRateRails
      totalActiveRails
      totalTerminatedRails
      totalFinalizedRails
    }
  }
`;

export const GET_RECENT_ACCOUNTS = gql`
  query GetRecentAccounts($first: Int = 10) {
    accounts(first: $first, orderBy: id, orderDirection: desc) {
      id
      address
      totalRails
      totalTokens
      totalApprovals
    }
  }
`;

export const GET_ACCOUNTS_LEADERBOARD = gql`
  query GetAccountsLeaderboard($first: Int = 10, $token: String!) {
    topEarners: userTokens(
      orderBy: fundsCollected
      orderDirection: desc
      first: $first
      where: { token: $token, fundsCollected_gt: 0 }
    ) {
      fundsCollected
      account {
        id
        address
        totalRails
      }
      token {
        symbol
        decimals
      }
    }
    topSpenders: userTokens(
      orderBy: payout
      orderDirection: desc
      first: $first
      where: { token: $token, payout_gt: 0 }
    ) {
      payout
      account {
        id
        address
        totalRails
      }
      token {
        symbol
        decimals
      }
    }
  }
`;

export const GET_RECENT_OPERATORS = gql`
  query GetRecentOperators($first: Int = 10) {
    operators(first: $first, orderBy: id, orderDirection: desc) {
      id
      address
      totalRails
      totalTokens
      totalApprovals
    }
  }
`;
export const GET_APPROVED_OPERATOR_CLIENTS = gql`
  query GetApprovedOperatorClients($first: Int = 1000, $cursor: Bytes! = "0x") {
    operatorApprovals(first: $first, orderBy: id, orderDirection: asc, where: { isApproved: true, id_gt: $cursor }) {
      id
      client {
        id
      }
      operator {
        address
      }
    }
  }
`;

export const GET_OPERATORS_LEADERBOARD = gql`
  query GetOperatorsByUSDFCSettledAmount($first: Int = 10, $token: String) {
    operatorTokens(first: $first, orderBy: settledAmount, where: { token: $token }, orderDirection: desc) {
      settledAmount
      operator {
        id
        address
        totalRails
        totalTokens
        totalApprovals
      }
      token {
        decimals
        symbol
      }
    }
  }
`;

// Paginated queries with search filters

export const GET_RAILS_PAGINATED = gql`
  query GetRailsPaginated(
    $first: Int!
    $skip: Int!
    $where: Rail_filter
    $orderBy: Rail_orderBy
    $orderDirection: OrderDirection
  ) {
    rails(first: $first, skip: $skip, where: $where, orderBy: $orderBy, orderDirection: $orderDirection) {
      id
      railId
      state
      paymentRate
      totalOneTimePaymentAmount
      totalSettledAmount
      totalSettlements
      totalRateChanges
      createdAt
      payer {
        id
        address
      }
      payee {
        id
        address
      }
      operator {
        id
        address
      }
      token {
        id
        symbol
        decimals
      }
    }
  }
`;

export const GET_ACCOUNTS_PAGINATED = gql`
  query GetAccountsPaginated(
    $first: Int!
    $skip: Int!
    $token: String!
    $where: Account_filter
    $orderBy: Account_orderBy
    $orderDirection: OrderDirection
  ) {
    accounts(first: $first, skip: $skip, where: $where, orderBy: $orderBy, orderDirection: $orderDirection) {
      id
      address
      totalRails
      totalTokens
      totalApprovals
      userTokens(where: { token: $token }) {
        payout
        fundsCollected
        token {
          id
          symbol
          decimals
        }
      }
    }
  }
`;

export const GET_OPERATORS_PAGINATED = gql`
  query GetOperatorsPaginated(
    $first: Int!
    $skip: Int!
    $where: Operator_filter
    $orderBy: Operator_orderBy
    $orderDirection: OrderDirection
    $token: String!
  ) {
    operators(first: $first, skip: $skip, where: $where, orderBy: $orderBy, orderDirection: $orderDirection) {
      id
      address
      totalRails
      totalTokens
      totalApprovals
      operatorTokens(where: { token: $token }) {
        settledAmount
        token {
          id
          decimals
          symbol
        }
      }
    }
  }
`;

// Individual entity queries

export const GET_RAIL_DETAILS = gql`
  query GetRailDetails($railId: BigInt!) {
    rails(where: { railId: $railId }) {
      id
      railId
      paymentRate
      lockupFixed
      lockupPeriod
      settledUpto
      state
      endEpoch
      validator
      commissionRateBps
      serviceFeeRecipient
      totalOneTimePaymentAmount
      totalSettledAmount
      totalOneTimePayments
      totalSettlements
      totalRateChanges
      createdAt
      payer {
        id
        address
      }
      payee {
        id
        address
      }
      operator {
        id
        address
      }
      token {
        id
        name
        symbol
        decimals
      }
    }
  }
`;

export const GET_RAIL_SETTLEMENTS = gql`
  query GetRailSettlements($railId: Bytes!, $first: Int!, $skip: Int!) {
    settlements(where: { rail: $railId }, first: $first, skip: $skip, orderBy: settledUpto, orderDirection: desc) {
      id
      createdAt
      totalSettledAmount
      totalNetPayeeAmount
      # filBurned
      networkFee
      operatorCommission
      settledUpto
      token {
        decimals
        symbol
      }
    }
  }
`;

export const GET_RAIL_ONE_TIME_PAYMENTS = gql`
  query GetRailOneTimePayments($railId: Bytes!, $first: Int!, $skip: Int!) {
    oneTimePayments(where: { rail: $railId }, first: $first, skip: $skip, orderBy: blockNumber, orderDirection: desc) {
      id
      createdAt
      totalAmount
      netPayeeAmount
      networkFee
      operatorCommission
      blockNumber
      token {
        decimals
        symbol
      }
    }
  }
`;

export const GET_RAIL_RATE_CHANGES = gql`
  query GetRailRateChanges($railId: Bytes!, $first: Int!, $skip: Int!) {
    rateChangeQueues(where: { rail: $railId }, first: $first, skip: $skip, orderBy: startEpoch, orderDirection: asc) {
      id
      startEpoch
      untilEpoch
      rate
      rail {
        token {
          decimals
          symbol
        }
      }
    }
  }
`;

export const CHECK_ADDRESS = gql`
  query CheckAddress($address: Bytes!) {
    accounts(first: 5, where: { address_contains: $address }) {
      id
      address
      totalRails
      totalTokens
      totalApprovals
    }
    # TODO: Enable when operator page is ready
    # operators(first: 5, where: { address_contains: $address }) {
    #   id
    #   address
    #   totalRails
    #   totalTokens
    #   totalApprovals
    # }
  }
`;

// Operator detail queries

export const GET_OPERATOR_DETAILS = gql`
  query GetOperatorDetails($address: Bytes!) {
    operators(where: { address: $address }) {
      id
      address
      totalRails
      totalTokens
      totalApprovals
    }
  }
`;

export const GET_OPERATOR_TOKENS = gql`
  query GetOperatorTokens($operatorId: Bytes!, $first: Int!, $skip: Int!) {
    operatorTokens(
      where: { operator: $operatorId }
      first: $first
      skip: $skip
      orderBy: volume
      orderDirection: desc
    ) {
      id
      commissionEarned
      volume
      lockupUsage
      rateUsage
      settledAmount
      token {
        id
        name
        symbol
        decimals
      }
    }
  }
`;

export const GET_OPERATOR_RAILS = gql`
  query GetOperatorRails($operatorId: Bytes!, $first: Int!, $skip: Int!) {
    rails(where: { operator: $operatorId }, first: $first, skip: $skip, orderBy: createdAt, orderDirection: desc) {
      id
      railId
      state
      paymentRate
      totalSettledAmount
      createdAt
      payer {
        id
        address
      }
      payee {
        id
        address
      }
      token {
        id
        symbol
        decimals
      }
    }
  }
`;

export const GET_OPERATOR_APPROVALS = gql`
  query GetOperatorApprovals($operatorId: Bytes!, $first: Int!, $skip: Int!) {
    operatorApprovals(
      where: { operator: $operatorId }
      first: $first
      skip: $skip
      orderBy: rateUsage
      orderDirection: desc
    ) {
      id
      isApproved
      maxLockupPeriod
      lockupAllowance
      rateAllowance
      lockupUsage
      rateUsage
      client {
        id
        address
      }
      token {
        id
        name
        symbol
        decimals
      }
    }
  }
`;

// Account detail queries

export const GET_ACCOUNT_DETAILS = gql`
  query GetAccountDetails($address: Bytes!) {
    accounts(where: { address: $address }) {
      id
      address
      totalRails
      totalTokens
      totalApprovals
    }
  }
`;

export const GET_ACCOUNT_TOKENS = gql`
  query GetAccountTokens($accountId: Bytes!, $first: Int!, $skip: Int!) {
    userTokens(where: { account: $accountId }, first: $first, skip: $skip, orderBy: funds, orderDirection: desc) {
      id
      funds
      lockupCurrent
      lockupRate
      lockupLastSettledUntilEpoch
      lockupLastSettledUntilTimestamp
      payout
      fundsCollected
      token {
        id
        name
        symbol
        decimals
      }
    }
  }
`;

export const GET_ACCOUNT_TOKEN = gql`
  query GetAccountToken($accountId: Bytes!, $tokenId: Bytes!) {
    userTokens(where: { account: $accountId, token: $tokenId }, first: 1) {
      id
      funds
      lockupCurrent
      lockupRate
      lockupLastSettledUntilEpoch
      lockupLastSettledUntilTimestamp
      payout
      fundsCollected
      token {
        id
        name
        symbol
        decimals
      }
    }
  }
`;

const RAIL_ROW_FIELDS = `
  fragment RailRowFields on Rail {
    id
    railId
    state
    paymentRate
    totalSettledAmount
    totalOneTimePaymentAmount
    lockupPeriod
    settledUpto
    endEpoch
    # If the latest positive-rate segment is settled, every older segment is settled too.
    rateChangeQueue(first: 1, where: { rate_gt: 0 }, orderBy: untilEpoch, orderDirection: desc) {
      rate
      untilEpoch
    }
    createdAt
    payer {
      id
      address
    }
    payee {
      id
      address
    }
    operator {
      id
      address
    }
    token {
      id
      symbol
      decimals
    }
  }
`;

export const GET_ACCOUNT_RAILS = gql`
  ${RAIL_ROW_FIELDS}
  query GetAccountRails($accountId: Bytes!, $first: Int!, $skip: Int!) {
    rails(
      where: { or: [{ payer: $accountId }, { payee: $accountId }] }
      first: $first
      skip: $skip
      orderBy: createdAt
      orderDirection: desc
    ) {
      ...RailRowFields
    }
  }
`;

export const GET_ACCOUNT_APPROVALS = gql`
  query GetAccountApprovals($accountId: Bytes!, $first: Int!, $skip: Int!) {
    operatorApprovals(
      where: { client: $accountId }
      first: $first
      skip: $skip
      orderBy: rateUsage
      orderDirection: desc
    ) {
      id
      isApproved
      maxLockupPeriod
      lockupAllowance
      rateAllowance
      lockupUsage
      rateUsage
      operator {
        id
        address
      }
      token {
        id
        name
        symbol
        decimals
      }
    }
  }
`;

export const GET_SERVICE_APPROVALS = gql`
  query GetServiceApprovals($client: String!, $operator: String!) {
    operatorApprovals(where: { client: $client, operator: $operator }, first: 100, orderBy: id) {
      id
      isApproved
      maxLockupPeriod
      lockupAllowance
      rateAllowance
      token {
        id
        symbol
        decimals
      }
    }
  }
`;

const ACCOUNT_OPERATOR_FIELDS = `
  fragment AccountOperatorFields on AccountOperator {
    id
    totalRails
    totalActiveRails
    totalApprovals
    totalActiveApprovals
    operator {
      id
      address
    }
  }
`;

/**
 * One page of a payer's service relationships.
 *
 * The filter keeps relationships that still mean something to the payer: any
 * rail ever created, or a live token approval. It drops rows left behind by a
 * revoked approval that never produced a rail.
 *
 * `AccountOperator.id` is the payer address concatenated with the operator
 * address, so ordering by `id` within one payer is operator-address order and
 * `id_gt` is a stable cursor. The payer address alone sorts before every id it
 * prefixes, which makes it the natural opening cursor. The cursor is repeated
 * inside each `or` branch because a top-level field beside `or` is not reliably
 * applied to both branches.
 */
export const GET_ACCOUNT_OPERATORS = gql`
  ${ACCOUNT_OPERATOR_FIELDS}
  query GetAccountOperators($accountId: Bytes!, $cursor: Bytes!, $first: Int!) {
    accountOperators(
      where: {
        or: [
          { account: $accountId, id_gt: $cursor, totalRails_gt: 0 }
          { account: $accountId, id_gt: $cursor, totalActiveApprovals_gt: 0 }
        ]
      }
      first: $first
      orderBy: id
      orderDirection: asc
    ) {
      ...AccountOperatorFields
    }
  }
`;

/**
 * One payer/operator relationship, looked up by its composite id. Returns null
 * when the connected payer has no relationship with the operator, which is what
 * the service detail route treats as not found.
 */
export const GET_ACCOUNT_OPERATOR = gql`
  ${ACCOUNT_OPERATOR_FIELDS}
  query GetAccountOperator($id: ID!) {
    accountOperator(id: $id) {
      ...AccountOperatorFields
    }
  }
`;

/**
 * Rails for one payer/operator pair, optionally narrowed further. The caller
 * composes `where`, but always pins the payer: the console shows the connected
 * account as the payer, never the payee.
 */
export const GET_ACCOUNT_OPERATOR_RAILS = gql`
  ${RAIL_ROW_FIELDS}
  query GetAccountOperatorRails($where: Rail_filter!, $first: Int!, $skip: Int!) {
    rails(where: $where, first: $first, skip: $skip, orderBy: createdAt, orderDirection: desc) {
      ...RailRowFields
    }
  }
`;

export const GET_SERVICE_METRICS = gql`
  query GetServiceMetrics($accountId: ID!, $payer: String!, $operator: String!, $monthStart: BigInt!, $first: Int!) {
    account(id: $accountId) {
      operatorApprovals(where: { operator: $operator }, first: 100) {
        lockupUsage
        token {
          id
          symbol
          decimals
        }
      }
      userTokens(first: 100) {
        funds
        lockupCurrent
        lockupRate
        lockupLastSettledUntilEpoch
        lockupLastSettledUntilTimestamp
        token {
          id
        }
      }
    }
    # Not OperatorApproval.rateUsage: the subgraph does not lower it when a rail terminates.
    rails(where: { payer: $payer, operator: $operator, state: ACTIVE, paymentRate_gt: 0 }, first: $first) {
      paymentRate
      lockupPeriod
      token {
        id
      }
    }
    oneTimePayments(where: { payer: $payer, operator: $operator, createdAt_gte: $monthStart }, first: $first) {
      totalAmount
      token {
        id
      }
    }
  }
`;

export const GET_SERVICE_ONE_TIME_PAYMENTS = gql`
  query GetServiceOneTimePayments(
    $payer: String!
    $operator: String!
    $monthStart: BigInt!
    $first: Int!
    $cursor: Bytes!
    $block: Int!
  ) {
    oneTimePayments(
      block: { number: $block }
      where: { payer: $payer, operator: $operator, createdAt_gte: $monthStart, id_gt: $cursor }
      first: $first
      orderBy: id
      orderDirection: asc
    ) {
      id
      totalAmount
      token {
        id
      }
    }
  }
`;

const DATA_SET_ROW_FIELDS = `
  fragment DataSetRowFields on DataSet {
    id
    dataSetId
    provider
    totalSize
    lastWriteAt
    pdpRail {
      paymentRate
      state
      endEpoch
      token {
        id
        symbol
        decimals
      }
    }
  }
`;

/** A payer's Warm Storage datasets that still exist on chain, oldest last-write first by default. */
export const GET_ACCOUNT_DATA_SETS = gql`
  ${DATA_SET_ROW_FIELDS}
  query GetAccountDataSets($payer: Bytes!, $first: Int!, $skip: Int!) {
    dataSets(
      where: { payer: $payer, status_not: DELETED }
      first: $first
      skip: $skip
      orderBy: lastWriteAt
      orderDirection: asc
    ) {
      ...DataSetRowFields
    }
  }
`;

/**
 * One cursor page of the triage queue's candidates: datasets with no write
 * since `before` whose storage (PDP) payment is not terminated. The queue
 * ranks them client-side.
 */
export const GET_STALE_DATA_SETS = gql`
  ${DATA_SET_ROW_FIELDS}
  query GetStaleDataSets($payer: Bytes!, $before: BigInt!, $cursor: Bytes!, $first: Int!) {
    dataSets(
      where: { payer: $payer, lastWriteAt_lt: $before, status_in: [ACTIVE, CDN_TERMINATED], id_gt: $cursor }
      first: $first
      orderBy: id
      orderDirection: asc
    ) {
      ...DataSetRowFields
    }
  }
`;

export const GET_STATS_DASHBOARD = gql`
  query GetStatsDashboard {
    tokens(orderBy: symbol, orderDirection: desc) {
      id
      name
      symbol
      decimals
      totalOneTimePayment
      totalSettledAmount
      userFunds
      lockupCurrent
      lockupRate
      lockupLastSettledUntilEpoch
    }
    paymentsMetrics(first: 1) {
      id
      totalRails
      totalAccounts
      totalFilBurned
      totalRailSettlements
      totalZeroRateRails
      totalActiveRails
      totalTerminatedRails
      totalFinalizedRails
    }
  }
`;

/**
 * The three reads behind the spend chart: one for the block to pin to, then two
 * cursor-paged collections that integrate into monthly totals.
 *
 * The epoch the history is read at. Every page below pins to it, so a walk
 * spanning many requests sees one immutable snapshot rather than a moving target.
 */
export const GET_SUBGRAPH_BLOCK = gql`
  query GetSubgraphBlock {
    _meta {
      block {
        number
      }
    }
  }
`;

export const GET_ACCOUNT_RATE_PERIODS = gql`
  query GetAccountRatePeriods(
    $accountId: Bytes!
    $tokenId: Bytes!
    $windowStartEpoch: BigInt!
    $first: Int!
    $cursor: Bytes!
    $block: Int!
  ) {
    # The rate timeline, not the settlement work queue. Every period a rail
    # charged at is recorded, so nothing has to be reconstructed. An open period
    # has a null untilEpoch.
    #
    # Pinned to $block. Cursor paging needs a fixed snapshot to be sound: ids are
    # transaction hash plus log index, so an entity written mid-walk can land
    # below the cursor and never be returned.
    #
    # Two branches because a comparison filter never matches null: the first
    # keeps periods still running, the second those that ended inside the charted
    # range. Without this the newest page of a busy account covers hours, and
    # every month before it renders as zero.
    #
    # rate_gt: 0 because a rail opens a zero-rate period at creation that runs
    # until it is activated. Those contribute nothing and, on a real account,
    # outnumber the periods that do.
    #
    # untilEpoch_gt, not _gte: a period ending exactly at the window's
    # exclusive start has no overlap with it.
    #
    # Ordered by id, not startEpoch, because id is the pagination cursor and has
    # to be unique — many periods share a start epoch.
    railRatePeriods(
      block: { number: $block }
      where: {
        or: [
          { payer: $accountId, token: $tokenId, rate_gt: "0", untilEpoch: null, id_gt: $cursor }
          { payer: $accountId, token: $tokenId, rate_gt: "0", untilEpoch_gt: $windowStartEpoch, id_gt: $cursor }
        ]
      }
      first: $first
      orderBy: id
      orderDirection: asc
    ) {
      id
      rate
      startEpoch
      untilEpoch
      operator {
        address
      }
    }
  }
`;

export const GET_ACCOUNT_ONE_TIME_PAYMENTS = gql`
  query GetAccountOneTimePayments(
    $accountId: Bytes!
    $tokenId: Bytes!
    $windowStartTimestamp: BigInt!
    $first: Int!
    $cursor: Bytes!
    $block: Int!
  ) {
    # A payment is a point in time, so a single lower bound is enough — no null
    # case to fold in, unlike the rate periods above. Pinned to the same block,
    # so a payment landing mid-walk cannot appear against streaming totals that
    # stop earlier.
    oneTimePayments(
      block: { number: $block }
      where: { payer: $accountId, token: $tokenId, createdAt_gte: $windowStartTimestamp, id_gt: $cursor }
      first: $first
      orderBy: id
      orderDirection: asc
    ) {
      id
      totalAmount
      createdAt
      operator {
        address
      }
    }
  }
`;
