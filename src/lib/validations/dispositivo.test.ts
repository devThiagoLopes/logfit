import { describe, expect, it } from "vitest";

import { createDispositivoSchema } from "@/lib/validations/dispositivo";

describe("createDispositivoSchema", () => {
  it("exige lotação máxima quando o tipo é catraca", () => {
    const resultado = createDispositivoSchema.safeParse({
      nome: "Catraca Teste",
      tipo: "catraca",
    });

    expect(resultado.success).toBe(false);
  });

  it("aceita catraca com lotação máxima informada", () => {
    const resultado = createDispositivoSchema.safeParse({
      nome: "Catraca Teste",
      tipo: "catraca",
      lotacaoMaxima: 10,
    });

    expect(resultado.success).toBe(true);
    if (resultado.success) {
      expect(resultado.data.lotacaoMaxima).toBe(10);
    }
  });

  it("não exige lotação máxima para sensor de vibração", () => {
    const resultado = createDispositivoSchema.safeParse({
      nome: "Sensor Teste",
      tipo: "vibracao",
    });

    expect(resultado.success).toBe(true);
  });

  it("descarta lotação máxima informada para sensor de vibração", () => {
    const resultado = createDispositivoSchema.safeParse({
      nome: "Sensor Teste",
      tipo: "vibracao",
      lotacaoMaxima: 10,
    });

    expect(resultado.success).toBe(true);
    if (resultado.success) {
      expect(resultado.data.lotacaoMaxima).toBeUndefined();
    }
  });

  it("aceita local informado", () => {
    const resultado = createDispositivoSchema.safeParse({
      nome: "Catraca Teste",
      tipo: "catraca",
      lotacaoMaxima: 10,
      local: "Entrada principal",
    });

    expect(resultado.success).toBe(true);
    if (resultado.success) {
      expect(resultado.data.local).toBe("Entrada principal");
    }
  });

  it("trata lotação máxima vazia como ausente", () => {
    const resultado = createDispositivoSchema.safeParse({
      nome: "Catraca Teste",
      tipo: "catraca",
      lotacaoMaxima: "",
    });

    expect(resultado.success).toBe(false);
  });
});
