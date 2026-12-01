import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { getDb } from "@/lib/db";
import { matricula } from "@/lib/db/matricula-schema";
import { pagamento } from "@/lib/db/pagamento-schema";
import { inicioDoDia } from "@/lib/pagamento-situacao";
import { createAluno, deleteAluno } from "@/services/alunos";
import { createPlano, deletePlano } from "@/services/planos";
import {
  assinarMatricula,
  cancelarMatricula,
  createMatricula,
} from "@/services/matriculas";
import type { CreateMatriculaInput } from "@/lib/validations/matricula";
import {
  concluirPagamento,
  ParcelaAnteriorPendenteError,
  promoverOuCancelarParcelasVencidas,
  temParcelaAtivaOuProgramada,
  temPagamentoAtrasado,
  temPrimeiraParcelaPendente,
} from "@/services/pagamentos";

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

describe("services/pagamentos (integração com o banco de teste)", () => {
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

  async function criarAlunoDeTeste() {
    const aluno = await createAluno({
      nome: "Aluno CI Teste Pagamentos",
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
    return aluno;
  }

  // Cria uma matrícula trimestral assinada (3 parcelas mensais geradas de
  // uma vez): a 1ª sempre nasce "pendente"; a 2ª e a 3ª nascem "programado"
  // por terem vencimento futuro.
  async function criarMatriculaComParcelas(alunoId: string) {
    const plano = await createPlano({
      nome: "Plano CI Teste",
      periodicidade: "trimestral",
      valor: 300,
    });
    planosCriados.push(plano.id);

    const input: CreateMatriculaInput = {
      alunoId,
      planoId: plano.id,
      dataInicio: new Date().toISOString(),
      dataExpiracao: new Date(
        Date.now() + 90 * 24 * 60 * 60 * 1000,
      ).toISOString(),
      parcelarMensal: true,
      periodicidadePersonalizada: null,
      valorPersonalizado: null,
      anamnese: [],
    };
    const criada = await createMatricula(input);
    matriculasCriadas.push(criada.id);

    await assinarMatricula(criada.token, {
      nome: "Fulano",
      assinaturaImagem: "data:image/png;base64,abc",
      concordo: true,
    });

    const parcelas = await getDb()
      .select({ id: pagamento.id, numeroParcela: pagamento.numeroParcela })
      .from(pagamento)
      .where(eq(pagamento.matriculaId, criada.id))
      .orderBy(pagamento.numeroParcela);

    return { matriculaId: criada.id, parcelas };
  }

  describe("concluirPagamento", () => {
    it("marca a parcela como paga quando não há parcela anterior pendente", async () => {
      const aluno = await criarAlunoDeTeste();
      const { parcelas } = await criarMatriculaComParcelas(aluno.id);

      const atualizado = await concluirPagamento(parcelas[0]!.id, {
        formaPagamento: "pix",
      });

      expect(atualizado?.status).toBe("pago");
      expect(atualizado?.formaPagamento).toBe("pix");
    });

    it("retorna undefined ao tentar concluir uma parcela ainda programada", async () => {
      const aluno = await criarAlunoDeTeste();
      const { parcelas } = await criarMatriculaComParcelas(aluno.id);

      const resultado = await concluirPagamento(parcelas[1]!.id, {
        formaPagamento: "pix",
      });

      expect(resultado).toBeUndefined();
    });

    it("lança ParcelaAnteriorPendenteError ao tentar pagar fora de ordem", async () => {
      const aluno = await criarAlunoDeTeste();
      const { parcelas } = await criarMatriculaComParcelas(aluno.id);

      // Força a 2ª parcela para "pendente" (fora do fluxo normal, que só a
      // promoveria quando vencesse) para isolar a regra de ordem da regra
      // de "ainda não é hora de pagar esta parcela".
      await getDb()
        .update(pagamento)
        .set({ status: "pendente" })
        .where(eq(pagamento.id, parcelas[1]!.id));

      await expect(
        concluirPagamento(parcelas[1]!.id, { formaPagamento: "pix" }),
      ).rejects.toThrow(ParcelaAnteriorPendenteError);
    });

    it("retorna undefined ao tentar concluir uma parcela já paga", async () => {
      const aluno = await criarAlunoDeTeste();
      const { parcelas } = await criarMatriculaComParcelas(aluno.id);

      await concluirPagamento(parcelas[0]!.id, { formaPagamento: "pix" });
      const resultado = await concluirPagamento(parcelas[0]!.id, {
        formaPagamento: "pix",
      });

      expect(resultado).toBeUndefined();
    });
  });

  describe("temPrimeiraParcelaPendente / temPagamentoAtrasado", () => {
    it("temPrimeiraParcelaPendente é true antes de pagar e false depois", async () => {
      const aluno = await criarAlunoDeTeste();
      const { matriculaId, parcelas } = await criarMatriculaComParcelas(
        aluno.id,
      );

      expect(await temPrimeiraParcelaPendente(matriculaId)).toBe(true);

      await concluirPagamento(parcelas[0]!.id, { formaPagamento: "pix" });

      expect(await temPrimeiraParcelaPendente(matriculaId)).toBe(false);
    });

    it("temPagamentoAtrasado é true quando há parcela pendente vencida", async () => {
      const aluno = await criarAlunoDeTeste();
      const { parcelas } = await criarMatriculaComParcelas(aluno.id);

      expect(await temPagamentoAtrasado(aluno.id)).toBe(false);

      await getDb()
        .update(pagamento)
        .set({ vencimento: new Date(Date.now() - 24 * 60 * 60 * 1000) })
        .where(eq(pagamento.id, parcelas[0]!.id));

      expect(await temPagamentoAtrasado(aluno.id)).toBe(true);
    });
  });

  describe("promoverOuCancelarParcelasVencidas", () => {
    it("promove a parcela programada vencida para pendente quando a matrícula segue assinada", async () => {
      const aluno = await criarAlunoDeTeste();
      const { matriculaId, parcelas } = await criarMatriculaComParcelas(
        aluno.id,
      );

      await getDb()
        .update(pagamento)
        .set({ vencimento: inicioDoDia() })
        .where(eq(pagamento.id, parcelas[1]!.id));

      await promoverOuCancelarParcelasVencidas(matriculaId);

      const atualizadas = await getDb()
        .select({ id: pagamento.id, status: pagamento.status })
        .from(pagamento)
        .where(eq(pagamento.matriculaId, matriculaId));

      expect(atualizadas.find((item) => item.id === parcelas[1]!.id)?.status).toBe(
        "pendente",
      );
      expect(atualizadas.find((item) => item.id === parcelas[2]!.id)?.status).toBe(
        "programado",
      );
    });

    it("cancela a parcela vencida e todas as próximas programado quando a matrícula está cancelada", async () => {
      const aluno = await criarAlunoDeTeste();
      const { matriculaId, parcelas } = await criarMatriculaComParcelas(
        aluno.id,
      );

      await getDb()
        .update(pagamento)
        .set({ vencimento: inicioDoDia() })
        .where(eq(pagamento.id, parcelas[1]!.id));

      await cancelarMatricula(matriculaId);
      await promoverOuCancelarParcelasVencidas(matriculaId);

      const atualizadas = await getDb()
        .select({ id: pagamento.id, status: pagamento.status })
        .from(pagamento)
        .where(eq(pagamento.matriculaId, matriculaId));

      // A parcela do ciclo atual (já "pendente" antes do cancelamento)
      // nunca é tocada pela cascata.
      expect(atualizadas.find((item) => item.id === parcelas[0]!.id)?.status).toBe(
        "pendente",
      );
      expect(atualizadas.find((item) => item.id === parcelas[1]!.id)?.status).toBe(
        "cancelado",
      );
      // A 3ª parcela, ainda sem ter vencido, também é cancelada de uma vez
      // junto com a vencida — a carência termina para toda a matrícula.
      expect(atualizadas.find((item) => item.id === parcelas[2]!.id)?.status).toBe(
        "cancelado",
      );
    });

    it("é idempotente sob chamadas repetidas/concorrentes", async () => {
      const aluno = await criarAlunoDeTeste();
      const { matriculaId, parcelas } = await criarMatriculaComParcelas(
        aluno.id,
      );

      await getDb()
        .update(pagamento)
        .set({ vencimento: inicioDoDia() })
        .where(eq(pagamento.id, parcelas[1]!.id));

      await cancelarMatricula(matriculaId);

      await expect(
        Promise.all([
          promoverOuCancelarParcelasVencidas(matriculaId),
          promoverOuCancelarParcelasVencidas(matriculaId),
        ]),
      ).resolves.toBeDefined();

      const atualizadas = await getDb()
        .select({ status: pagamento.status })
        .from(pagamento)
        .where(eq(pagamento.matriculaId, matriculaId));

      expect(
        atualizadas.filter((item) => item.status === "cancelado"),
      ).toHaveLength(2);
    });
  });

  describe("temParcelaAtivaOuProgramada", () => {
    it("é true quando existe parcela pendente ou programado, e false quando todas foram resolvidas", async () => {
      const aluno = await criarAlunoDeTeste();
      const { matriculaId, parcelas } = await criarMatriculaComParcelas(
        aluno.id,
      );

      expect(await temParcelaAtivaOuProgramada(matriculaId)).toBe(true);

      await concluirPagamento(parcelas[0]!.id, { formaPagamento: "pix" });
      await cancelarMatricula(matriculaId);
      await getDb()
        .update(pagamento)
        .set({ status: "cancelado", canceladoEm: new Date() })
        .where(
          inArray(
            pagamento.id,
            [parcelas[1]!.id, parcelas[2]!.id],
          ),
        );

      expect(await temParcelaAtivaOuProgramada(matriculaId)).toBe(false);
    });
  });
});
