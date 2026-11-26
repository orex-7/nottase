import { describe, expect, it } from "vitest";

import { COVER_PRESETS } from "@/lib/cover-presets";

describe("presets de capa", () => {
  it("oferece presets, sem id/url repetidos", () => {
    expect(COVER_PRESETS.length).toBeGreaterThan(0);
    const ids = COVER_PRESETS.map((preset) => preset.id);
    const urls = COVER_PRESETS.map((preset) => preset.url);
    // Id/url repetidos quebrariam o `key` do grid e a comparação da capa ativa.
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("aponta para um .jpg empacotado em /cover-presets/", () => {
    for (const preset of COVER_PRESETS) {
      expect(preset.url.startsWith("/cover-presets/")).toBe(true);
      expect(preset.url.endsWith(".jpg")).toBe(true);
      expect(preset.url).toBe(`/cover-presets/${preset.id}.jpg`);
    }
  });

  it("tem rótulo pt-BR não vazio", () => {
    for (const preset of COVER_PRESETS) {
      expect(preset.label.trim().length).toBeGreaterThan(0);
    }
  });
});
