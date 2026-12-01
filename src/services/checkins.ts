import { and, asc, desc, eq, gte, lte } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { aluno } from "@/lib/db/aluno-schema";
import { checkin } from "@/lib/db/checkin-schema";
import { dispositivo } from "@/lib/db/dispositivo-schema";
import { getAlunoByMatriculaOuCpf } from "@/services/alunos";
import { getUltimaMatriculaDoAluno, getSituacaoMatricula } from "@/services/matriculas";
import {
  promoverOuCancelarParcelasVencidas,
  temParcelaAtivaOuProgramada,
  temPagamentoAtrasado,
  temPrimeiraParcelaPendente,
} from "@/services/pagamentos";
import {
  autorizarAcessoSchema,
  registrarCheckinSchema,
  type AutorizarAcessoInput,
  type RegistrarCheckinInput,
} from "@/lib/validations/checkin";

export type AutorizarAcessoResultado =
  | { liberado: true; aluno: { nome: string; fotoUrl: string | null } }
  | { liberado: false; motivo: string };

// Regra de negócio de quem pode entrar agora. Reaproveita a situação da
// matrícula (getSituacaoMatricula) e o débito/pagamentos do aluno, sem
// duplicar nenhuma lógica já existente em matriculas/pagamentos.
export async function autorizarAcesso(
  input: AutorizarAcessoInput,
): Promise<AutorizarAcessoResultado> {
  const data = autorizarAcessoSchema.parse(input);

  const alunoEncontrado = await getAlunoByMatriculaOuCpf(data);
  if (!alunoEncontrado) {
    return { liberado: false, motivo: "Aluno não encontrado." };
  }
  if (alunoEncontrado.situacao === "inativo") {
    return { liberado: false, motivo: "Aluno inativo." };
  }
  if (alunoEncontrado.situacao === "trancado") {
    return { liberado: false, motivo: "Matrícula trancada." };
  }

  const ultimaMatricula = await getUltimaMatriculaDoAluno(alunoEncontrado.id);
  if (!ultimaMatricula) {
    return { liberado: false, motivo: "Sem matrícula ativa." };
  }

  // Garante que a transição "venceu, a matrícula está cancelada?" nunca
  // fica desatualizada na catraca, independente de alguém ter aberto o
  // dashboard antes (único outro lugar que dispara essa transição).
  await promoverOuCancelarParcelasVencidas(ultimaMatricula.id);

  const situacao = getSituacaoMatricula(
    ultimaMatricula.status,
    ultimaMatricula.dataExpiracao,
  );

  if (situacao !== "ativa") {
    // Carência pós-cancelamento: mesmo com a matrícula já "cancelada", o
    // aluno continua liberado enquanto existir parcela "pendente" (ciclo
    // atual, já pago/em uso) ou "programado" (ciclo futuro que a cascata
    // de cancelamento ainda não alcançou). Termina quando a transição
    // acima cancelar a última parcela viva.
    const emCarencia =
      situacao === "cancelada" &&
      (await temParcelaAtivaOuProgramada(ultimaMatricula.id));

    if (!emCarencia) {
      return { liberado: false, motivo: "Sem matrícula ativa." };
    }
  }

  // Contrato assinado não é suficiente: só libera depois que a primeira
  // parcela for confirmada (paga). Até lá, a matrícula está pendente.
  if (await temPrimeiraParcelaPendente(ultimaMatricula.id)) {
    return { liberado: false, motivo: "Matrícula pendente de pagamento." };
  }

  const emDebito =
    Number(alunoEncontrado.debito) > 0 ||
    (await temPagamentoAtrasado(alunoEncontrado.id));
  if (emDebito) {
    return { liberado: false, motivo: "Pagamento em atraso." };
  }

  return {
    liberado: true,
    aluno: { nome: alunoEncontrado.nome, fotoUrl: alunoEncontrado.fotoUrl },
  };
}

// Ingestão do evento reportado pelo dispositivo: não recalcula a regra, só
// persiste o liberado/motivo que o próprio dispositivo (ou um override
// manual na recepção) informou.
// Mascara o CPF bruto quando já resolvido para um aluno: o alunoId é
// suficiente para a auditoria, então não há motivo para reter o CPF em
// texto puro indefinidamente na tabela de check-in. Mantém só os 2 últimos
// dígitos (ajuda a conferir visualmente sem permitir reidentificação).
function mascararCpfSeResolvido(valor: string, alunoResolvido: boolean) {
  if (!alunoResolvido) return valor;
  const digitos = valor.replace(/\D/g, "");
  return `${"*".repeat(Math.max(digitos.length - 2, 0))}${digitos.slice(-2)}`;
}

export async function registrarCheckin(
  dispositivoId: string,
  input: RegistrarCheckinInput,
) {
  const data = registrarCheckinSchema.parse(input);

  const alunoEncontrado = await getAlunoByMatriculaOuCpf(data);
  const identificadorTipo = data.matricula ? "matricula" : "cpf";
  const identificadorValor = String(data.matricula ?? data.cpf);

  const [created] = await getDb()
    .insert(checkin)
    .values({
      dispositivoId,
      alunoId: alunoEncontrado?.id ?? null,
      identificadorTipo,
      identificadorValor:
        identificadorTipo === "cpf"
          ? mascararCpfSeResolvido(identificadorValor, Boolean(alunoEncontrado))
          : identificadorValor,
      liberado: data.liberado,
      motivo: data.motivo ?? null,
      sentido: data.sentido ?? null,
      ocorridoEm: data.ocorridoEm ?? new Date(),
    })
    .returning();

  return created;
}

export async function getCheckins(filtro?: {
  alunoId?: string;
  dispositivoId?: string;
  inicio?: Date;
  fim?: Date;
}) {
  const condicoes = [
    filtro?.alunoId ? eq(checkin.alunoId, filtro.alunoId) : undefined,
    filtro?.dispositivoId
      ? eq(checkin.dispositivoId, filtro.dispositivoId)
      : undefined,
    filtro?.inicio ? gte(checkin.ocorridoEm, filtro.inicio) : undefined,
    filtro?.fim ? lte(checkin.ocorridoEm, filtro.fim) : undefined,
  ].filter((condicao) => condicao !== undefined);

  return getDb()
    .select({
      id: checkin.id,
      liberado: checkin.liberado,
      motivo: checkin.motivo,
      sentido: checkin.sentido,
      identificadorTipo: checkin.identificadorTipo,
      identificadorValor: checkin.identificadorValor,
      ocorridoEm: checkin.ocorridoEm,
      alunoNome: aluno.nome,
      dispositivoNome: dispositivo.nome,
    })
    .from(checkin)
    .leftJoin(aluno, eq(checkin.alunoId, aluno.id))
    .innerJoin(dispositivo, eq(checkin.dispositivoId, dispositivo.id))
    .where(condicoes.length ? and(...condicoes) : undefined)
    .orderBy(desc(checkin.ocorridoEm));
}

export async function getCheckinsRecentes(limite = 10, janelaMinutos = 10) {
  const desde = new Date(Date.now() - janelaMinutos * 60 * 1000);

  return getDb()
    .select({
      id: checkin.id,
      liberado: checkin.liberado,
      motivo: checkin.motivo,
      sentido: checkin.sentido,
      identificadorValor: checkin.identificadorValor,
      ocorridoEm: checkin.ocorridoEm,
      alunoNome: aluno.nome,
      dispositivoNome: dispositivo.nome,
    })
    .from(checkin)
    .leftJoin(aluno, eq(checkin.alunoId, aluno.id))
    .innerJoin(dispositivo, eq(checkin.dispositivoId, dispositivo.id))
    .where(gte(checkin.ocorridoEm, desde))
    .orderBy(desc(checkin.ocorridoEm))
    .limit(limite);
}

// ===== Agregações para o dashboard =====

function intervaloDeHoje() {
  const inicio = new Date();
  inicio.setHours(0, 0, 0, 0);
  const fim = new Date();
  fim.setHours(23, 59, 59, 999);
  return { inicio, fim };
}

// "Pessoas na academia" é estimado: só os check-ins em que o dispositivo
// informou o sentido entram na conta de entradas/saídas (campo opcional,
// ver checkin-schema.ts). Passagens conta qualquer acesso liberado hoje,
// com ou sem sentido informado.
export async function getResumoCheckinHoje() {
  const { inicio, fim } = intervaloDeHoje();

  const linhas = await getDb()
    .select({
      liberado: checkin.liberado,
      sentido: checkin.sentido,
      alunoId: checkin.alunoId,
      identificadorValor: checkin.identificadorValor,
    })
    .from(checkin)
    .where(and(gte(checkin.ocorridoEm, inicio), lte(checkin.ocorridoEm, fim)))
    .orderBy(asc(checkin.ocorridoEm));

  let passagens = 0;
  let negados = 0;

  // Mesmo cpf/matrícula pode liberar várias vezes seguidas (reentrada,
  // leitura duplicada da catraca etc.) — isso não é gente nova entrando, é a
  // mesma pessoa. Por isso contamos presença pelo ÚLTIMO sentido de cada
  // pessoa no dia, não pela soma bruta de entradas/saídas.
  const ultimoSentidoPorPessoa = new Map<string, "entrada" | "saida">();

  for (const linha of linhas) {
    if (!linha.liberado) {
      negados += 1;
      continue;
    }
    passagens += 1;
    if (linha.sentido) {
      const pessoa = linha.alunoId ?? linha.identificadorValor;
      ultimoSentidoPorPessoa.set(pessoa, linha.sentido);
    }
  }

  const pessoasNaAcademia = [...ultimoSentidoPorPessoa.values()].filter(
    (sentido) => sentido === "entrada",
  ).length;

  return {
    passagensHoje: passagens,
    negadosHoje: negados,
    pessoasNaAcademia,
  };
}

const OCUPACAO_INTERVALO_MS = 15 * 60 * 1000;

// Série de ocupação (pessoas dentro do local) ao longo das últimas 24
// horas, amostrada numa grade regular de 15 em 15 minutos (em vez de um
// ponto por entrada/saída real). Mesma convenção de getResumoCheckinHoje:
// só check-ins com sentido informado entram na conta, pois é o único
// jeito de saber se alguém entrou ou saiu (campo opcional, nem toda
// catraca reporta).
//
// Pontos exatos de entrada/saída, por mais correto que pareça, deixam a
// curva "quebrada": eventos reais ficam agrupados de forma irregular (às
// vezes vários num minuto, às vezes nenhum por horas), e isso faz a curva
// do gráfico oscilar de forma inconsistente. Com espaçamento sempre
// igual, a curva monotone ondula de forma estável em todo o gráfico. A
// contrapartida é que uma mudança real só aparece no próximo ponto da
// grade (até 15 min de atraso visual), não no instante exato — troca
// aceita em favor do visual.
//
// type="natural" foi tentado de novo mesmo com a grade uniforme e ainda
// quebrou — fica descartado, usar sempre "monotone" aqui.
export async function getOcupacaoPorHorario() {
  const agora = new Date();
  const inicio = new Date(agora.getTime() - 24 * 60 * 60 * 1000);

  const linhas = await getDb()
    .select({
      ocorridoEm: checkin.ocorridoEm,
      sentido: checkin.sentido,
      alunoId: checkin.alunoId,
      identificadorValor: checkin.identificadorValor,
    })
    .from(checkin)
    .where(
      and(
        eq(checkin.liberado, true),
        gte(checkin.ocorridoEm, inicio),
        lte(checkin.ocorridoEm, agora),
      ),
    )
    .orderBy(asc(checkin.ocorridoEm));

  const eventos = linhas.filter((linha) => linha.sentido);

  const grade: number[] = [];
  for (
    let timestamp = inicio.getTime();
    timestamp < agora.getTime();
    timestamp += OCUPACAO_INTERVALO_MS
  ) {
    grade.push(timestamp);
  }
  grade.push(agora.getTime());

  const dentro = new Set<string>();
  let total = 0;
  let proximoEvento = 0;

  const serie = grade.map((timestamp) => {
    while (
      proximoEvento < eventos.length &&
      new Date(eventos[proximoEvento].ocorridoEm).getTime() <= timestamp
    ) {
      const evento = eventos[proximoEvento];
      const pessoa = evento.alunoId ?? evento.identificadorValor;
      if (evento.sentido === "entrada" && !dentro.has(pessoa)) {
        dentro.add(pessoa);
        total += 1;
      } else if (evento.sentido === "saida" && dentro.has(pessoa)) {
        dentro.delete(pessoa);
        total -= 1;
      }
      proximoEvento += 1;
    }
    return { timestamp, total };
  });

  return serie.map((ponto) => ({
    horario: new Date(ponto.timestamp).toISOString(),
    total: ponto.total,
  }));
}

const DIAS_SEMANA_LABEL = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
// Começa na segunda, igual ao calendário comercial.
const ORDEM_DIAS_SEMANA = [1, 2, 3, 4, 5, 6, 0];

export async function getMovimentoPorDiaSemana(dias = 30) {
  const desde = new Date();
  desde.setDate(desde.getDate() - dias);
  desde.setHours(0, 0, 0, 0);

  const linhas = await getDb()
    .select({ ocorridoEm: checkin.ocorridoEm })
    .from(checkin)
    .where(and(eq(checkin.liberado, true), gte(checkin.ocorridoEm, desde)));

  const contagemPorDia = new Array(7).fill(0) as number[];
  for (const linha of linhas) {
    contagemPorDia[new Date(linha.ocorridoEm).getDay()] += 1;
  }

  return ORDEM_DIAS_SEMANA.map((indiceDia) => ({
    dia: DIAS_SEMANA_LABEL[indiceDia],
    total: contagemPorDia[indiceDia],
  }));
}
