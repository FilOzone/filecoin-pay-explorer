import { TanstackTable } from "@filecoin-foundation/ui-filecoin/Table/TanstackTable";

import type { UserToken } from "@filecoin-pay/types";
import { getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { useMemo } from "react";
import { getColumns } from "../data/column-definitions-top-earners";

export type TopEarnersTableProps = {
  data: Array<UserToken>;
  symbol: string;
};

function TopEarnersTable({ data, symbol }: TopEarnersTableProps) {
  const columns = useMemo(() => getColumns(symbol), [symbol]);
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    enableSorting: false,
  });

  return <TanstackTable table={table} />;
}

export default TopEarnersTable;
