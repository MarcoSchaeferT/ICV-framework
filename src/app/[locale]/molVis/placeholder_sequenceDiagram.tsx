"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type MouseEvent,
  type PointerEvent,
} from "react";
import {
  createLeadingTrailingThrottle,
  getResidueDomKey,
  useMolVisContext,
  type ResidueTarget,
  type StructureSequenceChain,
} from "@/components/contexts/MolVisContext";

const RESIDUE_BUTTON_CLASS =
  "size-7 rounded border text-xs font-mono border-slate-300 bg-white text-slate-700 hover:border-amber-400 data-[selected=true]:border-blue-600 data-[selected=true]:bg-blue-600 data-[selected=true]:text-white data-[hovered=true]:border-amber-500 data-[hovered=true]:ring-2 data-[hovered=true]:ring-amber-400/70 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200";

const DUMMY_CHAIN: StructureSequenceChain = {
  chainId: "A",
  residues: Array.from({ length: 20 }, (_, idx) => ({
    chainId: "A",
    seqId: idx + 1,
    compId: "",
    code: String(idx + 1),
  })),
};

function readResidueFromEventTarget(target: EventTarget | null): ResidueTarget | null {
  if (!(target instanceof Element)) return null;
  const button = target.closest<HTMLElement>("[data-residue-key]");
  if (!button) return null;

  const seqId = Number(button.dataset.seqId);
  if (!Number.isFinite(seqId)) return null;

  return {
    chainId: button.dataset.chainId || undefined,
    seqId,
    compId: button.dataset.compId || undefined,
  };
}

function applyResidueAttribute(
  elementMap: Map<string, HTMLElement[]>,
  activeKeys: Set<string>,
  residues: readonly ResidueTarget[],
  defaultChainId: string,
  attrName: "data-hovered" | "data-selected",
): void {
  const nextKeys = new Set(
    residues.map((r) => getResidueDomKey(r.chainId ?? defaultChainId, r.seqId)),
  );

  for (const prevKey of activeKeys) {
    if (!nextKeys.has(prevKey)) {
      elementMap.get(prevKey)?.forEach((el) => el.removeAttribute(attrName));
    }
  }
  for (const nextKey of nextKeys) {
    if (!activeKeys.has(nextKey)) {
      elementMap.get(nextKey)?.forEach((el) => el.setAttribute(attrName, "true"));
    }
  }

  activeKeys.clear();
  nextKeys.forEach((key) => activeKeys.add(key));
}

function SequenceTrackPlaceholder() {
  const {
    selectedStructure,
    structureChains,
    setHoveredResidues,
    getHoveredResidues,
    subscribeHover,
    setSelectedResidues,
    getSelectedResidues,
    subscribeSelection,
  } = useMolVisContext();

  const chains = useMemo<StructureSequenceChain[]>(() => {
    if (structureChains.length > 0) return structureChains;

    const fallbackChains =
      selectedStructure?.chains?.filter((c) => c.sequence.length > 0) ?? [];
    if (fallbackChains.length > 0) {
      return fallbackChains.map((chain) => ({
        chainId: chain.chain_id,
        residues: Array.from(chain.sequence, (aa, idx) => ({
          chainId: chain.chain_id,
          seqId: idx + 1,
          compId: "",
          code: aa,
        })),
      }));
    }

    return [DUMMY_CHAIN];
  }, [structureChains, selectedStructure]);

  const isDummyFallback = chains[0] === DUMMY_CHAIN;
  const totalResidueCount = useMemo(
    () =>
      isDummyFallback
        ? 0
        : chains.reduce((sum, chain) => sum + chain.residues.length, 0),
    [chains, isDummyFallback],
  );

  const defaultChainId = chains[0]?.chainId ?? "A";
  const containerRef = useRef<HTMLDivElement>(null);
  const lastHoveredKeyRef = useRef<string>("");

  const throttledHover = useMemo(
    () =>
      createLeadingTrailingThrottle((residue: ResidueTarget | null) => {
        setHoveredResidues(residue ? [residue] : [], "sequence");
      }, 40),
    [setHoveredResidues],
  );

  useEffect(() => () => throttledHover.cancel(), [throttledHover]);

  // Index DOM residue buttons once per chain render and sync hover/selection directly.
  useEffect(() => {
    const elementMap = new Map<string, HTMLElement[]>();
    const hoveredKeys = new Set<string>();
    const selectedKeys = new Set<string>();
    lastHoveredKeyRef.current = "";

    const nodes = containerRef.current?.querySelectorAll<HTMLElement>("[data-residue-key]") ?? [];
    for (const node of nodes) {
      const key = node.dataset.residueKey;
      if (!key) continue;
      const list = elementMap.get(key);
      if (list) list.push(node);
      else elementMap.set(key, [node]);
    }

    const syncHover = (residues: readonly ResidueTarget[]) =>
      applyResidueAttribute(elementMap, hoveredKeys, residues, defaultChainId, "data-hovered");
    const syncSelect = (residues: readonly ResidueTarget[]) =>
      applyResidueAttribute(elementMap, selectedKeys, residues, defaultChainId, "data-selected");

    syncHover(getHoveredResidues());
    syncSelect(getSelectedResidues());

    const unsubHover = subscribeHover(syncHover);
    const unsubSelect = subscribeSelection(syncSelect);
    return () => {
      unsubHover();
      unsubSelect();
    };
  }, [
    chains,
    defaultChainId,
    getHoveredResidues,
    getSelectedResidues,
    subscribeHover,
    subscribeSelection,
  ]);

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const residue = readResidueFromEventTarget(event.target);
      if (!residue) {
        if (event.target instanceof Element && event.target.closest("[data-residue-row]")) {
          return;
        }
        if (lastHoveredKeyRef.current !== "") {
          lastHoveredKeyRef.current = "";
          throttledHover.cancel();
          setHoveredResidues([], "sequence");
        }
        return;
      }

      const nextKey = getResidueDomKey(residue.chainId, residue.seqId);
      if (nextKey === lastHoveredKeyRef.current) return;
      lastHoveredKeyRef.current = nextKey;
      throttledHover(residue);
    },
    [setHoveredResidues, throttledHover],
  );

  const handlePointerLeave = useCallback(() => {
    lastHoveredKeyRef.current = "";
    throttledHover.cancel();
    setHoveredResidues([], "sequence");
  }, [setHoveredResidues, throttledHover]);

  const handleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const residue = readResidueFromEventTarget(event.target);
      if (residue) setSelectedResidues([residue]);
    },
    [setSelectedResidues],
  );

  const headerText = selectedStructure
    ? `1D Sequence — ${selectedStructure.filename} (${totalResidueCount} residues)`
    : !isDummyFallback
      ? `1D Sequence — ${totalResidueCount} residues (${chains.length} chains)`
      : "1D Sequence View (Sequence, Chains, Structure, BFactor, Hydrophobicity, IUPrediction, Sites)";

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClick={handleClick}
      className="flex size-full flex-col justify-start gap-2 overflow-y-auto p-4 text-sm text-slate-600 dark:text-slate-300"
    >
      <p className="text-xs font-medium text-slate-500">{headerText}</p>

      <div className="flex flex-col gap-2">
        {chains.map((chain) => (
          <div key={chain.chainId} className="flex items-start gap-2">
            {!isDummyFallback && (
              <span className="mt-1 shrink-0 rounded bg-slate-200 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                Chain {chain.chainId}
              </span>
            )}
            <div className="flex flex-wrap gap-1" data-residue-row>
              {chain.residues.map((res, idx) => (
                <button
                  key={`${chain.chainId}-${res.seqId}-${idx}`}
                  type="button"
                  data-residue-key={getResidueDomKey(chain.chainId, res.seqId)}
                  data-chain-id={chain.chainId}
                  data-seq-id={res.seqId}
                  data-comp-id={res.compId || undefined}
                  title={
                    isDummyFallback
                      ? undefined
                      : res.compId
                        ? `Chain ${chain.chainId} · ${res.compId} ${res.seqId} (${res.code})`
                        : `Chain ${chain.chainId} · Residue ${res.seqId} (${res.code})`
                  }
                  className={RESIDUE_BUTTON_CLASS}
                >
                  {res.code}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default SequenceTrackPlaceholder;
