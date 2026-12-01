import { inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { getDb } from "@/lib/db";
import { matricula } from "@/lib/db/matricula-schema";
import { createAluno, deleteAluno } from "@/services/alunos";
import { createDispositivo, deleteDispositivo } from "@/services/dispositivos";
import { getDashboardResumo, getPendencias } from "@/services/dashboard";
import { cancelarMatricula, createMatricula } from "@/services/matriculas";
import { createPlano, deletePlano } from "@/services/planos";

function digitoVerificadorCpf(digitos: number[]) {
  const soma = digitos.reduce(
    (acc, digito, index) => acc + digito * (digitos.length + 1 - index),
    0,
  );
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

function cpfAleatorio() {
  const base = Math.floor(Math.random() * 1_000_000_000)
    .toString()
    .padStart(9, "0");
  const digitos = base.split("").map(Number);
  const dv1 = digitoVerificadorCpf(digitos);
  const dv2 = digitoVerificadorCpf([...digitos, dv1]);
  return `${base.slice(0, 3)}.${base.slice(3, 6)}.${base.slice(6, 9)}-${dv1}${dv2}`;
}

describe("getPendencias (integração com o banco de teste)", () => {
  const alunosCriados: string[] = [];
  const planosCriados: string[] = [];
  const matriculasCriadas: string[] = [];

  afterAll(async () => {
    if (matriculasCriadas.length) {
      await getDb()
        .delete(matricula)
        .where(inArray(matricula.id, matriculasCriadas));
    }
    await Promise.all(alunosCriados.map((id) => deleteAluno(id)));
    await Promise.all(planosCriados.map((id) => deletePlano(id)));
  });

  it("lista aluno ativo sem matrícula como pendência", async () => {
    const aluno = await createAluno({
      nome: "Aluno CI Teste Dashboard",
      email: undefined,
      dataNascimento: undefined,
      endereco: undefined,
      numero: undefined,
      bairro: undefined,
      cidade: undefined,
      uf: undefined,
      cep: undefined,
      rg: undefined,
      observacoes: undefined,
      telefone: "(11) 99999-9999",
      cpf: cpfAleatorio(),
      situacao: "ativo",
      debito: 0,
    });
    alunosCriados.push(aluno.id);

    const pendencias = await getPendencias();
    const ids = pendencias.map((p) => p.id);

    expect(ids).toContain(`sem-matricula-${aluno.id}`);
    expect(
      pendencias.find((p) => p.id === `sem-matricula-${aluno.id}`)?.tipo,
    ).toBe("aluno_sem_matricula");
  });

  it("não lista aluno com matrícula cancelada como pendência de 'sem matrícula'", async () => {
    const aluno = await createAluno({
      nome: "Aluno CI Teste Dashboard Cancelado",
      email: undefined,
      dataNascimento: undefined,
      endereco: undefined,
      numero: undefined,
      bairro: undefined,
      cidade: undefined,
      uf: undefined,
      cep: undefined,
      rg: undefined,
      observacoes: undefined,
      telefone: "(11) 99999-9999",
      cpf: cpfAleatorio(),
      situacao: "ativo",
      debito: 0,
    });
    alunosCriados.push(aluno.id);

    const plano = await createPlano({
      nome: "Plano CI Teste Dashboard",
      periodicidade: "mensal",
      valor: 100,
    });
    planosCriados.push(plano.id);

    const criada = await createMatricula({
      alunoId: aluno.id,
      planoId: plano.id,
      dataInicio: new Date().toISOString(),
      dataExpiracao: new Date(
        Date.now() + 30 * 24 * 60 * 60 * 1000,
      ).toISOString(),
      parcelarMensal: true,
      periodicidadePersonalizada: null,
      valorPersonalizado: null,
      anamnese: [],
    });
    matriculasCriadas.push(criada.id);

    await cancelarMatricula(criada.id);

    const pendencias = await getPendencias();
    const ids = pendencias.map((p) => p.id);

    expect(ids).not.toContain(`sem-matricula-${aluno.id}`);
  });
});

describe("getDashboardResumo (integração com o banco de teste)", () => {
  const dispositivosCriados: string[] = [];

  afterAll(async () => {
    await Promise.all(dispositivosCriados.map((id) => deleteDispositivo(id)));
  });

  it("soma a lotação das catracas ativas e calcula o percentual de ocupação consistentemente", async () => {
    const antes = await getDashboardResumo();

    const catraca = await createDispositivo({
      nome: "Catraca CI Teste Dashboard",
      local: undefined,
      tipo: "catraca",
      lotacaoMaxima: 37,
    });
    dispositivosCriados.push(catraca.id);

    const depois = await getDashboardResumo();

    expect(depois.ocupacao.lotacaoMaxima).toBe(
      antes.ocupacao.lotacaoMaxima + 37,
    );
    expect(depois.ocupacao.percentual).toBe(
      Math.round(
        (depois.ocupacao.pessoasNaAcademia / depois.ocupacao.lotacaoMaxima) *
          100,
      ),
    );
  });
});
