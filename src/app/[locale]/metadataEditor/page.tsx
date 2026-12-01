"use client";

import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { apiRoutes } from "@/app/api_routes";
import { clearCacheForUrl, useGetJSONData } from "@/app/hooks/useFetchAndCache";
import { useUIContext } from "@/components/contexts/UIContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */
/**
 * Editable localized scientific metadata for one database column.
 *
 * @example
 * ```ts
 * const metadata: ColumnMeta = {
 *   columnName: "mosquito_amount",
 *   datatype: "int",
 *   dimension: "observations",
 *   description: "Aedes albopictus observations",
 *   availability: true,
 * };
 * ```
 */
interface ColumnMeta {
  /** Database column identifier. */
  columnName: string;
  /** Backend datatype name. */
  datatype: string;
  /** Physical or count unit displayed with the field. */
  dimension: string;
  /** Localized explanation of the field. */
  description: string;
  /** Whether the column is enabled for visualization. */
  availability: boolean;
}

const DATATYPE_OPTIONS = ["string", "float", "int", "date"];

/* ------------------------------------------------------------------ */
/*  Page Component                                                     */
/* ------------------------------------------------------------------ */
/**
 * Renders the localized editor for per-relation, per-language column metadata.
 *
 * @returns Relation and language selectors plus editable metadata records.
 *
 * @remarks
 * Database mutations are disabled in demo mode and instead open the deployment restriction dialog.
 */
export default function MetadataEditorPage() {
  const t = useTranslations("page_metadata");
  const locale = useLocale();
  const { setIsDemoModeDialogOpen, demoMode, configReady } = useUIContext();

  // ── state ──────────────────────────────────────────────────────────
  const [selectedRelation, setSelectedRelation] = useState("");
  const [lang, setLang] = useState<"en" | "de">(locale === "de" ? "de" : "en");
  const [draft, setDraft] = useState<{ key: string; rows: ColumnMeta[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; msg: string } | null>(null);

  // ── load relations list, DB columns, and saved metadata via shared cache ──
  const [isLoadingRelations, rawRelations] = useGetJSONData(apiRoutes.GET_LIST_OF_DATASETS);
  const relations = useMemo(() => {
    if (
      isLoadingRelations ||
      !rawRelations ||
      typeof rawRelations !== "object" ||
      Array.isArray(rawRelations) ||
      rawRelations.error
    ) {
      return [];
    }
    return Object.keys(rawRelations)
      .filter((n) => n !== "User" && n !== "Test" && !n.startsWith("column_metadata_"))
      .sort();
  }, [isLoadingRelations, rawRelations]);

  const columnsUrl = selectedRelation
    ? apiRoutes.fetchDbColumnNames({ relationName: selectedRelation })
    : "";
  const metadataUrl = selectedRelation
    ? apiRoutes.columnMetadata({ relationName: selectedRelation, lang })
    : "";

  const [isLoadingColumns, rawColumns] = useGetJSONData(columnsUrl, Boolean(selectedRelation));
  const [isLoadingMetadata, rawMetadata] = useGetJSONData(metadataUrl, Boolean(selectedRelation));
  const loading = Boolean(selectedRelation) && (isLoadingColumns || isLoadingMetadata);

  const selectionKey = selectedRelation ? `${selectedRelation}:${lang}` : "";

  const loadedRows = useMemo<ColumnMeta[]>(() => {
    if (!selectedRelation || loading) return [];
    if (!Array.isArray(rawColumns) || !Array.isArray(rawMetadata)) return [];

    const dbCols = (rawColumns as unknown as string[]).filter((c) => c !== "id");
    const savedMeta: ColumnMeta[] = (
      rawMetadata as unknown as Array<{
        column_name: string;
        datatype: string;
        dimension?: string | null;
        description?: string | null;
        availability?: boolean;
      }>
    ).map((d) => ({
      columnName: d.column_name,
      datatype: d.datatype,
      dimension: d.dimension ?? "",
      description: d.description ?? "",
      availability: Boolean(d.availability),
    }));

    const savedMap = new Map(savedMeta.map((m) => [m.columnName, m]));
    return dbCols.map((col) => {
      const saved = savedMap.get(col);
      if (saved) return saved;
      return {
        columnName: col,
        datatype: "string",
        dimension: "",
        description: "",
        availability: false,
      };
    });
  }, [selectedRelation, loading, rawColumns, rawMetadata]);

  const rows = draft?.key === selectionKey ? draft.rows : loadedRows;

  const loadError = useMemo<string | null>(() => {
    if (!isLoadingRelations && rawRelations.error) {
      return rawRelations.error;
    }
    if (selectedRelation && !loading) {
      if (rawColumns.error) return rawColumns.error;
      if (!Array.isArray(rawColumns)) return "Failed to fetch columns";
      if (rawMetadata.error) return rawMetadata.error;
      if (!Array.isArray(rawMetadata)) return "Failed to fetch column metadata";
    }
    return null;
  }, [isLoadingRelations, rawRelations, selectedRelation, loading, rawColumns, rawMetadata]);

  const displayedFeedback = feedback ?? (loadError ? { type: "error" as const, msg: loadError } : null);

  // ── update a single field ──────────────────────────────────────────
  const updateRow = <K extends keyof ColumnMeta>(idx: number, field: K, value: ColumnMeta[K]) => {
    setDraft((prev) => {
      const base = prev?.key === selectionKey ? prev.rows : loadedRows;
      return {
        key: selectionKey,
        rows: base.map((r, i) => (i === idx ? { ...r, [field]: value } : r)),
      };
    });
  };

  // ── save all ───────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!configReady) return;
    if (demoMode) {
      setIsDemoModeDialogOpen(true);
      return;
    }
    if (!selectedRelation) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch(apiRoutes.COLUMN_METADATA, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lang,
          relationName: selectedRelation,
          columns: rows,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        clearCacheForUrl(metadataUrl);
        clearCacheForUrl(apiRoutes.getDatasetsMetadata({ LANGID: lang }));
        setFeedback({ type: "success", msg: t("saveSuccess") });
      } else {
        setFeedback({ type: "error", msg: data.error || t("saveError") });
      }
    } catch (e: unknown) {
      setFeedback({ type: "error", msg: e instanceof Error ? e.message : t("saveError") });
    } finally {
      setSaving(false);
    }
  };

  /* ================================================================ */
  /*  Render                                                           */
  /* ================================================================ */
  return (
    <div className="min-h-[75vh] bg-gray-100 p-6">
      <div className="mx-auto max-w-6xl rounded-lg bg-white p-6 shadow-lg md:p-8">
        <h1 className="mb-6 text-2xl font-bold">{t("heading")}</h1>

        {/* ── Toolbar: relation + language selectors ─────────────── */}
        <div className="mb-6 flex flex-wrap items-end gap-4">
          {/* Relation */}
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-gray-600">{t("relation")}</label>
            <Select value={selectedRelation} onValueChange={(value) => {
              setSelectedRelation(value);
              setFeedback(null);
            }}>
              <SelectTrigger className="w-72">
                <SelectValue placeholder={t("selectRelation")} />
              </SelectTrigger>
              <SelectContent>
                {relations.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Language */}
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-gray-600">{t("language")}</label>
            <Select value={lang} onValueChange={(value) => {
              setLang(value as "en" | "de");
              if (selectedRelation) {
                setFeedback(null);
              }
            }}>
              <SelectTrigger className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="en">English</SelectItem>
                <SelectItem value="de">Deutsch</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Spacer */}
          <div className="flex-1" />

          {/* Save */}
          <Button onClick={handleSave} disabled={!configReady || !selectedRelation || saving}>
            {saving ? t("saving") : t("save")}
          </Button>
        </div>

        {/* Feedback */}
        {displayedFeedback && (
          <div
            className={`mb-4 rounded-md p-3 text-sm ${
              displayedFeedback.type === "success"
                ? "bg-green-50 text-green-700 border border-green-200"
                : "bg-red-50 text-red-700 border border-red-200"
            }`}
          >
            {displayedFeedback.msg}
          </div>
        )}

        {/* ── Table ─────────────────────────────────────────────── */}
        {selectedRelation ? (
          loading ? (
            <p className="text-center text-sm text-gray-400">{t("loading")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b bg-gray-50 text-left text-gray-600">
                    <th className="px-3 py-2 font-medium">{t("columnName")}</th>
                    <th className="px-3 py-2 font-medium">{t("datatype")}</th>
                    <th className="px-3 py-2 font-medium">{t("dimension")}</th>
                    <th className="px-3 py-2 font-medium">{t("description")}</th>
                    <th className="px-3 py-2 font-medium text-center">{t("availability")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, idx) => (
                    <tr key={row.columnName} className="border-b hover:bg-gray-50/80 transition-colors">
                      {/* Column name (read-only, from DB) */}
                      <td className="px-3 py-2">
                        <span className="inline-block rounded bg-gray-100 px-2 py-1 font-mono text-xs text-gray-700">
                          {row.columnName}
                        </span>
                      </td>

                      {/* Datatype */}
                      <td className="px-3 py-2">
                        <Select value={row.datatype} onValueChange={(v) => updateRow(idx, "datatype", v)}>
                          <SelectTrigger className="w-28">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {DATATYPE_OPTIONS.map((dt) => (
                              <SelectItem key={dt} value={dt}>
                                {dt}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>

                      {/* Dimension */}
                      <td className="px-3 py-2">
                        <Input
                          value={row.dimension}
                          onChange={(e) => updateRow(idx, "dimension", e.target.value)}
                          className="w-28"
                        />
                      </td>

                      {/* Description */}
                      <td className="px-3 py-2">
                        <Textarea
                          value={row.description}
                          onChange={(e) => updateRow(idx, "description", e.target.value)}
                          className="resize-y w-full min-w-50"
                        />
                      </td>

                      {/* Availability */}
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          checked={row.availability}
                          onChange={(e) => updateRow(idx, "availability", e.target.checked)}
                          className="h-4 w-4 accent-purple-700"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === 0 && (
                <p className="mt-4 text-center text-sm text-gray-400">
                  {t("noColumns")}
                </p>
              )}
            </div>
          )
        ) : (
          <p className="text-center text-gray-400">{t("selectRelationPrompt")}</p>
        )}
      </div>
    </div>
  );
}
