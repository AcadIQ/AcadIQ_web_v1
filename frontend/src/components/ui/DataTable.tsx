import type { ReactNode } from "react";
import { AlertMessage } from "./AlertMessage";

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: "left" | "right";
  render: (row: T) => ReactNode;
}

export interface DataTableProps<T> {
  caption: string;
  columns: DataTableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  emptyMessage?: string;
}

/**
 * Reusable accessible table supporting loading, error, and empty states.
 */
export function DataTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  loading = false,
  error = null,
  emptyMessage = "No records found.",
}: DataTableProps<T>) {
  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="p-6 space-y-2.5 animate-pulse"
      >
        <div className="h-4 w-40 rounded bg-[#E2E8F0]" />
        <div className="h-10 w-full rounded bg-[#F8FAFC]" />
        <div className="h-10 w-full rounded bg-[#F8FAFC]" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-5">
        <AlertMessage tone="error" message={error} />
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="px-5 py-10 text-center text-xs text-[#64748B]">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]/85 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className={`px-4 py-3 ${col.align === "right" ? "text-right" : "text-left"}`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E2E8F0] text-xs">
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              className="hover:bg-[#F8FAFC]/80 transition-colors"
            >
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`px-4 py-3.5 align-middle ${col.align === "right" ? "text-right" : "text-left"}`}
                >
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default DataTable;
