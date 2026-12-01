import { describe, expect, it } from "vitest";

import { dentroDoLimite } from "@/lib/rate-limit";

describe("dentroDoLimite", () => {
  it("libera enquanto não atingir o limite na janela", () => {
    const chave = `teste-${Math.random()}`;
    expect(dentroDoLimite(chave, 3, 60_000)).toBe(true);
    expect(dentroDoLimite(chave, 3, 60_000)).toBe(true);
    expect(dentroDoLimite(chave, 3, 60_000)).toBe(true);
  });

  it("bloqueia ao atingir o limite dentro da mesma janela", () => {
    const chave = `teste-${Math.random()}`;
    expect(dentroDoLimite(chave, 2, 60_000)).toBe(true);
    expect(dentroDoLimite(chave, 2, 60_000)).toBe(true);
    expect(dentroDoLimite(chave, 2, 60_000)).toBe(false);
  });

  it("libera de novo depois que a janela expira", async () => {
    const chave = `teste-${Math.random()}`;
    expect(dentroDoLimite(chave, 1, 10)).toBe(true);
    expect(dentroDoLimite(chave, 1, 10)).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(dentroDoLimite(chave, 1, 10)).toBe(true);
  });

  it("mantém chaves diferentes com contagens independentes", () => {
    const chaveA = `teste-a-${Math.random()}`;
    const chaveB = `teste-b-${Math.random()}`;
    expect(dentroDoLimite(chaveA, 1, 60_000)).toBe(true);
    expect(dentroDoLimite(chaveA, 1, 60_000)).toBe(false);
    expect(dentroDoLimite(chaveB, 1, 60_000)).toBe(true);
  });
});
