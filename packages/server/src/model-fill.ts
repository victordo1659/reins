// W55: a model the provider's mod does not list gets its window, longest answer and price from the model catalog.
import type { CatalogModel } from './catalog.js';
import type { ProviderManifest } from './mods/types.js';

/**
 * The same object when the mod lists `model` or the catalog does not have it; else a copy with one more row. A tiered price gets no price (one flat
 * price would be wrong: the cost stays unknown), and neither does a provider with a default price of its own (that one wins).
 */
export function withCatalog(manifest: ProviderManifest, model: string, models: CatalogModel[]): ProviderManifest {
  if (manifest.models.some((m) => m.id === model)) return manifest;
  const found = models.find((m) => m.id === model);
  if (!found) return manifest;
  const { id, label, context, output, price } = found;
  const { tiers, ...flat } = price ?? {};
  const row = {
    id, label,
    ...(context !== undefined ? { context } : {}),
    ...(output !== undefined ? { maxOutput: output } : {}),
    ...(price && !tiers && !manifest.price ? { price: flat as { input: number; output: number } } : {}),
  };
  return { ...manifest, models: [...manifest.models, row] };
}
