import { describe, expect, it } from "vitest";

import { maskCep, maskCpf, maskTelefone, ofuscarCpf } from "@/lib/masks";

describe("maskTelefone", () => {
  it("retorna vazio para string vazia", () => {
    expect(maskTelefone("")).toBe("");
  });

  it("abre parênteses com até 2 dígitos", () => {
    expect(maskTelefone("1")).toBe("(1");
    expect(maskTelefone("11")).toBe("(11");
  });

  it("formata DDD + número parcial sem sufixo", () => {
    expect(maskTelefone("1199")).toBe("(11) 99");
  });

  it("formata fixo (10 dígitos, prefixo de 4)", () => {
    expect(maskTelefone("1133334444")).toBe("(11) 3333-4444");
  });

  it("formata celular (11 dígitos, prefixo de 5)", () => {
    expect(maskTelefone("11999998888")).toBe("(11) 99999-8888");
  });

  it("ignora caracteres não numéricos e trunca em 11 dígitos", () => {
    expect(maskTelefone("(11) 99999-88880000")).toBe("(11) 99999-8888");
  });
});

describe("maskCpf", () => {
  it("retorna só os 3 primeiros dígitos sem pontuação", () => {
    expect(maskCpf("123")).toBe("123");
  });

  it("adiciona o primeiro ponto a partir do 4º dígito", () => {
    expect(maskCpf("123456")).toBe("123.456");
  });

  it("adiciona o segundo ponto a partir do 7º dígito", () => {
    expect(maskCpf("123456789")).toBe("123.456.789");
  });

  it("formata CPF completo com hífen", () => {
    expect(maskCpf("12345678900")).toBe("123.456.789-00");
  });

  it("ignora caracteres não numéricos e trunca em 11 dígitos", () => {
    expect(maskCpf("123.456.789-001234")).toBe("123.456.789-00");
  });
});

describe("ofuscarCpf", () => {
  it("mantém 3 primeiros e 2 últimos dígitos, ofuscando o meio", () => {
    expect(ofuscarCpf("123.456.789-00")).toBe("123.***.***-00");
  });

  it("retorna o valor original quando não tem 11 dígitos", () => {
    expect(ofuscarCpf("123.456")).toBe("123.456");
  });
});

describe("maskCep", () => {
  it("retorna só o primeiro bloco sem hífen quando incompleto", () => {
    expect(maskCep("12345")).toBe("12345");
  });

  it("formata CEP completo com hífen", () => {
    expect(maskCep("12345678")).toBe("12345-678");
  });

  it("ignora caracteres não numéricos e trunca em 8 dígitos", () => {
    expect(maskCep("12345-6789999")).toBe("12345-678");
  });
});
