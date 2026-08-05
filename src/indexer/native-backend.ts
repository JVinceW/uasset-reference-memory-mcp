import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { IndexerBackend } from "../config/project-config.js";
import type { AddressableGroup } from "./addressables.js";
import type { Edge, ScanWarning, UnresolvedRef } from "./types.js";

export type ActiveIndexerBackend = Exclude<IndexerBackend, "auto">;

export interface NativeExtractionInput {
  assets: {
    fromGuid: string;
    sourcePath: string;
    path: string;
  }[];
  targets: Record<string, string>;
  threads: number;
}

export interface NativeExtractionOutput {
  edges: Edge[];
  unresolved: UnresolvedRef[];
  addressableGroups: AddressableGroup[];
  warnings: ScanWarning[];
}

export type NativeExtractor = (input: NativeExtractionInput) => Promise<NativeExtractionOutput>;
export type NativeExtractorLoader = () => Promise<NativeExtractor>;

export interface SelectedIndexerBackend {
  name: ActiveIndexerBackend;
  extractNative?: NativeExtractor;
}

interface NativeBinding {
  extractBatchJson(inputJson: string): Promise<string>;
}

export class NativeBackendUnavailableError extends Error {
  constructor(cause?: unknown) {
    const detail = cause instanceof Error ? `: ${cause.message}` : "";
    super(`Rust indexer backend is unavailable${detail}`);
    this.name = "NativeBackendUnavailableError";
  }
}

export async function selectIndexerBackend(
  preference: IndexerBackend,
  loadNative: NativeExtractorLoader = loadNativeExtractor,
): Promise<SelectedIndexerBackend> {
  if (preference === "node") return { name: "node" };
  try {
    return { name: "rust", extractNative: await loadNative() };
  } catch (error) {
    if (preference === "rust") throw new NativeBackendUnavailableError(error);
    return { name: "node" };
  }
}

export async function loadNativeExtractor(): Promise<NativeExtractor> {
  const binding = loadNativeBinding();
  return async (input) => {
    const json = await binding.extractBatchJson(JSON.stringify(input));
    return JSON.parse(json) as NativeExtractionOutput;
  };
}

function loadNativeBinding(): NativeBinding {
  const require = createRequire(import.meta.url);
  const errors: unknown[] = [];
  for (const target of [
    "unity-asset-reference-mcp-native",
    fileURLToPath(new URL("../../rust/uasset-ref-native/index.js", import.meta.url)),
  ]) {
    try {
      return require(target) as NativeBinding;
    } catch (error) {
      errors.push(error);
    }
  }
  throw new AggregateError(errors, "no compatible native indexer addon was found");
}
