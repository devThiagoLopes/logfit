import { inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { getDb } from "@/lib/db";
import { matricula } from "@/lib/db/matricula-schema";
import {
  createAluno,
  deleteAluno,
  getAlunoById,
  getAlunoByMatriculaOuCpf,
  getAlunos,
  getAlunosDisponiveisParaMatricula,
  getAlunosSemNenhumaMatricula,
  updateAluno,
} from "@/services/alunos";
import { createPlano, deletePlano } from "@/services/planos";
import { cancelarMatricula, createMatricula } from "@/services/matriculas";
import type { CreateMatriculaInput } from "@/lib/validations/matricula";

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

describe("services/alunos (integração com o banco de teste)", () => {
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

  async function criarAlunoDeTeste(cpf: string) {
    const aluno = await createAluno({
      nome: "Aluno CI Teste Busca",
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
      cpf,
      situacao: "ativo",
      debito: 0,
    });
    alunosCriados.push(aluno.id);
    return aluno;
  }

  describe("getAlunoByMatriculaOuCpf", () => {
    it("encontra pelo número de matrícula", async () => {
      const cpf = cpfAleatorio();
      const aluno = await criarAlunoDeTeste(cpf);

      const encontrado = await getAlunoByMatriculaOuCpf({
        matricula: aluno.matricula,
      });

      expect(encontrado?.id).toBe(aluno.id);
    });

    it("encontra pelo CPF, ignorando a máscara enviada", async () => {
      const cpfBase = cpfAleatorio();
      const aluno = await criarAlunoDeTeste(cpfBase);

      const encontrado = await getAlunoByMatriculaOuCpf({
        cpf: cpfBase.replace(/\D/g, ""),
      });

      expect(encontrado?.id).toBe(aluno.id);
    });

    it("retorna undefined quando não encontra ninguém", async () => {
      const encontrado = await getAlunoByMatriculaOuCpf({ cpf: "00000000000" });
      expect(encontrado).toBeUndefined();
    });
  });

  describe("getAlunosDisponiveisParaMatricula", () => {
    it("exclui aluno com matrícula ativa ou aguardando assinatura", async () => {
      const semMatricula = await criarAlunoDeTeste(cpfAleatorio());
      const comMatricula = await criarAlunoDeTeste(cpfAleatorio());

      const plano = await createPlano({
        nome: "Plano CI Teste",
        periodicidade: "mensal",
        valor: 100,
      });
      planosCriados.push(plano.id);

      const input: CreateMatriculaInput = {
        alunoId: comMatricula.id,
        planoId: plano.id,
        dataInicio: new Date().toISOString(),
        dataExpiracao: new Date(
          Date.now() + 30 * 24 * 60 * 60 * 1000,
        ).toISOString(),
        parcelarMensal: true,
        periodicidadePersonalizada: null,
        valorPersonalizado: null,
        anamnese: [],
      };
      const criada = await createMatricula(input);
      matriculasCriadas.push(criada.id);

      const disponiveis = await getAlunosDisponiveisParaMatricula();
      const ids = disponiveis.map((a) => a.id);

      expect(ids).toContain(semMatricula.id);
      expect(ids).not.toContain(comMatricula.id);
    });

    it("volta a incluir o aluno depois que a matrícula é cancelada", async () => {
      const aluno = await criarAlunoDeTeste(cpfAleatorio());
      const plano = await createPlano({
        nome: "Plano CI Teste",
        periodicidade: "mensal",
        valor: 100,
      });
      planosCriados.push(plano.id);

      const input: CreateMatriculaInput = {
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
      };
      const criada = await createMatricula(input);
      matriculasCriadas.push(criada.id);

      await cancelarMatricula(criada.id);

      const disponiveis = await getAlunosDisponiveisParaMatricula();
      expect(disponiveis.map((a) => a.id)).toContain(aluno.id);
    });
  });

  describe("getAlunosSemNenhumaMatricula", () => {
    it("inclui aluno sem matrícula e exclui aluno com matrícula, mesmo cancelada", async () => {
      const semMatricula = await criarAlunoDeTeste(cpfAleatorio());
      const comMatriculaCancelada = await criarAlunoDeTeste(cpfAleatorio());

      const plano = await createPlano({
        nome: "Plano CI Teste",
        periodicidade: "mensal",
        valor: 100,
      });
      planosCriados.push(plano.id);

      const criada = await createMatricula({
        alunoId: comMatriculaCancelada.id,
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

      const semNenhuma = await getAlunosSemNenhumaMatricula();
      const ids = semNenhuma.map((a) => a.id);

      expect(ids).toContain(semMatricula.id);
      expect(ids).not.toContain(comMatriculaCancelada.id);
    });
  });

  describe("getAlunos / getAlunoById / updateAluno", () => {
    it("getAlunos lista o aluno criado", async () => {
      const aluno = await criarAlunoDeTeste(cpfAleatorio());

      const lista = await getAlunos();

      expect(lista.map((a) => a.id)).toContain(aluno.id);
    });

    it("getAlunoById retorna o aluno pelo id", async () => {
      const aluno = await criarAlunoDeTeste(cpfAleatorio());

      const encontrado = await getAlunoById(aluno.id);

      expect(encontrado?.id).toBe(aluno.id);
    });

    it("updateAluno atualiza os dados do aluno", async () => {
      const aluno = await criarAlunoDeTeste(cpfAleatorio());

      const atualizado = await updateAluno(aluno.id, {
        nome: "Aluno CI Teste Atualizado",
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
        telefone: aluno.telefone,
        cpf: aluno.cpf ?? undefined,
        situacao: "ativo",
        debito: 0,
      });

      expect(atualizado?.nome).toBe("Aluno CI Teste Atualizado");
    });

    it("updateAluno aceita cpf ausente", async () => {
      const aluno = await criarAlunoDeTeste(cpfAleatorio());

      const atualizado = await updateAluno(aluno.id, {
        nome: aluno.nome,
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
        telefone: aluno.telefone,
        cpf: undefined,
        situacao: "ativo",
        debito: 0,
      });

      expect(atualizado?.cpf).toBeNull();
    });
  });
});
