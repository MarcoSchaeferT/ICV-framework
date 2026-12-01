"use client";

import * as React from "react";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  ColumnDef,
  flexRender,
  RowSelectionState,
  SortingState,
  useTable,
} from "@tanstack/react-table";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import {
  NavArrowDown,
  NavArrowUp,
  Search,
} from "iconoir-react";
import { cn } from "@/lib/utils";
import {
  dataTableFeatures,
  type DataTableData,
  type DataTableFeatures,
  type DataTableRow,
} from "./dataTableFeatures";
import { CardPropsClass } from './layout/CardWrapper';

import { metaDataT } from '@/components/plots/MetaDataHandler';
import { apiRoutes } from '@/app/api_routes';
import { useLocale ,useTranslations } from "next-intl";
import { t_richConfig, dbDATA } from '@/app/const_store';
import { Locale } from '@/i18n/routing';
import { useGetJSONData } from '@/app/hooks/useFetchAndCache';
import { useLoadingTask, LoadingSpinnerAnimation } from "./plots/maps/utils/loadingSpinner";

// Stable references to prevent re-render loops
const EMPTY_ARRAY: DataTableData[] = [];
const NO_DATA_FALLBACK: DataTableData[] = [{ no_data: "" }];
const DEFAULT_TABLE_ROW_LIMIT = 2000;

interface ColumnMetadataRow {
  column_name?: string;
  dimension?: string;
  description?: string;
  availability?: boolean;
}

function isHiddenTableColumnKey(key: string): boolean {
  return (
    key.startsWith("_") ||
    key.includes("geometry") ||
    key === "id" ||
    key === "pdb_content" ||
    key === "score_matrix"
  );
}

/** Formats primitive, nullish, and nested JSON/array cell values safely for React rendering. */
function formatCellValue(value: unknown): string | number {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString();
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * Configuration for a database-backed data table.
 *
 * @remarks
 * Columns come from the database response. `relationName` selects the dataset;
 * optional row-selection fields let a linked view identify a matching record.
 * `targetDate` narrows relations that support dated snapshots.
 * Row clicks can notify a parent through `onClickEvent`; no Vis. Interface context is required.
 * An external selection opens its page and scrolls the row into view.
 *
 * @example
 * ```tsx
 * import { DataTable, DataTableProps } from "@/framework";
 *
 * const tableConfig = DataTableProps("dengue_serotypes");
 * tableConfig.onClickEvent = (row) => console.log(row.original);
 *
 * <DataTable tableProps={tableConfig} />;
 * ```
 */
export interface DataTableProps {
  /** Public database relation whose current snapshot populates the table. */
  relationName: string;
  /** Optional date filter for relations with dated snapshots. */
  targetDate?: string;
  /** Column containing a unique, stable row key; defaults to `id`, then the source index. @defaultValue "id" */
  rowKeyColumn?: string;
  /** Optional Vis. Interface card presentation (not required inside {@link ViewCard}). */
  cardProps?: CardPropsClass;
  /** Optional row-click handler receiving the record and its stable table key. */
  onClickEvent?: (row: DataTableRow, rowKey: string) => void;
  /** Column used to match an external selection; the matching row is paged into view. */
  selectedRowColumn?: string;
  /** Value to locate in `selectedRowColumn`; omit to disable linked selection. */
  selectedRowValue?: string | number;
  /** Maximum rows requested from `/api/getDataFromDB`; pass `-1` for unbounded reads. @defaultValue 2000 */
  rowLimit?: number;
}

/**
 * Creates a complete data-table configuration object matching the framework's props-builder pattern.
 *
 * @param relationName - Public database relation whose current snapshot populates the table.
 * @param targetDate - Optional date filter for relations with dated snapshots.
 * @param rowKeyColumn - Column containing a unique, stable row key.
 * @param cardProps - Optional card presentation configuration.
 * @param onClickEvent - Optional row-click handler.
 * @param selectedRowColumn - Column used to match an external selection.
 * @param selectedRowValue - Value to locate in `selectedRowColumn`.
 * @param rowLimit - Maximum rows requested from `/api/getDataFromDB` (`-1` for unbounded).
 * @returns A {@link DataTableProps} configuration object accepted via `tableProps`, `props`, or spread JSX props.
 */
export function DataTableProps(
  relationName: string,
  targetDate?: string,
  rowKeyColumn = "id",
  cardProps?: CardPropsClass,
  onClickEvent?: (row: DataTableRow, rowKey: string) => void,
  selectedRowColumn?: string,
  selectedRowValue?: string | number,
  rowLimit?: number,
): DataTableProps {
  return {
    relationName,
    targetDate,
    rowKeyColumn,
    cardProps,
    onClickEvent,
    selectedRowColumn,
    selectedRowValue,
    rowLimit,
  };
}

/** Backwards-compatible type alias for {@link DataTableProps}. */
export type dataTableComponentT = DataTableProps;
/** Backwards-compatible factory alias for {@link DataTableProps}. */
export const dataTableComponentT = DataTableProps;

/** Props accepted by {@link DataTableComponent} (direct props, `{ tableProps }`, or `{ props }`). */
export type DataTableComponentProps =
  | DataTableProps
  | { tableProps: DataTableProps }
  | { props: DataTableProps };



/***************************
****** SEARCH HANDLING *****
****************************/
// debounced input for search (wait until user finishes typing)
function DebouncedInput({
  onChange,
  debounce = 500,
  value: initialValue,
  ...props
}: {
  debounce?: number;
  value: string | number;
  onChange: (value: string | number) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange">) {
  const [value, setValue] = React.useState(initialValue);
  const [previousInitialValue, setPreviousInitialValue] = React.useState(initialValue);
  if (initialValue !== previousInitialValue) {
    setPreviousInitialValue(initialValue);
    setValue(initialValue);
  }

  React.useEffect(() => {
    const timeout = setTimeout(() => {
      onChange(value);
    }, debounce);

    return () => clearTimeout(timeout);
  }, [value, debounce, onChange]);

  return (
    <div className={`relative  w-60 max-w-sm ${props.className || ''}`}>
      <Input
        className="pl-9 bg-accent"
        type="text"
        {...props}
        value={value}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
          setValue(e.target.value)
        }
      ></Input>
     
      <Search className={`absolute right-3 top-1/2 transform -translate-y-1/2 ${props.disabled ? 'text-gray-300' : 'text-gray-400'} h-4 w-4`} />
    </div>
  );
}


/**
 * Renders a searchable, sortable, and paginated data table backed by a database relation.
 *
 * Fetches all columns (`feature: "ALL"`) for `relationName` via {@link useGetJSONData} and
 * aligns numeric feature values with localized physical units from {@link alignFeature_to_Metadata}.
 *
 * @param input - Relation, card, and optional linked-selection settings defined in {@link DataTableProps}, passed directly or via `tableProps` / `props`.
 * @returns A rendered table view with debounced global search, column sorting, pagination, and linked row selection.
 *
 * @remarks
 * When `selectedRowColumn` and `selectedRowValue` match a row in the dataset, the table
 * automatically switches to the page containing that record and scrolls the row into view.
 *
 * @see {@link DataTableProps} for configuration options.
 * @see {@link dataTableFeatures} for the registered TanStack Table feature bundle.
 *
 * @example
 * ```tsx
 * import { DataTable, DataTableProps } from "@/framework";
 *
 * const tableProps = DataTableProps("dengue_serotypes");
 * tableProps.selectedRowColumn = "country";
 * tableProps.selectedRowValue = "Brazil";
 * tableProps.onClickEvent = (row, rowKey) => console.log(rowKey, row.original);
 *
 * <DataTable tableProps={tableProps} />
 * ```
 */
const DataTableComponent = (input: DataTableComponentProps) => {
  const resolvedProps =
    "tableProps" in input
      ? input.tableProps
      : "props" in input
        ? input.props
        : input;
  const {
    relationName,
    targetDate,
    rowKeyColumn = "id",
    onClickEvent,
    selectedRowColumn,
    selectedRowValue,
    rowLimit = DEFAULT_TABLE_ROW_LIMIT,
  } = resolvedProps;

  // get current locale/language
  const locale = useLocale() as Locale;
  const t = useTranslations("component_dataTable");


  // state variables and setters
  const [globalFilter, setGlobalFilter] = React.useState("");
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const selectedRowRef = useRef<HTMLTableRowElement>(null);

  const [sorting, setSorting] = useState<SortingState>([]); // can set initial sorting state here
  const handleGlobalFilterChange = useCallback((value: string | number) => {
    setGlobalFilter(String(value));
  }, []);


  // 1. Fetch relation-scoped metadata first so we only SELECT visible (and key) columns
  const metaLang = locale === "de" ? "de" : "en";
  const [isLoading_Metadata, rawColumnMetadata] = useGetJSONData(
    apiRoutes.columnMetadata({ relationName, lang: metaLang }),
  );

  const { metaData, visibleColumns, selectColumns, hasRelationMetadata } = useMemo(() => {
    const map: metaDataT = {};
    const visible: string[] = [];
    const knownCols = new Set<string>();

    if (Array.isArray(rawColumnMetadata) && rawColumnMetadata.length > 0) {
      for (const entry of rawColumnMetadata as ColumnMetadataRow[]) {
        const colName = typeof entry?.column_name === "string" ? entry.column_name : "";
        if (!colName) continue;
        knownCols.add(colName);
        const availability = Boolean(entry.availability);
        map[colName] = {
          valuename: colName,
          dimension: entry.dimension ?? "",
          description: entry.description ?? "",
          availability,
        };
        if (availability && !isHiddenTableColumnKey(colName)) {
          visible.push(colName);
        }
      }
    }

    const requiredKeys = [rowKeyColumn, selectedRowColumn].filter(
      (col): col is string =>
        typeof col === "string" && col.length > 0 && knownCols.has(col) && !visible.includes(col),
    );

    return {
      metaData: map,
      visibleColumns: visible,
      selectColumns: [...visible, ...requiredKeys],
      hasRelationMetadata: knownCols.size > 0,
    };
  }, [rawColumnMetadata, rowKeyColumn, selectedRowColumn]);

  // 2. Build the table data query URL once metadata has resolved:
  //    - If relation metadata exists and specifies visible columns, project only those (+ key cols)
  //    - If relation metadata has no entries at all, fall back to feature="ALL"
  //    - If metadata exists and hides every column, skip fetching table rows
  const tableDataURL = useMemo(() => {
    if (isLoading_Metadata) return "";
    if (hasRelationMetadata) {
      if (visibleColumns.length === 0) return "";
      return apiRoutes.fetchDbData({
        relationName,
        feature: "ALL",
        features: selectColumns,
        targetDate,
        limit: rowLimit,
      });
    }
    return apiRoutes.fetchDbData({
      relationName,
      feature: "ALL",
      targetDate,
      limit: rowLimit,
    });
  }, [isLoading_Metadata, hasRelationMetadata, visibleColumns.length, selectColumns, relationName, targetDate, rowLimit]);

  const [isLoading_TableData, rawTableData] = useGetJSONData(tableDataURL);
  const isLoading = isLoading_Metadata || isLoading_TableData;

  const { start: startMetadataLoading, stop: stopMetadataLoading } = useLoadingTask('Table Metadata');
  const { start: startTableLoading, stop: stopTableLoading } = useLoadingTask('Table Data');

  useEffect(() => {
    if (isLoading_Metadata) {
      startMetadataLoading();
    } else {
      stopMetadataLoading();
    }
  }, [isLoading_Metadata, startMetadataLoading, stopMetadataLoading]);

  useEffect(() => {
    if (isLoading_TableData) {
      startTableLoading();
    } else {
      stopTableLoading();
    }
  }, [isLoading_TableData, startTableLoading, stopTableLoading]);

  // *** SAFEGUARD 1: Default to empty object if rawTableData is null/undefined ***
  const tableData = (rawTableData || {}) as dbDATA;

  // *** SAFEGUARD 2: Extract response array safely ***
  
  const responseArray = tableData.response;
  const safeTableData: DataTableData[] = useMemo(() =>
    Array.isArray(responseArray) && responseArray.length > 0 
      ? responseArray 
      : EMPTY_ARRAY,
    [responseArray]
  );
  const hasData = safeTableData.length > 0;

  // Build columns from the database response and its metadata.
  const columns: ColumnDef<DataTableFeatures, DataTableData, any>[] = useMemo(() => {
    const columnDefs: ColumnDef<DataTableFeatures, DataTableData, any>[] = [];

    // If loading, we might return empty or specific skeleton columns (returning empty for now)
    if (isLoading) return columnDefs;

    // *** SAFEGUARD 3: Check explicitly for empty data ***
    if (!hasData) {
      columnDefs.push({
        header: "Information",
        accessorKey: "no_data", // This key matches the fallback data
        cell: () => "No data available",
        enableSorting: false,
      });
      return columnDefs;
    }

    // *** SAFEGUARD 4: Only access keys if data exists (prefer visible metadata order, then DB header) ***
    const columnKeys =
      visibleColumns.length > 0
        ? visibleColumns
        : Array.isArray(tableData.header) && tableData.header.length > 0
          ? tableData.header
          : Object.keys(safeTableData[0]);

    columnKeys.forEach((key) => {
      if (!isHiddenTableColumnKey(key)) {
        const colMeta = metaData[key];
        const isAvailable = colMeta?.availability === true || colMeta?.availability === undefined;
        if (isAvailable) {
          columnDefs.push({
            header: key,
            accessorKey: key,
            cell: (info) => formatCellValue(info.getValue()),
          });
        }
      }
    });
    return columnDefs;
  }, [isLoading, visibleColumns, safeTableData, hasData, tableData.header, metaData]);



  function handleRowClick(row: DataTableRow) {
    if(!hasData) return; // Prevent clicking on "No Data" row

    table.setRowSelection({ [row.id]: true });
    onClickEvent?.(row, row.id);
  }

  // *** setup table config **** //
  const table = useTable({
    features: dataTableFeatures,
    // *** SAFEGUARD 5: Ensure data matches the fallback column ***

    data: hasData ? safeTableData : NO_DATA_FALLBACK, 
    columns,
    getRowId: (row, index) => {
      const value: unknown = row[rowKeyColumn];
      const hasKey = (typeof value === "string" && value.length > 0)
        || (typeof value === "number" && Number.isFinite(value));
      const key = hasKey
        ? `key:${String(value)}`
        : `index:${index}`;
      return `${relationName}:${key}`;
    },
    enableMultiRowSelection: false,
    state: {
      globalFilter,
      sorting,
      rowSelection,
    },
    initialState: {
      pagination: {
        pageIndex: 0, //custom initial page index
        pageSize: 20, //custom default page size
      },
    },
    onSortingChange: setSorting,
    onRowSelectionChange: setRowSelection,
    onGlobalFilterChange: setGlobalFilter,
    globalFilterFn: "fuzzy",
    debugTable: false,
    debugHeaders: false,
    debugColumns: false,
  });


  const selectedRowId = Object.keys(rowSelection)[0];
  const pageIndex = table.state.pagination.pageIndex;
  const pageSize = table.state.pagination.pageSize;

  // Link an external selection to the source row independently of pagination.
  useEffect(() => {
    if (!hasData || !selectedRowColumn || selectedRowValue === undefined || selectedRowValue === "") return;

    const matchingRow = table.getCoreRowModel().rows.find(
      row => String(row.original?.[selectedRowColumn]) === String(selectedRowValue)
    );
    if (matchingRow && !rowSelection[matchingRow.id]) table.setRowSelection({ [matchingRow.id]: true });
  // useTable returns a new facade on render; the relation and source rows are the triggers.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasData, selectedRowColumn, selectedRowValue, safeTableData, relationName, rowKeyColumn]);

  // Keep the selected row on the correct page after selection, sorting, or filtering.
  useEffect(() => {
    if (!selectedRowId) return;
    const visibleIndex = table.getPrePaginatedRowModel().rows.findIndex(row => row.id === selectedRowId);
    if (visibleIndex < 0) return;
    const targetPage = Math.floor(visibleIndex / pageSize);
    if (targetPage !== table.state.pagination.pageIndex) table.setPageIndex(targetPage);
  // Current page and the useTable facade are excluded so manual pagination remains possible.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRowId, sorting, globalFilter, pageSize, safeTableData]);

  // Scroll only the table viewport after the selected row has rendered on its page.
  useEffect(() => {
    if (!selectedRowId || isLoading) return;
    const frame = requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      const selectedRow = selectedRowRef.current;
      if (!container || !selectedRow || !container.contains(selectedRow)) return;

      const containerRect = container.getBoundingClientRect();
      const rowRect = selectedRow.getBoundingClientRect();
      const headerHeight = container.querySelector("thead")?.getBoundingClientRect().height ?? 0;
      const visibleTop = containerRect.top + headerHeight;
      const visibleBottom = containerRect.top + container.clientHeight;
      if (rowRect.top >= visibleTop && rowRect.bottom <= visibleBottom) return;

      const centerOffset = Math.max(0, (container.clientHeight - headerHeight - rowRect.height) / 2);
      const top = container.scrollTop + rowRect.top - containerRect.top - headerHeight - centerOffset;
      const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
      container.scrollTo({ top: Math.max(0, top), behavior });
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedRowId, pageIndex, pageSize, sorting, globalFilter, safeTableData, isLoading]);


  // *** create the table **** //
  if (isLoading) {
    return <><div className="size-full p-2 relative flex flex-col">Loading...</div><LoadingSpinnerAnimation /></>;
  }
    return (
      <>     
      <div className="size-full p-2 relative flex flex-col">
      <div className="mb-2 flex justify-between gap-4">
          <DebouncedInput
            value={globalFilter ?? ""}
            onChange={handleGlobalFilterChange}
            placeholder={t?.rich('searchfield', {...t_richConfig})?.toString() || ''}
            disabled={!hasData}
            className={!hasData ? "opacity-50 cursor-not-allowed" : ""}
          />
          <Select
            value={String(table.state.pagination.pageSize)}
            onValueChange={(selectedValue) => {
              table.setPageSize(Number(selectedValue));
            }}
            disabled={!hasData}
          >
            <SelectTrigger className={`w-fit mr-1 ${!hasData ? 'opacity-50 cursor-not-allowed' : ''}`}>
              <SelectValue
                className="text-text-foreground"
                placeholder="size"
              />
            </SelectTrigger>
            <SelectContent className="bg-surface-light text-text-foreground">
              <SelectGroup>
                {[10, 20, 30, 40, 50].map((pageSize) => (
                  <SelectItem
                    className="text-text-foreground"
                    key={pageSize}
                    value={String(pageSize)}
                  >
                     {t?.rich('dropdown', {...t_richConfig})} {pageSize}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
       
            <Table
              containerRef={scrollContainerRef}
              containerClassName="min-h-0 flex-auto rounded-lg border border-surface"
            >
              <TableHeader className="min-h-10 border-b sticky top-0 border-surface-default bg-surface-default text-sm text-text-dark">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                        
                      return (
                        <TableHead
                          key={header.id}
                          colSpan={header.colSpan}
                          className="px-2.5 py-2 text-start font-semibold hover:bg-gray-300 transition-colors"
                        >
                          <div title={metaData && !('error' in metaData) ? metaData[header.column.id]?.description : undefined} 
                            className={cn(
                              "flex items-center gap-2",
                              "cursor-pointer",
                            )}
                            onClick={() => {
                              if (header.column.getCanSort()) {
                                header.column.toggleSorting();
                              }
                            }}
                          >
                            {flexRender(
                              header.column.columnDef.header,
                              header.getContext()
                            )}
                            {{
                              asc: <NavArrowUp className="h-4 w-4 stroke-2" />,
                              desc: <NavArrowDown className="h-4 w-4 stroke-2" />,
                            }[header.column.getIsSorted() as string] ?? null}
                          </div>
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>
    
              <TableBody className="group text-sm border-surface-default bg-surface-light dark:text-white">
                {table.getRowModel().rows.map((row) => (
                    <tr
                    onClick={() => handleRowClick(row)}
                    key={row.id}
                    ref={row.getIsSelected() ? selectedRowRef : null}
                    className={cn(
                      "border-b border-surface last:border-0 transition-colors",
                      !hasData
                        ? "cursor-not-allowed opacity-60"
                        : row.getIsSelected()
                          ? "bg-[#ffc46c] cursor-pointer"
                          : "bg-secondary-light hover:bg-primary-foreground cursor-pointer",
                    )}
                    >
                    {row.getVisibleCells().map((cell) => {
                      const cellValue = cell.getValue();
                      return (
                        <TableCell
                          key={cell.id}
                          className={cn(
                            "p-3 place-content-center",
                            typeof cellValue === "string" ? "text-left" : "text-center",
                          )}
                        >
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext(),
                          )}
                        </TableCell>
                      );
                    })}
                    </tr>
                ))}
              </TableBody>
            </Table>
         

          <div className="mt-2 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-1">
                <div className="text-sm ml-1 text-text-foreground">{t?.rich('page', {...t_richConfig})}</div>
                <div className="text-sm text-text-foreground">
                  {table.state.pagination.pageIndex + 1} {t?.rich('pageOf', {...t_richConfig})}{" "}
                  {table.getPageCount().toLocaleString()}
                </div>
              </span>
              {tableData.isTruncated && (
                <span className="text-xs text-text-foreground/70">
                  ({t("truncated", { count: (tableData.rowLimit ?? safeTableData.length).toLocaleString() })})
                </span>
              )}
            </div>
            <div className="flex items-center mb-1 gap-2">
              <Button
                variant="outline"
                color="secondary"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
              >
                {t?.rich('button_previous', {...t_richConfig})}
              </Button>
              <Button
                className="text-text-default mr-1"
                variant="outline"
                color="secondary"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
              >
                {t?.rich('button_next', {...t_richConfig})}
              </Button>
            </div>
          </div>

       
      </div>
            </>
    ); 


  }   
 

/** Default export for the database-backed data table. */
export default DataTableComponent;

