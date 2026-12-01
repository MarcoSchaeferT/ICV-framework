"use client";

import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { apiRoutes } from "@/app/api_routes";

/** Default external demo structure loaded when no PostgreSQL PDB is selected. */
export const DEFAULT_DEMO_STRUCTURE_URL = "https://files.rcsb.org/download/4HHB.cif";

/** Summary of a single polypeptide or nucleic-acid chain stored for a PDB entry. */
export interface PdbChainSummary {
  chain_id: string;
  residue_count: number;
  sequence: string;
}

/** Metadata record returned by `GET /api/pdb` for each stored PDB structure. */
export interface PdbStructureRecord {
  id: number;
  filename: string;
  structure_name: string;
  title: string | null;
  header: string | null;
  sequence: string | null;
  chains: PdbChainSummary[];
  residue_count: number;
  atom_count: number;
  file_size: number;
  has_score_matrix?: boolean;
  uploaded_at: string | null;
}

/** A single resolved residue extracted from the active 3D structure. */
export interface StructureSequenceResidue {
  chainId: string;
  seqId: number;
  compId: string;
  code: string;
}

/** Ordered residue track for one polymer chain extracted from the active 3D structure. */
export interface StructureSequenceChain {
  chainId: string;
  residues: StructureSequenceResidue[];
}

/** Origin of a hover update so components avoid echoing their own hover back. */
export type HoverSource = "molstar" | "sequence" | "heatmap" | "external";

export async function fetchPdbStructureList(
  signal?: AbortSignal,
): Promise<PdbStructureRecord[] | null> {
  try {
    const res = await fetch(apiRoutes.LIST_PDB_STRUCTURES, {
      cache: "no-store",
      signal,
    });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    return Array.isArray(json) ? (json as PdbStructureRecord[]) : [];
  } catch (err) {
    if ((err as { name?: string })?.name !== "AbortError") {
      console.warn("Could not load PDB structures for MolVisContext:", err);
    }
    return null;
  }
}

/** A residue shared by the sequence, heatmap, and 3D views. */
export interface ResidueTarget {
  chainId?: string;
  seqId: number;
  compId?: string;
}

/** Builds a stable DOM/lookup key for a residue (`"chainId:seqId"`). */
export function getResidueDomKey(chainId: string | undefined, seqId: number): string {
  return `${chainId ?? ""}:${seqId}`;
}

/** Compares two residue target lists by value in O(n). */
export function areResidueListsEqual(
  a: readonly ResidueTarget[],
  b: readonly ResidueTarget[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].chainId !== b[i].chainId ||
      a[i].seqId !== b[i].seqId ||
      a[i].compId !== b[i].compId
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Creates a leading+trailing rate-limited wrapper (matching Mol* SequenceView's
 * throttle pattern) so bursts of pointer-move events never overwhelm DOM/WebGL.
 */
export function createLeadingTrailingThrottle<TArgs extends unknown[]>(
  fn: (...args: TArgs) => void,
  waitMs: number,
): ((...args: TArgs) => void) & { cancel: () => void } {
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let pendingArgs: TArgs | null = null;

  const startCooldown = () => {
    timerId = setTimeout(() => {
      timerId = null;
      if (pendingArgs !== null) {
        const nextArgs = pendingArgs;
        pendingArgs = null;
        fn(...nextArgs);
        startCooldown();
      }
    }, waitMs);
  };

  const throttled = (...args: TArgs) => {
    if (timerId === null) {
      fn(...args);
      startCooldown();
    } else {
      pendingArgs = args;
    }
  };

  throttled.cancel = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    pendingArgs = null;
  };

  return throttled;
}

type HoverListener = (
  residues: ResidueTarget[],
  source: HoverSource | null,
) => void;
type SelectionListener = (residues: ResidueTarget[]) => void;

interface MolVisContextValue {
  structureUrl: string;
  setStructureUrl: Dispatch<SetStateAction<string>>;
  availableStructures: PdbStructureRecord[];
  isLoadingStructures: boolean;
  selectedStructure: PdbStructureRecord | null;
  selectStructure: (filenameOrUrl: string) => void;
  refreshStructures: () => Promise<void>;
  /** Exact polymer chains and real residue IDs parsed from the active 3D structure. */
  structureChains: StructureSequenceChain[];
  setStructureChains: Dispatch<SetStateAction<StructureSequenceChain[]>>;
  setSelectedResidues: Dispatch<SetStateAction<ResidueTarget[]>>;
  getSelectedResidues: () => ResidueTarget[];
  subscribeSelection: (listener: SelectionListener) => () => void;
  setHoveredResidues: (residues: ResidueTarget[], source?: HoverSource) => void;
  getHoveredResidues: () => ResidueTarget[];
  getHoverSource: () => HoverSource | null;
  subscribeHover: (listener: HoverListener) => () => void;
}

const MolVisContext = createContext<MolVisContextValue | null>(null);
const EMPTY_RESIDUES: ResidueTarget[] = [];

function createHoverStore() {
  let current: ResidueTarget[] = EMPTY_RESIDUES;
  let currentSource: HoverSource | null = null;
  const listeners = new Set<HoverListener>();

  return {
    get: () => current,
    getSource: () => currentSource,
    subscribe(listener: HoverListener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next: ResidueTarget[], source: HoverSource = "external") {
      const residues = next.length ? next : EMPTY_RESIDUES;
      const nextSource = residues.length ? source : null;
      if (
        areResidueListsEqual(current, residues) &&
        (residues.length === 0 || currentSource === nextSource)
      ) {
        return;
      }

      current = residues;
      currentSource = nextSource;
      listeners.forEach((listener) => listener(current, currentSource));
    },
  };
}

function createSelectionStore() {
  let current: ResidueTarget[] = EMPTY_RESIDUES;
  const listeners = new Set<SelectionListener>();

  return {
    get: () => current,
    subscribe(listener: SelectionListener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(nextOrUpdater: SetStateAction<ResidueTarget[]>) {
      const rawNext =
        typeof nextOrUpdater === "function"
          ? nextOrUpdater(current)
          : nextOrUpdater;
      const next = rawNext.length ? rawNext : EMPTY_RESIDUES;
      if (areResidueListsEqual(current, next)) return;

      current = next;
      listeners.forEach((listener) => listener(current));
    },
  };
}

export function MolVisContextProvider({ children }: { children: ReactNode }) {
  const [structureUrl, setStructureUrl] = useState(DEFAULT_DEMO_STRUCTURE_URL);
  const [availableStructures, setAvailableStructures] = useState<
    PdbStructureRecord[]
  >([]);
  const [isLoadingStructures, setIsLoadingStructures] = useState<boolean>(true);
  const [structureChains, setStructureChains] = useState<
    StructureSequenceChain[]
  >([]);
  const [hoverStore] = useState(createHoverStore);
  const [selectionStore] = useState(createSelectionStore);

  const selectStructure = useCallback(
    (filenameOrUrl: string) => {
      if (!filenameOrUrl) return;
      const isDirectUrl =
        filenameOrUrl.startsWith("http://") ||
        filenameOrUrl.startsWith("https://") ||
        filenameOrUrl.startsWith("/api/");
      const nextUrl = isDirectUrl
        ? filenameOrUrl
        : apiRoutes.pdbStructure(filenameOrUrl);
      selectionStore.set(EMPTY_RESIDUES);
      hoverStore.set(EMPTY_RESIDUES, "external");
      setStructureChains([]);
      setStructureUrl(nextUrl);
    },
    [hoverStore, selectionStore],
  );

  const refreshStructures = useCallback(async () => {
    setIsLoadingStructures(true);
    try {
      const list = await fetchPdbStructureList();
      if (list !== null) {
        setAvailableStructures(list);
      }
    } finally {
      setIsLoadingStructures(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const requestedStructure =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("structure")
        : null;

    void fetchPdbStructureList()
      .then((list) => {
        if (cancelled) return;
        const structures = list ?? [];
        setAvailableStructures(structures);
        if (requestedStructure) {
          setStructureUrl(apiRoutes.pdbStructure(requestedStructure));
        } else if (structures.length > 0) {
          setStructureUrl((current) =>
            current === DEFAULT_DEMO_STRUCTURE_URL
              ? apiRoutes.pdbStructure(structures[0].filename)
              : current,
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingStructures(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const selectedStructure = useMemo(() => {
    if (!structureUrl) return null;
    return (
      availableStructures.find(
        (item) =>
          apiRoutes.pdbStructure(item.filename) === structureUrl ||
          apiRoutes.pdbStructure(item.structure_name) === structureUrl,
      ) ?? null
    );
  }, [availableStructures, structureUrl]);

  const value = useMemo(
    () => ({
      structureUrl,
      setStructureUrl,
      availableStructures,
      isLoadingStructures,
      selectedStructure,
      selectStructure,
      refreshStructures,
      structureChains,
      setStructureChains,
      setSelectedResidues: selectionStore.set,
      getSelectedResidues: selectionStore.get,
      subscribeSelection: selectionStore.subscribe,
      setHoveredResidues: hoverStore.set,
      getHoveredResidues: hoverStore.get,
      getHoverSource: hoverStore.getSource,
      subscribeHover: hoverStore.subscribe,
    }),
    [
      structureUrl,
      availableStructures,
      isLoadingStructures,
      selectedStructure,
      selectStructure,
      refreshStructures,
      structureChains,
      hoverStore,
      selectionStore,
    ],
  );

  return <MolVisContext value={value}>{children}</MolVisContext>;
}

export function useMolVisContext(): MolVisContextValue {
  const context = use(MolVisContext);
  if (!context) {
    throw new Error(
      "useMolVisContext must be used within a MolVisContextProvider",
    );
  }
  return context;
}

/** React snapshot for hovered residues; prefer direct `subscribeHover` listeners in dense views. */
export function useHoveredResidues(): ResidueTarget[] {
  const { subscribeHover, getHoveredResidues } = useMolVisContext();
  return useSyncExternalStore(
    subscribeHover,
    getHoveredResidues,
    () => EMPTY_RESIDUES,
  );
}

/** Isolated React snapshot for selected residues so parent views avoid unnecessary re-renders. */
export function useSelectedResidues(): ResidueTarget[] {
  const { subscribeSelection, getSelectedResidues } = useMolVisContext();
  return useSyncExternalStore(
    subscribeSelection,
    getSelectedResidues,
    () => EMPTY_RESIDUES,
  );
}
