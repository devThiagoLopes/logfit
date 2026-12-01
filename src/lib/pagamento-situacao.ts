// Lógica pura de situação de pagamento, sem dependência do banco — mesma
// ideia de matricula-situacao.ts: testável sem banco e segura para importar
// num Client Component sem arrastar o driver `postgres` para o bundle.

export const PAGAMENTO_SITUACOES = [
  "programado",
  "pendente",
  "atrasado",
  "pago",
  "cancelado",
] as const;

export type PagamentoSituacao = (typeof PAGAMENTO_SITUACOES)[number];

export function inicioDoDia(referencia: Date = new Date()) {
  const data = new Date(referencia);
  data.setHours(0, 0, 0, 0);
  return data;
}

// Atraso é contado por dia civil, não pelo horário exato do vencimento: um
// pagamento só passa a contar como atrasado a partir do dia SEGUINTE ao
// vencimento — no próprio dia (independente da hora) ainda está em dia.
export function estaVencido(vencimento: Date | string) {
  return new Date(vencimento).getTime() < inicioDoDia().getTime();
}

export function getSituacaoPagamento(
  status: string,
  vencimento: Date | string,
): PagamentoSituacao {
  if (status === "pago") return "pago";
  if (status === "cancelado") return "cancelado";
  if (status === "programado") return "programado";
  return estaVencido(vencimento) ? "atrasado" : "pendente";
}

// Decide com que status uma parcela nasce. A 1ª parcela de qualquer
// matrícula sempre nasce "pendente", nunca "programado" — mesmo que seu
// vencimento esteja no futuro (matrícula com dataInicio futura) — porque
// temPrimeiraParcelaPendente (bloqueio de acesso até a 1ª parcela ser paga)
// depende de encontrá-la com status "pendente". Só a partir da 2ª parcela a
// regra "programado se o vencimento ainda não chegou" se aplica.
export function decideStatusInicialParcela(
  numeroParcela: number,
  vencimento: Date | string,
): "pendente" | "programado" {
  if (numeroParcela === 1) return "pendente";
  return inicioDoDia(new Date(vencimento)).getTime() <= inicioDoDia().getTime()
    ? "pendente"
    : "programado";
}
