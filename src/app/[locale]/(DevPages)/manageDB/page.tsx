"use client";

import { useMemo, useState } from "react";
import { apiRoutes } from "@/app/api_routes";
import {
  clearCacheForUrl,
  clearDataCache,
  useGetJSONData,
} from "@/app/hooks/useFetchAndCache";
import { useUIContext } from "@/components/contexts/UIContext";

/**
 * Database-relation summary returned by the administration endpoint.
 *
 * @example
 * ```ts
 * const relation: Relation = {
 *   table_name: "aktuell_deutschland_sarscov2_infektionen_aggregated",
 *   row_count: 16,
 * };
 * ```
 */
interface Relation {
  /** Database relation identifier. */
  table_name: string;
  /** Number of rows currently stored in the relation. */
  row_count: number;
}

/** Returns the development database-relation inspection and deletion utility. */
export default function ManageDBPage() {
  const { setIsDemoModeDialogOpen, demoMode, configReady } = useUIContext();
  const [reloadKey, setReloadKey] = useState(0);
  const [deletingName, setDeletingName] = useState<string | null>(null);

  /* ───────── Fetch relations via shared JSON cache ───────── */
  const [loading, rawRelations] = useGetJSONData(apiRoutes.MANAGE_DB, true, reloadKey);

  const { relations, error } = useMemo<{ relations: Relation[]; error: string | null }>(() => {
    if (loading) {
      return {
        relations: Array.isArray(rawRelations) ? (rawRelations as unknown as Relation[]) : [],
        error: null,
      };
    }
    if (rawRelations.error) {
      return { relations: [], error: rawRelations.error };
    }
    if (!Array.isArray(rawRelations)) {
      return { relations: [], error: "Failed to fetch relations" };
    }
    return { relations: rawRelations as unknown as Relation[], error: null };
  }, [loading, rawRelations]);

  /* ───────── Delete handler ───────── */
  const handleDelete = async (name: string) => {
    if (!configReady) return;
    if (demoMode) {
      setIsDemoModeDialogOpen(true);
      return;
    }
    const confirmed = window.confirm(
      `Are you sure you want to permanently delete the table "${name}"?\n\nThis action cannot be undone.`
    );
    if (!confirmed) return;

    setDeletingName(name);
    try {
      const res = await fetch(
        apiRoutes.manageDbRelation({ relationName: name }),
        { method: "DELETE" }
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
      // Evict cached relation lists and any cached queries for the deleted table
      clearDataCache();
      setReloadKey((prev) => prev + 1);
    } catch (e: unknown) {
      alert(`Delete failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDeletingName(null);
    }
  };

  /* ───────── Render ───────── */
  return (
    <div className="min-h-[80vh] flex flex-col items-center bg-gray-50 p-6 pt-12">
      <div className="w-full max-w-4xl">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-800">
            Manage Database
          </h1>
          <p className="mt-2 text-gray-500">
            View and manage database relations. Protected system tables are
            hidden.
          </p>
        </div>

        {/* Reload button */}
        <div className="mb-4 flex justify-end">
          <button
            onClick={() => {
              clearCacheForUrl(apiRoutes.MANAGE_DB);
              setReloadKey((prev) => prev + 1);
            }}
            disabled={loading}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow hover:bg-blue-700 transition-colors disabled:opacity-50"
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
        </div>

        {/* Error */}
        {error && (
          <div className="mb-4 rounded-lg border border-red-300 bg-red-50 p-4 text-red-700">
            {error}
          </div>
        )}

        {/* Table */}
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-100 text-xs uppercase tracking-wider text-gray-600">
              <tr>
                <th className="px-6 py-3">Table Name</th>
                <th className="px-6 py-3 text-right">≈ Row Count</th>
                <th className="px-6 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading && relations.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-6 py-10 text-center text-gray-400">
                    Loading relations…
                  </td>
                </tr>
              ) : relations.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-6 py-10 text-center text-gray-400">
                    No relations found.
                  </td>
                </tr>
              ) : (
                relations.map((rel) => (
                  <tr
                    key={rel.table_name}
                    className="hover:bg-gray-50 transition-colors"
                  >
                    <td className="px-6 py-4 font-medium text-gray-800">
                      {rel.table_name}
                    </td>
                    <td className="px-6 py-4 text-right tabular-nums text-gray-600">
                      {rel.row_count.toLocaleString()}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <button
                        onClick={() => handleDelete(rel.table_name)}
                        disabled={!configReady || deletingName === rel.table_name}
                        className="rounded-lg bg-red-500 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-red-600 transition-colors disabled:opacity-50"
                      >
                        {deletingName === rel.table_name
                          ? "Deleting…"
                          : "Delete"}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Footer note */}
        <p className="mt-4 text-xs text-gray-400">
          Row counts are approximate (based on PostgreSQL statistics). Protected
          system tables are not shown.
        </p>
      </div>
    </div>
  );
}
