import { afterEach, describe, expect, it, vi } from "vitest";
import { isAiConfigured, resolveKey, resolveProvider } from "./ai";
vi.mock("server-only", () => ({}));

describe("KI-Anbieter und Schlüssel", () => {
  afterEach(() => vi.unstubAllEnvs());
  const env = (a: string, o: string) => { vi.stubEnv("ANTHROPIC_API_KEY", a); vi.stubEnv("OPENAI_API_KEY", o); };
  it("nur OpenAI-Schlüssel in der Umgebung → OpenAI", () => {
    env("", "sk-o");
    expect([resolveProvider({}), resolveKey({})]).toEqual(["openai", "sk-o"]);
  });
  it("Umgebungsschlüssel geht nie an eine eigene Basis-URL", () => {
    env("sk-a", "sk-o");
    expect(resolveKey({ baseUrl: "http://nas:11434/v1" })).toBe("ohne-schluessel");
    expect(isAiConfigured({ baseUrl: "http://nas:11434/v1" })).toBe(true);
  });
  it("Schlüssel passt zum Anbieter", () => {
    env("sk-a", "");
    expect(resolveKey({ provider: "openai" })).toBeUndefined();
    expect(resolveKey({ provider: "anthropic" })).toBe("sk-a");
    expect(resolveKey({ provider: "openai", apiKey: "x" })).toBe("x");
  });
});
