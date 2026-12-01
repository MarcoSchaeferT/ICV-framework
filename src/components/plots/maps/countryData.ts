/** Normalizes common English and spelling variants to canonical German state names. */
export const GERMAN_STATE_ALIASES: Record<string, string> = {
  bavaria: "Bayern",
  hesse: "Hessen",
  hessen: "Hessen",
  "lower saxony": "Niedersachsen",
  "north rhine-westphalia": "Nordrhein-Westfalen",
  "rhineland-palatinate": "Rheinland-Pfalz",
  saxony: "Sachsen",
  "saxony-anhalt": "Sachsen-Anhalt",
  thuringia: "Thüringen",
  "baden-wuerttemberg": "Baden-Württemberg",
  "baden-wurtemberg": "Baden-Württemberg",
  "mecklenburg-western pomerania": "Mecklenburg-Vorpommern",
};

/** Representative latitude/longitude anchors used to place categorical lineage examples. */
export const categoryCoordsMap: Record<string, [number, number]> = {
  African: [2.0, 20.0], // Central Africa
  "African American or Afro-Caribbean": [18.0, -72.0], // Caribbean
  Asian: [30.0, 105.0], // East / Southeast Asia
  European: [50.0, 10.0], // Central Europe
  "Hispanic or Latin American": [-10.0, -55.0], // South America
  "Other/Mixed": [39.1, -39.0], // Neutral / Atlantic
};

type FeatureProperties = Record<string, unknown> | null | undefined;

/**
 * Resolves a valid ISO 3166-1 alpha-3 (or Natural Earth admin) code from GeoJSON feature
 * properties, falling back past Natural Earth's `"-99"` sentinel (e.g. France `FRA`, Norway `NOR`).
 */
export function getFeatureIsoA3(properties: FeatureProperties): string | undefined {
  if (!properties) return undefined;
  for (const key of ["iso_a3", "iso_a3_eh", "adm0_a3"] as const) {
    const val = properties[key];
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed.length > 0 && trimmed !== "-99") return trimmed;
    }
  }
  return undefined;
}

function getFeatureLocalizedNames(properties: FeatureProperties): { en: string; de: string } {
  const fallback =
    (typeof properties?.name === "string" && properties.name.trim()) ||
    (typeof properties?.NAME === "string" && properties.NAME.trim()) ||
    (typeof properties?.admin === "string" && properties.admin.trim()) ||
    "";
  const en =
    (typeof properties?.name_en === "string" && properties.name_en.trim()) ||
    (typeof properties?.NAME_en === "string" && properties.NAME_en.trim()) ||
    fallback;
  const de =
    (typeof properties?.name_de === "string" && properties.name_de.trim()) ||
    (typeof properties?.NAME_de === "string" && properties.NAME_de.trim()) ||
    en;
  return { en, de };
}

/**
 * Extracts sorted `[isoCode, localizedName]` country dropdown options directly from GeoJSON map features.
 */
export function extractCountryOptionsFromFeatures(
  features: ReadonlyArray<{ properties?: FeatureProperties }> | undefined,
  locale: string,
): [string, string][] {
  if (!Array.isArray(features) || features.length === 0) return [];
  const byIso = new Map<string, string>();
  for (const feature of features) {
    const props = feature?.properties;
    const iso = getFeatureIsoA3(props);
    if (!iso || byIso.has(iso)) continue;
    const names = getFeatureLocalizedNames(props);
    const label = locale === "de" ? names.de : names.en;
    if (label) byIso.set(iso, label);
  }
  return Array.from(byIso.entries()).sort((a, b) => a[1].localeCompare(b[1], locale));
}

/**
 * Builds an O(1) lookup index mapping normalized ISO codes and English/German/admin names
 * from GeoJSON features to their `{ en, de }` display labels.
 */
export function buildCountryLocalizationIndex(
  features: ReadonlyArray<{ properties?: FeatureProperties }> | undefined,
): Map<string, { en: string; de: string }> {
  const index = new Map<string, { en: string; de: string }>();
  if (!Array.isArray(features)) return index;
  for (const feature of features) {
    const props = feature?.properties;
    if (!props) continue;
    const names = getFeatureLocalizedNames(props);
    if (!names.en && !names.de) continue;
    const keys = [
      getFeatureIsoA3(props),
      props.iso_a3,
      props.name,
      props.NAME,
      props.name_en,
      props.NAME_en,
      props.name_de,
      props.NAME_de,
      props.admin,
      props.name_long,
    ];
    for (const rawKey of keys) {
      if (typeof rawKey !== "string") continue;
      const norm = rawKey.trim().toLowerCase();
      if (norm && norm !== "-99" && !index.has(norm)) {
        index.set(norm, names);
      }
    }
  }
  return index;
}
