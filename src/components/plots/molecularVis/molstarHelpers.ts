import { PluginContext } from "molstar/lib/mol-plugin/context";
import {
  DefaultPluginUISpec,
  PluginUISpec,
} from "molstar/lib/mol-plugin-ui/spec";
import { OrderedSet, Segmentation } from "molstar/lib/mol-data/int";
import {
  Bond,
  Structure,
  StructureElement,
  StructureProperties,
  Unit,
} from "molstar/lib/mol-model/structure";
import { EmptyLoci, Loci } from "molstar/lib/mol-model/loci";
import { Color } from "molstar/lib/mol-util/color";
import {
  getResidueDomKey,
  type ResidueTarget,
  type StructureSequenceChain,
  type StructureSequenceResidue,
} from "@/components/contexts/MolVisContext";

export type MolstarFormat = "mmcif" | "pdb" | "bcif";
export type ResidueNumberingScheme = "label_seq_id" | "auth_seq_id";

/** Pre-fetched structure payload shared between the main Mol* viewer and overview inset. */
export interface LoadedMolstarStructureData {
  url: string;
  data: string | Uint8Array<ArrayBuffer>;
  format: "mmcif" | "pdb";
  isBinary: boolean;
}

/** Builds a Mol* v5 PluginUISpec configured for reactive layout inside a card. */
export function createMolstarPluginSpec(): PluginUISpec {
  const baseSpec = DefaultPluginUISpec();
  return {
    ...baseSpec,
    layout: {
      initial: {
        isExpanded: false,
        showControls: false,
        controlsDisplay: "reactive",
      },
    },
    canvas3d: {
      ...baseSpec.canvas3d,
      camera: {
        ...baseSpec.canvas3d?.camera,
        helper: {
          ...baseSpec.canvas3d?.camera?.helper,
          axes: { name: "off" as const, params: {} },
        },
      },
      renderer: {
        ...baseSpec.canvas3d?.renderer,
        backgroundColor: Color(0xffffff),
      },
    },
  };
}

/** Infers parser format and binary flag from URL extension with fallback. */
export function resolveDownloadParams(
  url: string,
  fallbackFormat: MolstarFormat,
): { format: "mmcif" | "pdb"; isBinary: boolean } {
  const path = url.split(/[?#]/)[0]?.toLowerCase() ?? "";
  if (path.endsWith(".bcif")) return { format: "mmcif", isBinary: true };
  if (path.endsWith(".pdb") || path.endsWith(".ent") || path.includes("/api/pdb/")) {
    return { format: "pdb", isBinary: false };
  }
  if (path.endsWith(".cif") || path.endsWith(".mmcif")) {
    return { format: "mmcif", isBinary: false };
  }
  if (fallbackFormat === "bcif") return { format: "mmcif", isBinary: true };
  return {
    format: fallbackFormat === "pdb" ? "pdb" : "mmcif",
    isBinary: false,
  };
}

export function getPrimaryStructure(
  plugin: PluginContext,
): Structure | undefined {
  return plugin.managers.structure.hierarchy.current.structures[0]?.cell.obj
    ?.data;
}

/** Fetches and buffers a Mol* structure payload once so multiple viewers can share it. */
export async function fetchMolstarStructureData(
  url: string,
  fallbackFormat: MolstarFormat,
  signal?: AbortSignal,
): Promise<LoadedMolstarStructureData> {
  const { format, isBinary } = resolveDownloadParams(url, fallbackFormat);
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`Failed to fetch structure (${response.status}): ${url}`);
  }
  const data = isBinary
    ? new Uint8Array(await response.arrayBuffer())
    : await response.text();
  return { url, data, format, isBinary };
}

/** Parses and applies a pre-fetched Mol* structure payload without issuing a network request. */
export async function loadMolstarStructureData(
  plugin: PluginContext,
  payload: LoadedMolstarStructureData | null,
  isCancelled: () => boolean = () => false,
): Promise<boolean> {
  await plugin.canvas3dInitialized;
  if (isCancelled()) return false;

  await plugin.dataTransaction(
    async () => {
      await plugin.clear();
      if (isCancelled() || !payload) return;

      const data = await plugin.builders.data.rawData(
        { data: payload.data },
        { state: { isGhost: true } },
      );
      if (isCancelled()) return;

      const trajectory = await plugin.builders.structure.parseTrajectory(
        data,
        payload.format,
      );
      if (isCancelled()) return;

      await plugin.builders.structure.hierarchy.applyPreset(
        trajectory,
        "default",
      );
    },
    { canUndo: false, rethrowErrors: true },
  );

  return !isCancelled();
}

/** Downloads, parses, and applies the default preset for a Mol* structure URL. */
export async function loadMolstarStructure(
  plugin: PluginContext,
  url: string | undefined,
  format: MolstarFormat,
  isCancelled: () => boolean = () => false,
  signal?: AbortSignal,
): Promise<boolean> {
  if (!url) {
    return loadMolstarStructureData(plugin, null, isCancelled);
  }
  const payload = await fetchMolstarStructureData(url, format, signal);
  if (isCancelled()) return false;
  return loadMolstarStructureData(plugin, payload, isCancelled);
}

const POLYMER_TYPE_NA = 0;
const MOL_TYPE_PROTEIN = 5;
const MOL_TYPE_RNA = 6;
const MOL_TYPE_DNA = 7;
const MOL_TYPE_PNA = 8;

const ONE_LETTER_RESIDUE_CODES: Record<string, string> = {
  ALA: "A",
  ARG: "R",
  ASN: "N",
  ASP: "D",
  CYS: "C",
  GLN: "Q",
  GLU: "E",
  GLY: "G",
  HIS: "H",
  ILE: "I",
  LEU: "L",
  LYS: "K",
  MET: "M",
  PHE: "F",
  PRO: "P",
  SER: "S",
  THR: "T",
  TRP: "W",
  TYR: "Y",
  VAL: "V",
  SEC: "U",
  PYL: "O",
  MSE: "M",
  DA: "A",
  DC: "C",
  DG: "G",
  DT: "T",
  A: "A",
  C: "C",
  G: "G",
  U: "U",
};

type UnitElement = {
  unit: Unit;
  indices: OrderedSet<StructureElement.UnitIndex>;
};

interface ResidueLookupCache {
  byKey: Map<string, StructureElement.Loci>;
  bySeqId: Map<number, StructureElement.Loci>;
  chains: StructureSequenceChain[];
}

const structureLookupCache = new WeakMap<
  Structure,
  Partial<Record<ResidueNumberingScheme, ResidueLookupCache>>
>();

function toOneLetterCode(compId: string): string {
  return ONE_LETTER_RESIDUE_CODES[compId.trim().toUpperCase()] ?? "X";
}

function getSchemeChainId(
  location: StructureElement.Location,
  scheme: ResidueNumberingScheme,
): string {
  return scheme === "auth_seq_id"
    ? StructureProperties.chain.auth_asym_id(location)
    : StructureProperties.chain.label_asym_id(location);
}

function getSchemeSeqId(
  location: StructureElement.Location,
  scheme: ResidueNumberingScheme,
): number {
  return scheme === "auth_seq_id"
    ? StructureProperties.residue.auth_seq_id(location)
    : StructureProperties.residue.label_seq_id(location);
}

function mergeUnitElement(
  perUnit: Map<number, UnitElement>,
  unit: Unit,
  indices: OrderedSet<StructureElement.UnitIndex>,
): void {
  const existing = perUnit.get(unit.id);
  perUnit.set(
    unit.id,
    existing
      ? {
          unit,
          indices: OrderedSet.union(
            existing.indices,
            indices,
          ) as OrderedSet<StructureElement.UnitIndex>,
        }
      : { unit, indices },
  );
}

function appendElementToBucket<K>(
  buckets: Map<K, Map<number, UnitElement>>,
  key: K,
  unit: Unit,
  indices: OrderedSet<StructureElement.UnitIndex>,
): void {
  let perUnit = buckets.get(key);
  if (!perUnit) {
    perUnit = new Map();
    buckets.set(key, perUnit);
  }
  mergeUnitElement(perUnit, unit, indices);
}

function finalizeLociMap<K>(
  structure: Structure,
  buckets: Map<K, Map<number, UnitElement>>,
): Map<K, StructureElement.Loci> {
  const result = new Map<K, StructureElement.Loci>();
  for (const [key, perUnit] of buckets) {
    result.set(key, StructureElement.Loci(structure, Array.from(perUnit.values())));
  }
  return result;
}

function findCachedResidueLoci(
  cache: ResidueLookupCache,
  target: ResidueTarget,
): StructureElement.Loci | undefined {
  return target.chainId
    ? cache.byKey.get(getResidueDomKey(target.chainId, target.seqId))
    : cache.bySeqId.get(target.seqId);
}

// Single pass over atomic units building both O(1) Loci maps and polymer chain sequences.
function buildResidueLookupCache(
  structure: Structure,
  scheme: ResidueNumberingScheme,
): ResidueLookupCache {
  const byKeyRaw = new Map<string, Map<number, UnitElement>>();
  const bySeqIdRaw = new Map<number, Map<number, UnitElement>>();
  const chainsById = new Map<string, StructureSequenceResidue[]>();
  const seenChainUnits = new Set<string>();
  const location = StructureElement.Location.create(structure);

  for (const unit of structure.units) {
    if (!Unit.isAtomic(unit)) continue;

    const { residueAtomSegments, derived } = unit.model.atomicHierarchy;
    const { moleculeType, polymerType } = derived.residue;
    const segments = Segmentation.transientSegments(
      residueAtomSegments,
      unit.elements,
    );

    let lastUnitChainId: string | null = null;
    let skipCurrentChain = false;

    while (segments.hasNext) {
      const seg = segments.move();
      const firstElement = unit.elements[seg.start];
      if (firstElement === undefined) continue;

      StructureElement.Location.set(location, structure, unit, firstElement);
      const rawChainId = getSchemeChainId(location, scheme);
      const seqId = getSchemeSeqId(location, scheme);
      const indices = OrderedSet.ofBounds(
        seg.start,
        seg.end,
      ) as OrderedSet<StructureElement.UnitIndex>;

      appendElementToBucket(byKeyRaw, getResidueDomKey(rawChainId, seqId), unit, indices);
      appendElementToBucket(bySeqIdRaw, seqId, unit, indices);

      const resPolymerType = polymerType[seg.index] ?? POLYMER_TYPE_NA;
      const resMoleculeType = moleculeType[seg.index] ?? 0;
      const isPolymerResidue =
        resPolymerType !== POLYMER_TYPE_NA ||
        resMoleculeType === MOL_TYPE_PROTEIN ||
        resMoleculeType === MOL_TYPE_RNA ||
        resMoleculeType === MOL_TYPE_DNA ||
        resMoleculeType === MOL_TYPE_PNA;
      if (!isPolymerResidue) continue;

      const chainId = rawChainId || "A";
      if (chainId !== lastUnitChainId) {
        lastUnitChainId = chainId;
        const unitChainKey = `${chainId}\0${unit.invariantId}`;
        skipCurrentChain = seenChainUnits.has(unitChainKey);
        if (!skipCurrentChain) seenChainUnits.add(unitChainKey);
      }
      if (skipCurrentChain) continue;

      const compId = StructureProperties.atom.label_comp_id(location);
      let residues = chainsById.get(chainId);
      if (!residues) {
        residues = [];
        chainsById.set(chainId, residues);
      }
      residues.push({
        chainId,
        seqId,
        compId,
        code: toOneLetterCode(compId),
      });
    }
  }

  return {
    byKey: finalizeLociMap(structure, byKeyRaw),
    bySeqId: finalizeLociMap(structure, bySeqIdRaw),
    chains: Array.from(chainsById.entries(), ([chainId, residues]) => ({
      chainId,
      residues,
    })),
  };
}

function getOrBuildResidueLookupCache(
  structure: Structure,
  scheme: ResidueNumberingScheme,
): ResidueLookupCache {
  let perStructure = structureLookupCache.get(structure);
  if (!perStructure) {
    perStructure = {};
    structureLookupCache.set(structure, perStructure);
  }
  let cache = perStructure[scheme];
  if (!cache) {
    cache = buildResidueLookupCache(structure, scheme);
    perStructure[scheme] = cache;
  }
  return cache;
}

/** Extracts polymer chains and warms the O(1) residue lookup cache in a single pass. */
export function extractStructureSequence(
  structure: Structure,
  scheme: ResidueNumberingScheme,
): StructureSequenceChain[] {
  return getOrBuildResidueLookupCache(structure, scheme).chains;
}

/** Extracts a residue identifier from a StructureElement.Loci or Bond.Loci. */
export function extractResidueFromLoci(
  loci: Loci,
  scheme: ResidueNumberingScheme,
): ResidueTarget | null {
  const elementLoci = Bond.isLoci(loci)
    ? Bond.toFirstStructureElementLoci(loci)
    : loci;
  if (!StructureElement.Loci.is(elementLoci) || Loci.isEmpty(elementLoci)) {
    return null;
  }

  const location = StructureElement.Loci.getFirstLocation(elementLoci);
  if (!location) return null;

  return {
    chainId: getSchemeChainId(location, scheme),
    seqId: getSchemeSeqId(location, scheme),
    compId: StructureProperties.atom.label_comp_id(location),
  };
}

/** Resolves residue targets into a Mol* Loci via pre-built O(1) index. */
export function resolveResidueLoci(
  structure: Structure,
  targets: readonly ResidueTarget[],
  scheme: ResidueNumberingScheme,
): Loci {
  if (targets.length === 0) return EmptyLoci;

  const cache = getOrBuildResidueLookupCache(structure, scheme);
  if (targets.length === 1) {
    return findCachedResidueLoci(cache, targets[0]) ?? EmptyLoci;
  }

  const mergedByUnit = new Map<number, UnitElement>();
  for (const target of targets) {
    const hit = findCachedResidueLoci(cache, target);
    if (!hit || Loci.isEmpty(hit)) continue;
    for (const elem of hit.elements) {
      mergeUnitElement(mergedByUnit, elem.unit, elem.indices);
    }
  }

  return mergedByUnit.size > 0
    ? StructureElement.Loci(structure, Array.from(mergedByUnit.values()))
    : EmptyLoci;
}
