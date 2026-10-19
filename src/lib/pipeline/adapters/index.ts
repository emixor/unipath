import type { Adapter } from "../types";
import { wikidataAdapter } from "./wikidata";
import { rorAdapter } from "./ror";
import { portalAdapter } from "./portal";
import { officialSiteAdapter } from "./official-site";
import { openalexAdapter } from "./openalex";
import { discoveryAdapter } from "./discovery";

/** Adapter registry: one adapter serves one PipelineSource.adapter key. */
const ADAPTERS: Record<string, Adapter> = {
  wikidata: wikidataAdapter,
  ror: rorAdapter,
  portal: portalAdapter,
  "official-site": officialSiteAdapter,
  openalex: openalexAdapter,
  discovery: discoveryAdapter as Adapter,
};

export function getAdapter(key: string): Adapter | null {
  return Object.prototype.hasOwnProperty.call(ADAPTERS, key) ? ADAPTERS[key] : null;
}

export const ADAPTER_KEYS = Object.keys(ADAPTERS);
