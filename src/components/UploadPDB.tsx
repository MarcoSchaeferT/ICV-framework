"use client";

import { useState, useCallback, useEffect, useMemo } from "react";
import { useDropzone } from "react-dropzone";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useUIContext } from "./contexts/UIContext";
import {
  fetchPdbStructureList,
  type PdbStructureRecord,
} from "./contexts/MolVisContext";
import { Progress } from "@/components/ui/progress";
import { X, Upload, FileIcon, AlertTriangle } from "lucide-react";
import { Check } from "iconoir-react";
import { PrintDataLoadingErrors } from "@/app/helpers";
import { apiRoutes } from "@/app/api_routes";
import { clearDataCache } from "@/app/hooks/useFetchAndCache";
import { useTranslations } from "next-intl";

const STATUS_POLL_INTERVAL_MS = 1000;
const STATUS_POLL_MAX_FAILURES = 5;
const STATUS_POLL_MAX_BACKOFF_MS = 5000;

interface ProcessedUploadItem {
  fileName: string;
  isZip: boolean;
  status: "stored" | "updated" | "extracted";
  updatedFiles: string[];
  unmatchedFiles: string[];
}

function getFilenameStem(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function uploadFileWithProgress(
  url: string,
  file: File,
  onProgress: (percent: number) => void
): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const formData = new FormData();
    formData.append("files", file);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Number(((event.loaded / event.total) * 100).toFixed(1)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 400) {
        let errDetail = `Server returned HTTP ${xhr.status} ${xhr.statusText || ""}`.trim();
        const resErr =
          xhr.response && typeof xhr.response === "object"
            ? (xhr.response as Record<string, unknown>).error
            : undefined;
        if (resErr) errDetail = String(resErr);
        resolve({ error: errDetail });
      } else if (!xhr.response) {
        resolve({ error: `Server returned HTTP ${xhr.status} with empty/non-JSON response` });
      } else {
        resolve(xhr.response as Record<string, unknown>);
      }
    };
    xhr.onerror = () =>
      resolve({ error: "Network connection lost or server unreachable during upload transfer" });
    xhr.onabort = () => resolve({ error: "Upload aborted by user" });
    xhr.send(formData);
  });
}

function extractStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((e): e is string => typeof e === "string" && e.length > 0)
    : [];
}

// Shared upload card used for both PDB structure uploads and score-matrix CSV/ZIP uploads.
function BasePdbUploadCard({
  mode,
  structures,
  isLoadingStructures,
  onStructuresUpdated,
}: {
  mode: "pdb" | "scoreMatrix";
  structures: PdbStructureRecord[];
  isLoadingStructures: boolean;
  onStructuresUpdated: () => void;
}) {
  const t = useTranslations("page_upload_pdb");
  const { setIsDemoModeDialogOpen, demoMode } = useUIContext();
  const isMatrixMode = mode === "scoreMatrix";

  const [files, setFiles] = useState<File[]>([]);
  const [showOverwriteConfirm, setShowOverwriteConfirm] = useState(false);
  const [curFile, setCurFile] = useState<string>("");
  const [processedFiles, setProcessedFiles] = useState<ProcessedUploadItem[]>([]);
  const [collectErrors, setCollectErrors] = useState<string[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [transferProgress, setTransferProgress] = useState<number>(0);
  const [dbProgress, setDbProgress] = useState<number>(0);
  const [phase, setPhase] = useState<"idle" | "transfer" | "db" | "complete">("idle");
  const [complete, setComplete] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadResponse, setUploadResponse] = useState<Record<string, string>>();

  const existingFilenames = useMemo(
    () => new Set(structures.map((item) => item.filename)),
    [structures]
  );

  const structureByStem = useMemo(() => {
    const map = new Map<string, PdbStructureRecord>();
    for (const item of structures) {
      const prev = map.get(item.structure_name);
      map.set(item.structure_name, {
        ...item,
        has_score_matrix: Boolean(prev?.has_score_matrix || item.has_score_matrix),
      });
    }
    return map;
  }, [structures]);

  const unmatchedCsvFiles = useMemo(
    () =>
      isMatrixMode
        ? files.filter(
            (f) =>
              !f.name.toLowerCase().endsWith(".zip") &&
              !structureByStem.has(getFilenameStem(f.name))
          )
        : [],
    [files, isMatrixMode, structureByStem]
  );

  const conflictingFiles = useMemo(
    () =>
      files.filter((file) => {
        if (file.name.toLowerCase().endsWith(".zip")) return false;
        return isMatrixMode
          ? structureByStem.get(getFilenameStem(file.name))?.has_score_matrix === true
          : existingFilenames.has(file.name);
      }),
    [files, isMatrixMode, structureByStem, existingFilenames]
  );

  const nonConflictingFiles = useMemo(
    () =>
      files.filter((file) => {
        if (file.name.toLowerCase().endsWith(".zip")) return true;
        if (isMatrixMode) {
          const match = structureByStem.get(getFilenameStem(file.name));
          return match !== undefined && !match.has_score_matrix;
        }
        return !existingFilenames.has(file.name);
      }),
    [files, isMatrixMode, structureByStem, existingFilenames]
  );

  const updatedFiles = useMemo(
    () => Array.from(new Set(processedFiles.flatMap((item) => item.updatedFiles))),
    [processedFiles]
  );

  const skippedUnmatchedFiles = useMemo(
    () => Array.from(new Set(processedFiles.flatMap((item) => item.unmatchedFiles))),
    [processedFiles]
  );

  const validateFile = useCallback(
    (file: File) => {
      const lower = file.name.toLowerCase();
      const validExt = isMatrixMode
        ? lower.endsWith(".csv") || lower.endsWith(".zip")
        : lower.endsWith(".pdb") || lower.endsWith(".ent") || lower.endsWith(".zip");
      if (!validExt) {
        alert(
          `${file.name}: ${
            isMatrixMode ? t("scoreMatrix.invalidExtension") : t("feedback.invalidExtension")
          }`
        );
        return false;
      }
      if (file.size > 1000 * 1024 * 1024) {
        alert(`${file.name} ${t("feedback.fileTooLarge")}`);
        return false;
      }
      if (file.name.length >= 120) {
        alert(`${file.name}: ${t("feedback.fileNameTooLong")}`);
        return false;
      }
      return true;
    },
    [isMatrixMode, t]
  );

  const onDrop = useCallback(
    (acceptedFiles: File[]) => {
      const validFiles = acceptedFiles.filter(validateFile);
      setFiles((previous) => [...previous, ...validFiles]);
      setShowOverwriteConfirm(false);
      setComplete(false);
      setUploadProgress(0);
      setDbProgress(0);
      setProcessedFiles([]);
      setUploadResponse(undefined);
      setCollectErrors([]);
    },
    [validateFile]
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    disabled: isUploading,
    accept: isMatrixMode
      ? {
          "text/csv": [".csv"],
          "text/plain": [".csv"],
          "application/zip": [".zip"],
          "application/x-zip-compressed": [".zip"],
        }
      : {
          "chemical/x-pdb": [".pdb", ".ent"],
          "text/plain": [".pdb", ".ent"],
          "application/zip": [".zip"],
          "application/x-zip-compressed": [".zip"],
        },
  });

  const removeFile = (file: File) => {
    setFiles((previous) => previous.filter((item) => item !== file));
    setShowOverwriteConfirm(false);
  };

  const removeUnmatchedFiles = () => {
    const unmatchedSet = new Set(unmatchedCsvFiles);
    setFiles((previous) => previous.filter((item) => !unmatchedSet.has(item)));
    setShowOverwriteConfirm(false);
  };

  const startUpload = async (queuedFiles: File[]) => {
    if (isUploading || queuedFiles.length === 0) return;

    let uploadFailed = false;
    const errPrefix = isMatrixMode ? t("scoreMatrix.error") : t("feedback.error");
    const recordFailure = (detail: string) => {
      setUploadResponse({ error: `${errPrefix}: ${detail}` });
      setCollectErrors((prev) => [...prev, detail]);
      uploadFailed = true;
    };

    setShowOverwriteConfirm(false);
    setIsUploading(true);
    setProcessedFiles([]);
    setUploadResponse({});
    setCollectErrors([]);
    setComplete(false);
    setDbProgress(0);

    async function watchProgress(uploadId: string) {
      let consecutiveFailures = 0;

      while (true) {
        let status: {
          progress: number;
          error: string;
          phase?: "db" | "country" | "complete";
          db_progress?: number;
        };

        try {
          const response = await fetch(apiRoutes.uploadStatus({ id: uploadId }), {
            cache: "no-store",
          });
          if (!response.ok) {
            throw new Error(`Upload status returned HTTP ${response.status}`);
          }
          status = await response.json();
          if (typeof status.progress !== "number" || typeof status.error !== "string") {
            throw new Error("Upload status response is incomplete");
          }
          consecutiveFailures = 0;
        } catch (pollError) {
          consecutiveFailures += 1;
          console.warn(
            `Upload status request failed (${consecutiveFailures}/${STATUS_POLL_MAX_FAILURES})`,
            pollError
          );
          if (consecutiveFailures >= STATUS_POLL_MAX_FAILURES) {
            throw new Error(t("feedback.progressStatusUnavailable"));
          }
          const retryDelay = Math.min(
            STATUS_POLL_INTERVAL_MS * 2 ** (consecutiveFailures - 1),
            STATUS_POLL_MAX_BACKOFF_MS
          );
          await new Promise((resolve) => setTimeout(resolve, retryDelay));
          continue;
        }

        if (status.phase === "db" || status.phase === "complete") {
          setPhase(status.phase);
        }
        if (typeof status.db_progress === "number") {
          setDbProgress(Number(status.db_progress.toFixed(2)));
        }
        if (status.error !== "false") {
          clearDataCache();
          recordFailure(status.error);
          return false;
        }
        const progress = Number(status.progress.toFixed(2));
        setUploadProgress(progress);
        if (progress === 100) {
          clearDataCache();
          setPhase("complete");
          return true;
        }
        await new Promise((resolve) => setTimeout(resolve, STATUS_POLL_INTERVAL_MS));
      }
    }

    const endpoint = isMatrixMode
      ? apiRoutes.UPLOAD_PDB_SCORE_MATRICES
      : apiRoutes.UPLOAD_PDB_FILE;

    for (const file of queuedFiles) {
      setCurFile(file.name);
      setPhase("transfer");
      setTransferProgress(0);
      setDbProgress(0);
      setUploadProgress(1);
      try {
        const jsonResponse = await uploadFileWithProgress(
          endpoint,
          file,
          setTransferProgress
        );

        const postError = jsonResponse["error"] as string | undefined;
        const uploadId = jsonResponse["upload_id"] as string | undefined;

        if (postError || !uploadId) {
          recordFailure(postError || "Upload failed: no response from server");
          break;
        }

        const isZip = file.name.toLowerCase().endsWith(".zip");
        const existingList = extractStrings(jsonResponse["existing_files"]);
        const existingFromServer =
          existingList.length > 0
            ? existingList
            : jsonResponse["entry_exists"] === true && !isZip
              ? [file.name]
              : [];
        const unmatchedFromServer = extractStrings(jsonResponse["unmatched_files"]);

        const itemStatus: ProcessedUploadItem["status"] = isZip
          ? "extracted"
          : existingFromServer.length > 0
            ? "updated"
            : "stored";

        setPhase("db");
        if (!(await watchProgress(uploadId))) break;

        setProcessedFiles((previous) => [
          ...previous,
          {
            fileName: file.name,
            isZip,
            status: itemStatus,
            updatedFiles: existingFromServer,
            unmatchedFiles: unmatchedFromServer,
          },
        ]);
      } catch (uploadError) {
        const errorDetail =
          uploadError instanceof Error
            ? uploadError.message
            : t("feedback.progressStatusUnavailable");
        recordFailure(`${file.name}: ${errorDetail}`);
        break;
      }
    }

    if (!uploadFailed) {
      setUploadResponse({
        SUCCESS: isMatrixMode ? t("scoreMatrix.success") : t("feedback.success"),
      });
    }
    setFiles((previous) => previous.filter((file) => !queuedFiles.includes(file)));
    setCurFile("");
    setUploadProgress(0);
    setTransferProgress(0);
    setDbProgress(0);
    setPhase("idle");
    setComplete(true);
    setIsUploading(false);
    onStructuresUpdated();
  };

  const handleUpload = async () => {
    if (isUploading || files.length === 0 || unmatchedCsvFiles.length > 0) return;
    if (demoMode) {
      setIsDemoModeDialogOpen(true);
      return;
    }
    if (conflictingFiles.length > 0 && !showOverwriteConfirm) {
      setShowOverwriteConfirm(true);
      return;
    }
    await startUpload(files);
  };

  const handleUploadNewOnly = async () => {
    if (isUploading || nonConflictingFiles.length === 0) return;
    const filesToUpload = nonConflictingFiles;
    setFiles(filesToUpload);
    await startUpload(filesToUpload);
  };

  const getProcessedStatusLabel = (item: ProcessedUploadItem) => {
    if (item.status === "updated") return t("feedback.statusUpdated");
    if (item.status === "stored") return t("feedback.statusStored");
    if (item.updatedFiles.length > 0) {
      return t("feedback.statusExtractedWithUpdates", {
        count: item.updatedFiles.length,
      });
    }
    return t("feedback.statusExtracted");
  };

  return (
    <Card className="w-full max-w-md mx-auto">
      <CardHeader>
        <CardTitle className="text-center text-2xl py-4">
          {isMatrixMode ? t.rich("scoreMatrix.heading") : t.rich("heading")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 px-4">
        {isMatrixMode && !isLoadingStructures && structures.length === 0 && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 text-center">
            {t("scoreMatrix.uploadPdbFirstHint")}
          </div>
        )}
        <div
          {...getRootProps()}
          className={`border-2 border-dashed rounded-lg p-4 text-center cursor-pointer transition-colors ${
            isDragActive
              ? "border-primary bg-primary/10"
              : "border-gray-300 hover:border-primary"
          }`}
        >
          <input {...getInputProps()} />
          {isDragActive ? (
            <p>
              {isMatrixMode
                ? t.rich("scoreMatrix.dropZoneIsDragActive")
                : t.rich("dropZoneIsDragActive")}
            </p>
          ) : (
            <p>{isMatrixMode ? t.rich("scoreMatrix.dropZone") : t.rich("dropZone")}</p>
          )}
        </div>
        {files.length > 0 && (
          <div className="space-y-2">
            {files.map((file, index) => {
              const isZip = file.name.toLowerCase().endsWith(".zip");
              const match =
                isMatrixMode && !isZip
                  ? structureByStem.get(getFilenameStem(file.name))
                  : undefined;
              const isUnmatched = isMatrixMode && !isZip && match === undefined;
              const willOverwrite =
                !isZip &&
                (isMatrixMode
                  ? match?.has_score_matrix === true
                  : existingFilenames.has(file.name));
              const isMatchedNew =
                isMatrixMode && !isZip && match !== undefined && !match.has_score_matrix;

              return (
                <div
                  key={`${file.name}-${file.size}-${index}`}
                  className={`flex items-center justify-between rounded px-2 py-1 ${
                    isUnmatched
                      ? "bg-red-50 border border-red-300"
                      : willOverwrite
                        ? "bg-amber-50 border border-amber-300"
                        : "bg-gray-100"
                  }`}
                >
                  <div className="flex items-center space-x-2 min-w-0">
                    <FileIcon className="h-4 w-4 shrink-0" />
                    <span className="text-sm truncate max-w-xs" title={file.name}>
                      {file.name}
                    </span>
                    <span className="text-xs text-slate-500 shrink-0">
                      ({formatFileSize(file.size)})
                    </span>
                    {isUnmatched && (
                      <span className="text-xs font-medium text-red-800 bg-red-200/80 rounded px-1.5 py-0.5 shrink-0">
                        {t("scoreMatrix.noMatchingPdbBadge")}
                      </span>
                    )}
                    {willOverwrite && (
                      <span className="text-xs font-medium text-amber-800 bg-amber-200/80 rounded px-1.5 py-0.5 shrink-0">
                        {isMatrixMode
                          ? t("scoreMatrix.matrixExistsBadge")
                          : t("feedback.alreadyExistsBadge")}
                      </span>
                    )}
                    {isMatchedNew && (
                      <span className="text-xs font-medium text-emerald-800 bg-emerald-200/80 rounded px-1.5 py-0.5 shrink-0">
                        {t("scoreMatrix.matchedPdbBadge")}
                      </span>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    className="bg-indigo-600 hover:bg-indigo-500 shrink-0"
                    size="sm"
                    onClick={() => removeFile(file)}
                    disabled={isUploading}
                  >
                    <X className="h-4 w-4 text-white" />
                  </Button>
                </div>
              );
            })}
          </div>
        )}
        {unmatchedCsvFiles.length > 0 && !isUploading && (
          <div className="rounded-lg border border-red-300 bg-red-50 p-3 space-y-2 text-sm text-red-950">
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-700" />
              <div className="space-y-1.5 min-w-0">
                <p className="font-medium">{t("scoreMatrix.unmatchedBlockedPrompt")}</p>
                <div className="flex flex-wrap gap-1">
                  {unmatchedCsvFiles.map((file, idx) => (
                    <span
                      key={`${file.name}-${idx}`}
                      className="rounded bg-red-200/70 px-1.5 py-0.5 text-xs font-mono break-all"
                    >
                      {file.name}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={removeUnmatchedFiles}
            >
              {t("scoreMatrix.removeUnmatched")}
            </Button>
          </div>
        )}
        {showOverwriteConfirm &&
          unmatchedCsvFiles.length === 0 &&
          conflictingFiles.length > 0 &&
          !isUploading && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-sm text-amber-950">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                <div className="space-y-1.5 min-w-0">
                  <p className="font-medium">
                    {isMatrixMode
                      ? t("scoreMatrix.overwritePrompt")
                      : t("feedback.overwritePrompt")}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {conflictingFiles.map((file, idx) => (
                      <span
                        key={`${file.name}-${idx}`}
                        className="rounded bg-amber-200/70 px-1.5 py-0.5 text-xs font-mono break-all"
                      >
                        {file.name}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button type="button" size="sm" onClick={() => void startUpload(files)}>
                  {t("feedback.confirmOverwrite")}
                </Button>
                {nonConflictingFiles.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleUploadNewOnly()}
                  >
                    {t("feedback.uploadNewOnly")}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowOverwriteConfirm(false)}
                >
                  {t("feedback.cancelOverwrite")}
                </Button>
              </div>
            </div>
          )}
        {(complete || uploadProgress > 0) && processedFiles.length > 0 && (
          <div className="space-y-2">
            <div className="content-start text-slate-600">
              {t.rich("feedback.progressProcessed")}:
            </div>
            {processedFiles.map((item, index) => {
              const hasWarnings =
                item.updatedFiles.length > 0 || item.unmatchedFiles.length > 0;
              return (
                <div
                  key={`${item.fileName}-${index}`}
                  className={`flex items-center justify-between gap-2 rounded px-2 py-1 ${
                    hasWarnings
                      ? "bg-amber-50 border border-amber-300 text-amber-950"
                      : "bg-emerald-100"
                  }`}
                  title={item.fileName}
                >
                  <div className="flex items-center space-x-2 min-w-0">
                    <FileIcon className="h-4 w-4 shrink-0" />
                    <span className="text-sm truncate max-w-xs">{item.fileName}</span>
                  </div>
                  <span className="text-xs sm:text-sm font-medium shrink-0">
                    {getProcessedStatusLabel(item)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {(complete || uploadProgress > 0) && updatedFiles.length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-1.5 text-sm text-amber-950">
            <div className="font-medium">
              {isMatrixMode
                ? t("scoreMatrix.updatedFilesHeading", { count: updatedFiles.length })
                : t("feedback.updatedFilesHeading", { count: updatedFiles.length })}
            </div>
            <div className="flex flex-wrap gap-1">
              {updatedFiles.map((name) => (
                <span
                  key={name}
                  className="rounded bg-amber-200/70 px-1.5 py-0.5 text-xs font-mono break-all"
                >
                  {name}
                </span>
              ))}
            </div>
          </div>
        )}
        {(complete || uploadProgress > 0) && skippedUnmatchedFiles.length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-1.5 text-sm text-amber-950">
            <div className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                {t("scoreMatrix.skippedUnmatchedHeading", {
                  count: skippedUnmatchedFiles.length,
                })}
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {skippedUnmatchedFiles.map((name) => (
                <span
                  key={name}
                  className="rounded bg-amber-200/70 px-1.5 py-0.5 text-xs font-mono break-all"
                >
                  {name}
                </span>
              ))}
            </div>
          </div>
        )}
        {curFile !== "" && (
          <div className="content-start truncate max-w-xl text-slate-600">
            {t.rich("feedback.progressWorkingOn")}: <i>{curFile}</i>
          </div>
        )}
        {(complete || uploadProgress > 0) && files.length !== 0 && (
          <div className="space-y-1">
            <div className="flex truncate max-w-xl items-center space-x-2">
              {t.rich("feedback.progressText")}
              {phase !== "transfer" ? <Check /> : <LoadingSpinner />}
            </div>
            <Progress
              value={phase === "transfer" ? transferProgress : 100}
              className="w-full"
            />
            <div className="text-center text-xs text-slate-600">
              {phase === "transfer" ? transferProgress : 100}%
            </div>
          </div>
        )}
        {(complete || phase === "db" || phase === "complete") && files.length !== 0 && (
          <div className="space-y-1">
            <div className="flex truncate max-w-xl items-center space-x-2">
              {t.rich("feedback.progressDBIntegration")}
              {!complete && phase === "db" ? <LoadingSpinner /> : <Check />}
            </div>
            <Progress value={dbProgress} className="w-full" />
            <div className="text-center text-xs text-slate-600">{dbProgress}%</div>
          </div>
        )}
        {!showOverwriteConfirm && (
          <Button
            onClick={handleUpload}
            className="w-full"
            disabled={files.length === 0 || isUploading || unmatchedCsvFiles.length > 0}
          >
            <Upload className="mr-2 h-4 w-4" />
            {uploadProgress > 0
              ? t.rich("feedback.progressText")
              : isMatrixMode
                ? t.rich("scoreMatrix.ButtonUpload")
                : t.rich("ButtonUpload")}
          </Button>
        )}
        {complete && uploadResponse && files.length === 0 && (
          <div
            className={`text-center border-2 border-solid rounded-lg p-4 ${
              uploadResponse.error
                ? "text-red-500 bg-red-100"
                : "text-emerald-700 bg-emerald-100"
            }`}
          >
            {uploadResponse.error ? <>{uploadResponse.error}</> : <>{uploadResponse.SUCCESS}</>}
          </div>
        )}
        <div className="h-1" />
        {collectErrors.length > 0 && (
          <PrintDataLoadingErrors listOfErrors={collectErrors} position="relative" />
        )}
      </CardContent>
    </Card>
  );
}

/** Side-by-side PDB structure (.pdb/.ent/.zip) and score-matrix (.csv/.zip) upload cards. */
export default function PDBUploadForm() {
  const [structures, setStructures] = useState<PdbStructureRecord[]>([]);
  const [isLoadingStructures, setIsLoadingStructures] = useState(true);

  const refreshStructures = useCallback((signal?: AbortSignal) => {
    void fetchPdbStructureList(signal).then((items) => {
      if (signal?.aborted) return;
      if (items) setStructures(items);
      setIsLoadingStructures(false);
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    refreshStructures(controller.signal);
    return () => controller.abort();
  }, [refreshStructures]);

  return (
    <div className="grid w-full max-w-4xl grid-cols-1 gap-6 lg:grid-cols-2 items-start">
      <BasePdbUploadCard
        mode="pdb"
        structures={structures}
        isLoadingStructures={isLoadingStructures}
        onStructuresUpdated={() => refreshStructures()}
      />
      <BasePdbUploadCard
        mode="scoreMatrix"
        structures={structures}
        isLoadingStructures={isLoadingStructures}
        onStructuresUpdated={() => refreshStructures()}
      />
    </div>
  );
}

function LoadingSpinner() {
  return (
    <div className="flex">
      <div className="w-4 h-4 border-4 border-t-4 border-gray-200 rounded-full border-t-blue-500 animate-spin" />
    </div>
  );
}
