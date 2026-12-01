import { and, asc, between, desc, eq, lt, lte, or } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { aluno } from "@/lib/db/aluno-schema";
import { matricula } from "@/lib/db/matricula-schema";
import { pagamento } from "@/lib/db/pagamento-schema";
import { plano } from "@/lib/db/plano-schema";
import {
  decideStatusInicialParcela,
  estaVencido,
  inicioDoDia,
} from "@/lib/pagamento-situacao";
import {
  concluirPagamentoSchema,
  type ConcluirPagamentoInput,
} from "@/lib/validations/pagamento";
import { addMeses, renovarMatriculasAutomaticas } from "@/services/matriculas";

export {
  PAGAMENTO_SITUACOES,
  getSituacaoPagamento,
  type PagamentoSituacao,
} from "@/lib/pagamento-situacao";

export class ParcelaAnteriorPendenteError extends Error {
  constructor() {
    super(
      "Existe uma parcela anterior pendente nesta matrícula. Confirme-a antes desta.",
    );
    this.name = "ParcelaAnteriorPendenteError";
  }
}

// ===== Helpers privados =====

// Gera as competências mensais que faltam para esta matrícula: a próxima
// parcela só nasce quando a última for paga (gera antes do vencimento) ou
// quando o vencimento da última já tiver passado (gera mesmo sem pagamento).
// Sem essas condições, não avança — e nada impede o acúmulo de pendentes.
async function gerarProximasCompetencias(matriculaRow: {
  id: string;
  dataInicio: Date;
  dataExpiracao: Date | null;
}) {
  const db = getDb();

  for (;;) {
    const [ultima] = await db
      .select({
        valor: pagamento.valor,
        status: pagamento.status,
        vencimento: pagamento.vencimento,
        numeroParcela: pagamento.numeroParcela,
      })
      .from(pagamento)
      .where(eq(pagamento.matriculaId, matriculaRow.id))
      .orderBy(desc(pagamento.numeroParcela))
      .limit(1);

    if (!ultima) return;

    const paga = ultima.status === "pago";
    if (!paga && !estaVencido(ultima.vencimento)) return;

    const proximoNumero = ultima.numeroParcela + 1;
    const proximoVencimento = addMeses(
      matriculaRow.dataInicio,
      proximoNumero - 1,
    );

    if (
      matriculaRow.dataExpiracao &&
      proximoVencimento > matriculaRow.dataExpiracao
    ) {
      return;
    }

    await db
      .insert(pagamento)
      .values({
        matriculaId: matriculaRow.id,
        valor: ultima.valor,
        vencimento: proximoVencimento,
        numeroParcela: proximoNumero,
        status: decideStatusInicialParcela(proximoNumero, proximoVencimento),
      })
      .onConflictDoNothing();
  }
}

// ===== Consultas =====

export async function getPagamentos(periodo?: { inicio: Date; fim: Date }) {
  await gerarMensalidadesPendentes();

  return getDb()
    .select({
      id: pagamento.id,
      valor: pagamento.valor,
      status: pagamento.status,
      formaPagamento: pagamento.formaPagamento,
      vencimento: pagamento.vencimento,
      numeroParcela: pagamento.numeroParcela,
      pagoEm: pagamento.pagoEm,
      createdAt: pagamento.createdAt,
      matriculaId: matricula.id,
      periodicidade: matricula.periodicidade,
      alunoNome: aluno.nome,
      planoNome: plano.nome,
    })
    .from(pagamento)
    .innerJoin(matricula, eq(pagamento.matriculaId, matricula.id))
    .innerJoin(aluno, eq(matricula.alunoId, aluno.id))
    .innerJoin(plano, eq(matricula.planoId, plano.id))
    .where(
      periodo
        ? between(pagamento.vencimento, periodo.inicio, periodo.fim)
        : undefined,
    )
    .orderBy(desc(pagamento.vencimento), desc(pagamento.numeroParcela));
}

export async function getPagamentosByMatricula(matriculaId: string) {
  await gerarMensalidadesPendentes(matriculaId);

  return getDb()
    .select({
      id: pagamento.id,
      valor: pagamento.valor,
      status: pagamento.status,
      formaPagamento: pagamento.formaPagamento,
      vencimento: pagamento.vencimento,
      numeroParcela: pagamento.numeroParcela,
      pagoEm: pagamento.pagoEm,
      createdAt: pagamento.createdAt,
    })
    .from(pagamento)
    .where(eq(pagamento.matriculaId, matriculaId))
    .orderBy(asc(pagamento.numeroParcela));
}

// Usada pela autorização de acesso da catraca: mesmo com o contrato
// assinado, o aluno só fica "ativo" de fato depois que a primeira parcela é
// confirmada — antes disso a matrícula está pendente de pagamento.
export async function temPrimeiraParcelaPendente(matriculaId: string) {
  const [row] = await getDb()
    .select({ id: pagamento.id })
    .from(pagamento)
    .where(
      and(
        eq(pagamento.matriculaId, matriculaId),
        eq(pagamento.numeroParcela, 1),
        eq(pagamento.status, "pendente"),
      ),
    )
    .limit(1);

  return Boolean(row);
}

// Usada pela autorização de acesso da catraca: parcela pendente cujo
// vencimento já passou, independente de regenerar mensalidades antes.
export async function temPagamentoAtrasado(alunoId: string) {
  const [row] = await getDb()
    .select({ id: pagamento.id })
    .from(pagamento)
    .innerJoin(matricula, eq(pagamento.matriculaId, matricula.id))
    .where(
      and(
        eq(matricula.alunoId, alunoId),
        eq(pagamento.status, "pendente"),
        lt(pagamento.vencimento, inicioDoDia()),
      ),
    )
    .limit(1);

  return Boolean(row);
}

// Usada pela autorização de acesso da catraca para dar a carência pós-
// cancelamento: enquanto existir parcela "pendente" (ciclo atual) ou
// "programado" (ciclo futuro ainda não alcançado pela cascata de
// cancelamento), a matrícula continua sendo tratada como ativa mesmo que já
// esteja cancelada.
export async function temParcelaAtivaOuProgramada(matriculaId: string) {
  const [row] = await getDb()
    .select({ id: pagamento.id })
    .from(pagamento)
    .where(
      and(
        eq(pagamento.matriculaId, matriculaId),
        or(eq(pagamento.status, "pendente"), eq(pagamento.status, "programado")),
      ),
    )
    .limit(1);

  return Boolean(row);
}

// Lista (não apenas booleano, ao contrário de temPagamentoAtrasado) usada
// pelo painel de pendências do dashboard.
export async function getPagamentosAtrasados() {
  return getDb()
    .select({
      id: pagamento.id,
      valor: pagamento.valor,
      vencimento: pagamento.vencimento,
      matriculaId: pagamento.matriculaId,
      alunoNome: aluno.nome,
    })
    .from(pagamento)
    .innerJoin(matricula, eq(pagamento.matriculaId, matricula.id))
    .innerJoin(aluno, eq(matricula.alunoId, aluno.id))
    .where(and(eq(pagamento.status, "pendente"), lt(pagamento.vencimento, inicioDoDia())))
    .orderBy(asc(pagamento.vencimento));
}

// ===== Mutações =====

export async function concluirPagamento(
  id: string,
  input: ConcluirPagamentoInput,
) {
  const data = concluirPagamentoSchema.parse(input);
  const db = getDb();

  const [atual] = await db
    .select({
      matriculaId: pagamento.matriculaId,
      numeroParcela: pagamento.numeroParcela,
      status: pagamento.status,
    })
    .from(pagamento)
    .where(eq(pagamento.id, id))
    .limit(1);

  if (!atual || atual.status !== "pendente") return undefined;

  const [anteriorPendente] = await db
    .select({ id: pagamento.id })
    .from(pagamento)
    .where(
      and(
        eq(pagamento.matriculaId, atual.matriculaId),
        lt(pagamento.numeroParcela, atual.numeroParcela),
        eq(pagamento.status, "pendente"),
      ),
    )
    .limit(1);

  if (anteriorPendente) {
    throw new ParcelaAnteriorPendenteError();
  }

  const [updated] = await db
    .update(pagamento)
    .set({
      status: "pago",
      formaPagamento: data.formaPagamento,
      pagoEm: new Date(),
    })
    .where(and(eq(pagamento.id, id), eq(pagamento.status, "pendente")))
    .returning();

  if (updated) {
    await gerarMensalidadesPendentes(updated.matriculaId);
  }

  return updated;
}

// Resolve toda parcela "programado" cujo vencimento já chegou: se a
// matrícula já está cancelada nesse momento, cancela essa parcela e TODAS
// as próximas "programado" da mesma matrícula de uma vez (a carência pós-
// cancelamento termina aqui); senão, promove apenas a(s) vencida(s) para
// "pendente" (fluxo normal). Chamada tanto pelo fluxo lazy de leitura de
// pagamentos quanto por autorizarAcesso, para a catraca nunca decidir com
// dado desatualizado.
//
// Idempotente mesmo sob concorrência (ex.: duas chamadas simultâneas da
// catraca) sem precisar de transação: cada UPDATE é guardado por
// `status = "programado"`, então uma segunda chamada não encontra mais
// nada para tocar nas linhas que a primeira já resolveu.
export async function promoverOuCancelarParcelasVencidas(matriculaId?: string) {
  const db = getDb();
  const hoje = inicioDoDia();

  const condicoesVencidas = [
    eq(pagamento.status, "programado"),
    lte(pagamento.vencimento, hoje),
  ];
  if (matriculaId) condicoesVencidas.push(eq(pagamento.matriculaId, matriculaId));

  const matriculasAfetadas = await db
    .select({ matriculaId: pagamento.matriculaId })
    .from(pagamento)
    .where(and(...condicoesVencidas))
    .groupBy(pagamento.matriculaId);

  for (const { matriculaId: id } of matriculasAfetadas) {
    const [matriculaRow] = await db
      .select({ status: matricula.status })
      .from(matricula)
      .where(eq(matricula.id, id))
      .limit(1);
    if (!matriculaRow) continue;

    if (matriculaRow.status === "cancelada") {
      await db
        .update(pagamento)
        .set({ status: "cancelado", canceladoEm: new Date() })
        .where(
          and(eq(pagamento.matriculaId, id), eq(pagamento.status, "programado")),
        );
    } else {
      await db
        .update(pagamento)
        .set({ status: "pendente" })
        .where(
          and(
            eq(pagamento.matriculaId, id),
            eq(pagamento.status, "programado"),
            lte(pagamento.vencimento, hoje),
          ),
        );
    }
  }
}

export async function gerarMensalidadesPendentes(matriculaId?: string) {
  // Estende dataExpiracao e gera o pagamento do próximo ciclo para
  // matrículas (mensais e anuais) com renovação automática que já venceram.
  // Precisa rodar antes do select abaixo: só assim o teto de dataExpiracao
  // já vem atualizado para o loop de competências mensais que segue.
  await renovarMatriculasAutomaticas(matriculaId);
  await promoverOuCancelarParcelasVencidas(matriculaId);

  const db = getDb();
  const agora = new Date();

  const condicoes = [
    eq(matricula.periodicidade, "mensal"),
    eq(matricula.status, "assinada"),
  ];
  if (matriculaId) condicoes.push(eq(matricula.id, matriculaId));

  const matriculas = await db
    .select({
      id: matricula.id,
      dataInicio: matricula.dataInicio,
      dataExpiracao: matricula.dataExpiracao,
    })
    .from(matricula)
    .where(and(...condicoes));

  for (const item of matriculas) {
    if (item.dataExpiracao && item.dataExpiracao.getTime() < agora.getTime()) {
      continue;
    }
    await gerarProximasCompetencias(item);
  }
}
