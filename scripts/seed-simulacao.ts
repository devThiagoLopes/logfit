// Script de simulação para o banco LOCAL (Docker), nunca para produção/Neon.
// Popula alunos/matrículas/pagamentos/check-ins cobrindo todos os status e
// situações do sistema, reaproveitando os services reais sempre que possível
// (createMatricula/assinarMatricula/cancelarMatricula) e só indo direto ao
// banco onde a regra de negócio real não alcança (histórico de parcelas
// pagas em meses anteriores, backdatar cancelamentos, etc).
//
// Uso: npm run db:seed-simulacao

import { and, eq } from "drizzle-orm";

import { getDb } from "../src/lib/db";
import { aluno } from "../src/lib/db/aluno-schema";
import { checkin } from "../src/lib/db/checkin-schema";
import { dispositivo } from "../src/lib/db/dispositivo-schema";
import { matricula } from "../src/lib/db/matricula-schema";
import { pagamento } from "../src/lib/db/pagamento-schema";
import { plano } from "../src/lib/db/plano-schema";
import { createAluno } from "../src/services/alunos";
import { assinarMatricula, cancelarMatricula, createMatricula } from "../src/services/matriculas";
import type { CreateAlunoInput } from "../src/lib/validations/aluno";

function assertBancoLocal() {
  const url = process.env.DATABASE_URL ?? "";
  if (url.includes(".neon.tech")) {
    console.error(
      "DATABASE_URL aponta para Neon — este script é só para o banco local (Docker). Abortando.",
    );
    process.exit(1);
  }
}

// ===== Helpers de data =====

const agora = new Date();

function addDias(data: Date, dias: number) {
  const d = new Date(data);
  d.setDate(d.getDate() + dias);
  return d;
}

function addMesesLocal(data: Date, meses: number) {
  const d = new Date(data);
  d.setMonth(d.getMonth() + meses);
  return d;
}

function isoLocal(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dia}`;
}

// Horário "hoje" num dado hh:mm, mas nunca no futuro em relação a "agora"
// (garante que o script funcione em qualquer horário do dia em que rodar).
function hojeAs(hora: number, minuto: number) {
  const d = new Date(agora);
  d.setHours(hora, minuto, 0, 0);
  const limite = new Date(agora.getTime() - 15 * 60_000);
  return d.getTime() < limite.getTime() ? d : limite;
}

function minutosAtras(min: number) {
  return new Date(agora.getTime() - min * 60_000);
}

function horasAtras(h: number) {
  return new Date(agora.getTime() - h * 3600_000);
}

// ===== Helper de CPF válido (mesmo algoritmo usado nos testes de serviço) =====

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

function cpfMascarado(cpfFormatado: string) {
  const digitos = cpfFormatado.replace(/\D/g, "");
  return "*".repeat(digitos.length - 2) + digitos.slice(-2);
}

const FORMAS = ["pix", "cartao_credito", "dinheiro", "cartao_debito"] as const;
function formaRotativa(index: number) {
  return FORMAS[index % FORMAS.length];
}

async function main() {
  assertBancoLocal();
  const db = getDb();

  // ===== 1. Dispositivo: lotação coerente com o tamanho da simulação =====
  const [catraca] = await db
    .select()
    .from(dispositivo)
    .where(eq(dispositivo.nome, "Catraca Entrada Principal"))
    .limit(1);
  if (!catraca) throw new Error("Dispositivo 'Catraca Entrada Principal' não encontrado.");

  await db
    .update(dispositivo)
    .set({ lotacaoMaxima: 10 })
    .where(eq(dispositivo.id, catraca.id));
  console.log("Dispositivo: lotação máxima ajustada para 10.");

  // ===== 2. Zera check-ins (dashboard) =====
  await db.delete(checkin);
  console.log("Check-ins existentes removidos.");

  // ===== 3. Planos existentes =====
  const [planoMensal] = await db
    .select()
    .from(plano)
    .where(eq(plano.nome, "Plano Mensal Básico"))
    .limit(1);
  const [planoTrimestral] = await db
    .select()
    .from(plano)
    .where(eq(plano.nome, "Plano Trimestral Plus"))
    .limit(1);
  if (!planoMensal || !planoTrimestral) {
    throw new Error("Planos 'Plano Mensal Básico'/'Plano Trimestral Plus' não encontrados.");
  }

  // ===== 4. Alunos existentes (reaproveitados) =====
  async function alunoPorNome(nome: string) {
    const [row] = await db.select().from(aluno).where(eq(aluno.nome, nome)).limit(1);
    if (!row) throw new Error(`Aluno existente '${nome}' não encontrado.`);
    return row;
  }

  const ana = await alunoPorNome("Ana Beatriz Souza");
  const bruno = await alunoPorNome("Bruno Carvalho Lima");
  const carla = await alunoPorNome("Carla Mendes Oliveira");
  const diego = await alunoPorNome("Diego Fernandes Rocha");
  const eduarda = await alunoPorNome("Eduarda Martins Costa");
  const thiago = await alunoPorNome("Thiago Henrique Marques Lopes");

  // ===== 5. Alunos novos =====
  async function novoAluno(nome: string, telefone: string, situacao: CreateAlunoInput["situacao"]) {
    return createAluno({
      nome,
      telefone,
      cpf: cpfAleatorio(),
      situacao,
      debito: 0,
      email: undefined,
      dataNascimento: undefined,
      genero: undefined,
      endereco: undefined,
      numero: undefined,
      bairro: undefined,
      cidade: undefined,
      uf: undefined,
      cep: undefined,
      rg: undefined,
      observacoes: undefined,
    });
  }

  const fernanda = await novoAluno("Fernanda Lima Rodrigues", "(19) 98111-2233", "ativo");
  const gustavo = await novoAluno("Gustavo Pereira Almeida", "(19) 98222-3344", "ativo");
  const helena = await novoAluno("Helena Santos Barbosa", "(19) 98333-4455", "trancado");
  const igor = await novoAluno("Igor Souza Teixeira", "(19) 98444-5566", "ativo");
  console.log(
    `4 novos alunos criados: ${fernanda.nome} (sem matrícula, de propósito), ${gustavo.nome}, ${helena.nome}, ${igor.nome}.`,
  );

  // ===== Helpers de matrícula/pagamento =====

  const anamneseVazia: never[] = [];

  async function criarEAssinar(
    alunoId: string,
    planoId: string,
    dataInicio: Date,
    dataExpiracao: Date,
    nomeAssinatura: string,
  ) {
    const criada = await createMatricula({
      alunoId,
      planoId,
      dataInicio: isoLocal(dataInicio),
      dataExpiracao: isoLocal(dataExpiracao),
      parcelarMensal: true,
      periodicidadePersonalizada: null,
      valorPersonalizado: null,
      anamnese: anamneseVazia,
    });

    const assinada = await assinarMatricula(criada.token, {
      nome: nomeAssinatura,
      assinaturaImagem: "data:image/png;base64,c2ltdWxhZG8=",
      concordo: true,
    });
    if (!assinada) throw new Error(`Falha ao assinar matrícula recém-criada (${nomeAssinatura}).`);

    // Cosmético: alinha assinadoEm à data de início simulada (o service
    // sempre usa "agora", mas aqui a matrícula nasceu no passado).
    await db
      .update(matricula)
      .set({ assinadoEm: addDias(dataInicio, 1) })
      .where(eq(matricula.id, criada.id));

    return assinada;
  }

  async function marcarParcelaPaga(matriculaId: string, numeroParcela: number, pagoEm: Date, formaIndex: number) {
    await db
      .update(pagamento)
      .set({ status: "pago", pagoEm, formaPagamento: formaRotativa(formaIndex) })
      .where(and(eq(pagamento.matriculaId, matriculaId), eq(pagamento.numeroParcela, numeroParcela)));
  }

  async function inserirParcela(
    matriculaId: string,
    numeroParcela: number,
    valor: string,
    vencimento: Date,
    status: "pendente" | "pago" | "programado" | "cancelado",
    extra: { pagoEm?: Date; canceladoEm?: Date; formaIndex?: number } = {},
  ) {
    await db.insert(pagamento).values({
      matriculaId,
      numeroParcela,
      valor,
      vencimento,
      status,
      pagoEm: extra.pagoEm,
      canceladoEm: extra.canceladoEm,
      formaPagamento: extra.formaIndex !== undefined ? formaRotativa(extra.formaIndex) : null,
    });
  }

  async function cancelarComData(matriculaId: string, canceladaEm: Date) {
    await cancelarMatricula(matriculaId);
    await db.update(matricula).set({ canceladaEm }).where(eq(matricula.id, matriculaId));
  }

  // ===== 6. Ana — mensal, "em dia" (2 pagas + 1 programada) =====
  {
    const dataInicio = addMesesLocal(agora, -2);
    const dataExpiracao = addDias(agora, 15);
    const m = await criarEAssinar(ana.id, planoMensal.id, dataInicio, dataExpiracao, ana.nome);
    await marcarParcelaPaga(m.id, 1, addDias(dataInicio, 2), 0);
    await inserirParcela(m.id, 2, "99.90", addMesesLocal(dataInicio, 1), "pago", {
      pagoEm: addDias(addMesesLocal(dataInicio, 1), 2),
      formaIndex: 1,
    });
    await inserirParcela(m.id, 3, "99.90", addDias(agora, 10), "programado");
  }

  // ===== 7. Bruno — mensal, pagamento atrasado =====
  {
    const dataInicio = addMesesLocal(agora, -2);
    const dataExpiracao = addDias(agora, 15);
    const m = await criarEAssinar(bruno.id, planoMensal.id, dataInicio, dataExpiracao, bruno.nome);
    await marcarParcelaPaga(m.id, 1, addDias(dataInicio, 2), 2);
    await inserirParcela(m.id, 2, "99.90", addDias(agora, -8), "pendente");
  }

  // ===== 8. Carla — trimestral, assinada hoje, 1ª parcela pendente =====
  // (assinarMatricula já gera as 3 parcelas certas: 1 pendente + 2 programado)
  {
    // dataInicio 2 dias no futuro: a pendência "primeira_parcela_pendente"
    // (src/services/matriculas.ts getMatriculasPendentesPrimeiraParcela)
    // compara vencimento >= new Date() (timestamp exato, não "início do
    // dia") — com vencimento em hoje à meia-noite, a pendência desaparece
    // tão logo o dia avança.
    const dataInicioCarla = addDias(agora, 2);
    await criarEAssinar(
      carla.id,
      planoTrimestral.id,
      dataInicioCarla,
      addMesesLocal(dataInicioCarla, 3),
      carla.nome,
    );
  }

  // ===== 9. Diego — mensal, aguardando assinatura (nunca assinada) =====
  {
    await createMatricula({
      alunoId: diego.id,
      planoId: planoMensal.id,
      dataInicio: isoLocal(agora),
      dataExpiracao: isoLocal(addMesesLocal(agora, 1)),
      parcelarMensal: true,
      periodicidadePersonalizada: null,
      valorPersonalizado: null,
      anamnese: anamneseVazia,
    });
  }

  // ===== 10. Eduarda — trimestral, expirada (sem renovação automática) =====
  {
    const dataExpiracao = addDias(agora, -20);
    const dataInicio = addMesesLocal(dataExpiracao, -3);
    const m = await criarEAssinar(eduarda.id, planoTrimestral.id, dataInicio, dataExpiracao, eduarda.nome);
    await marcarParcelaPaga(m.id, 1, addDias(dataInicio, 2), 0);
    await marcarParcelaPaga(m.id, 2, addDias(addMesesLocal(dataInicio, 1), 2), 1);
    await marcarParcelaPaga(m.id, 3, addDias(addMesesLocal(dataInicio, 2), 2), 2);
  }

  // ===== 11. Gustavo — mensal, cancelada definitivamente (>10 dias) =====
  {
    const dataInicio = addMesesLocal(agora, -5);
    const dataExpiracao = addMesesLocal(dataInicio, 1);
    const canceladaEm = addDias(agora, -15);
    const m = await criarEAssinar(gustavo.id, planoMensal.id, dataInicio, dataExpiracao, gustavo.nome);
    await marcarParcelaPaga(m.id, 1, addDias(dataInicio, 2), 3);
    await inserirParcela(m.id, 2, "99.90", addMesesLocal(dataInicio, 1), "cancelado", { canceladoEm: canceladaEm });
    await inserirParcela(m.id, 3, "99.90", addMesesLocal(dataInicio, 2), "cancelado", { canceladoEm: canceladaEm });
    await cancelarComData(m.id, canceladaEm);
  }

  // ===== 12. Helena — trancada, matrícula cancelada =====
  {
    const dataInicio = addMesesLocal(agora, -3);
    const dataExpiracao = addMesesLocal(dataInicio, 1);
    const canceladaEm = addDias(agora, -20);
    const m = await criarEAssinar(helena.id, planoMensal.id, dataInicio, dataExpiracao, helena.nome);
    await marcarParcelaPaga(m.id, 1, addDias(dataInicio, 2), 0);
    await inserirParcela(m.id, 2, "99.90", addMesesLocal(dataInicio, 1), "cancelado", { canceladoEm: canceladaEm });
    await cancelarComData(m.id, canceladaEm);
  }

  // ===== 13. Igor — matrícula antiga cancelada + matrícula atual ativa =====
  {
    const dataInicioAntiga = addMesesLocal(agora, -5);
    const dataExpiracaoAntiga = addMesesLocal(dataInicioAntiga, 1);
    const canceladaEmAntiga = addMesesLocal(agora, -3);
    const antiga = await criarEAssinar(
      igor.id,
      planoMensal.id,
      dataInicioAntiga,
      dataExpiracaoAntiga,
      igor.nome,
    );
    await marcarParcelaPaga(antiga.id, 1, addDias(dataInicioAntiga, 2), 1);
    await inserirParcela(
      antiga.id,
      2,
      "99.90",
      addMesesLocal(dataInicioAntiga, 1),
      "cancelado",
      { canceladoEm: canceladaEmAntiga },
    );
    await cancelarComData(antiga.id, canceladaEmAntiga);

    const dataInicioAtual = addMesesLocal(agora, -2);
    const dataExpiracaoAtual = addDias(agora, 15);
    const atual = await criarEAssinar(
      igor.id,
      planoMensal.id,
      dataInicioAtual,
      dataExpiracaoAtual,
      igor.nome,
    );
    await marcarParcelaPaga(atual.id, 1, addDias(dataInicioAtual, 2), 2);
    await inserirParcela(atual.id, 2, "99.90", addMesesLocal(dataInicioAtual, 1), "pago", {
      pagoEm: addDias(addMesesLocal(dataInicioAtual, 1), 2),
      formaIndex: 3,
    });
    await inserirParcela(atual.id, 3, "99.90", addDias(agora, 10), "programado");
  }

  console.log("Matrículas e pagamentos simulados criados.");

  // ===== 14. Check-ins =====
  // Fernanda nunca aparece (nunca matriculou, nunca tentou entrar).
  // Quem tem acesso válido AGORA: Ana, Bruno, Igor, Thiago (carência).
  // Sempre negados: Carla (1ª parcela pendente), Diego (aguardando
  // assinatura), Eduarda (expirada), Gustavo (cancelada, fora da
  // carência), Helena (trancada).

  type NovoCheckin = {
    alunoId: string;
    cpf: string;
    liberado: boolean;
    motivo?: string;
    sentido?: "entrada" | "saida";
    ocorridoEm: Date;
  };

  const linhas: NovoCheckin[] = [];

  function push(linha: NovoCheckin) {
    linhas.push(linha);
  }

  // --- Camada 1: timeline de hoje + negados ao longo do dia ---
  push({ alunoId: carla.id, cpf: carla.cpf!, liberado: false, motivo: "Matrícula pendente de pagamento.", ocorridoEm: hojeAs(7, 15) });
  push({ alunoId: thiago.id, cpf: thiago.cpf!, liberado: true, sentido: "entrada", ocorridoEm: hojeAs(9, 0) });
  push({ alunoId: thiago.id, cpf: thiago.cpf!, liberado: true, sentido: "saida", ocorridoEm: hojeAs(9, 45) });
  push({ alunoId: diego.id, cpf: diego.cpf!, liberado: false, motivo: "Sem matrícula ativa.", ocorridoEm: hojeAs(10, 30) });
  push({ alunoId: eduarda.id, cpf: eduarda.cpf!, liberado: false, motivo: "Sem matrícula ativa.", ocorridoEm: hojeAs(16, 0) });
  push({ alunoId: bruno.id, cpf: bruno.cpf!, liberado: true, sentido: "entrada", ocorridoEm: hojeAs(18, 0) });

  // --- "Ao vivo" (últimos ~10 minutos) ---
  push({ alunoId: gustavo.id, cpf: gustavo.cpf!, liberado: false, motivo: "Sem matrícula ativa.", ocorridoEm: minutosAtras(7) });
  push({ alunoId: helena.id, cpf: helena.cpf!, liberado: false, motivo: "Matrícula trancada.", ocorridoEm: minutosAtras(9) });
  push({ alunoId: igor.id, cpf: igor.cpf!, liberado: true, sentido: "entrada", ocorridoEm: minutosAtras(4) });
  push({ alunoId: ana.id, cpf: ana.cpf!, liberado: true, sentido: "entrada", ocorridoEm: minutosAtras(2) });

  // --- Camada 2: preenchimento das últimas 24h (fora de "hoje"), para o
  // gráfico de ocupação ter um pico também na parte "ontem" da janela
  // rolante, e um vale na madrugada. Só gente com acesso válido agora.
  push({ alunoId: ana.id, cpf: ana.cpf!, liberado: true, sentido: "entrada", ocorridoEm: horasAtras(13) });
  push({ alunoId: ana.id, cpf: ana.cpf!, liberado: true, sentido: "saida", ocorridoEm: horasAtras(12) });
  push({ alunoId: bruno.id, cpf: bruno.cpf!, liberado: true, sentido: "entrada", ocorridoEm: horasAtras(22) });
  push({ alunoId: bruno.id, cpf: bruno.cpf!, liberado: true, sentido: "saida", ocorridoEm: horasAtras(21) });
  push({ alunoId: igor.id, cpf: igor.cpf!, liberado: true, sentido: "entrada", ocorridoEm: horasAtras(7) });
  push({ alunoId: igor.id, cpf: igor.cpf!, liberado: true, sentido: "saida", ocorridoEm: horasAtras(6) });

  // --- Camada 3: volume dos últimos ~27 dias (fora da janela de 24h),
  // para o gráfico "Movimento por dia da semana" ter um pico visível.
  // Peso por dia da semana (0=domingo...6=sábado): pico na quinta.
  const pesoPorDiaSemana = [1, 4, 3, 3, 5, 3, 2];

  type VisitanteHistorico = { id: string; cpf: string; ateQuantosDiasAtras: number };
  const visitantes: VisitanteHistorico[] = [
    { id: ana.id, cpf: ana.cpf!, ateQuantosDiasAtras: 28 },
    { id: bruno.id, cpf: bruno.cpf!, ateQuantosDiasAtras: 28 },
    { id: igor.id, cpf: igor.cpf!, ateQuantosDiasAtras: 28 },
    { id: eduarda.id, cpf: eduarda.cpf!, ateQuantosDiasAtras: 20 }, // parou de vir quando venceu
    { id: gustavo.id, cpf: gustavo.cpf!, ateQuantosDiasAtras: 15 }, // parou de vir quando cancelou
  ];

  for (let diasAtras = 2; diasAtras <= 28; diasAtras++) {
    const dataBase = addDias(agora, -diasAtras);
    const pesoDia = pesoPorDiaSemana[dataBase.getDay()];
    const elegiveis = visitantes.filter((v) => diasAtras <= v.ateQuantosDiasAtras);

    for (let i = 0; i < pesoDia; i++) {
      const visitante = elegiveis[Math.floor(Math.random() * elegiveis.length)];
      const hora = 6 + Math.floor(Math.random() * 15); // 06h-20h
      const minuto = Math.floor(Math.random() * 60);
      const ocorridoEm = new Date(dataBase);
      ocorridoEm.setHours(hora, minuto, 0, 0);
      push({ alunoId: visitante.id, cpf: visitante.cpf, liberado: true, sentido: "entrada", ocorridoEm });
    }
  }

  await db.insert(checkin).values(
    linhas.map((linha) => ({
      dispositivoId: catraca.id,
      alunoId: linha.alunoId,
      identificadorTipo: "cpf" as const,
      identificadorValor: cpfMascarado(linha.cpf),
      liberado: linha.liberado,
      motivo: linha.motivo,
      sentido: linha.sentido,
      ocorridoEm: linha.ocorridoEm,
    })),
  );
  console.log(`${linhas.length} check-ins inseridos.`);

  // ===== 15. Resumo final =====
  const totalAlunos = await db.select().from(aluno);
  const totalMatriculas = await db.select().from(matricula);
  const totalPagamentos = await db.select().from(pagamento);
  const totalCheckins = await db.select().from(checkin);

  const pagamentosPorStatus = totalPagamentos.reduce<Record<string, number>>((acc, p) => {
    acc[p.status] = (acc[p.status] ?? 0) + 1;
    return acc;
  }, {});
  const matriculasPorStatus = totalMatriculas.reduce<Record<string, number>>((acc, m) => {
    acc[m.status] = (acc[m.status] ?? 0) + 1;
    return acc;
  }, {});

  console.log("\n=== Resumo ===");
  console.log(`Alunos: ${totalAlunos.length}`);
  console.log(`Matrículas: ${totalMatriculas.length} —`, matriculasPorStatus);
  console.log(`Pagamentos: ${totalPagamentos.length} —`, pagamentosPorStatus);
  console.log(`Check-ins: ${totalCheckins.length}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
