import { describe, expect, test, vi } from "vitest";
import {
  NativeBackendUnavailableError,
  selectIndexerBackend,
  type NativeExtractor,
} from "./native-backend.js";

const extractor: NativeExtractor = async () => ({
  edges: [],
  unresolved: [],
  addressableGroups: [],
  warnings: [],
});

describe("selectIndexerBackend", () => {
  test("keeps Node selected without loading native code", async () => {
    const load = vi.fn(async () => extractor);
    await expect(selectIndexerBackend("node", load)).resolves.toEqual({ name: "node" });
    expect(load).not.toHaveBeenCalled();
  });

  test("selects Rust when the native addon loads", async () => {
    await expect(selectIndexerBackend("rust", async () => extractor)).resolves.toEqual({
      name: "rust",
      extractNative: extractor,
    });
  });

  test("fails explicit Rust selection when the addon is unavailable", async () => {
    await expect(
      selectIndexerBackend("rust", async () => {
        throw new Error("missing binding");
      }),
    ).rejects.toBeInstanceOf(NativeBackendUnavailableError);
  });

  test("falls back to Node for auto when the addon is unavailable", async () => {
    await expect(
      selectIndexerBackend("auto", async () => {
        throw new Error("unsupported platform");
      }),
    ).resolves.toEqual({ name: "node" });
  });
});
