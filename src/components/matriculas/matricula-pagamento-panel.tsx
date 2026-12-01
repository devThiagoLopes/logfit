import { AlertTriangle, Ban, CheckCircle2, Clock, Lock, Wallet } from "lucide-react";

import { ConcluirPagamentoDialog } from "@/components/pagamentos/concluir-pagamento-dialog";
import { FORMAS_PAGAMENTO_OPCOES } from "@/constants/forma-pagamento";
import type { PeriodicidadeKey } from "@/constants/periodicidade";
import type { MATRICULA_STATUSES } from "@/lib/db/matricula-schema";
import {
  getSituacaoPagamento,
  type getPagamentosByMatricula,
} from "@/services/pagamentos";

const ESTILO_SITUACAO = {
  pago: {
    wrapper: "border-emerald-200 bg-emerald-50",
    icon: "text-emerald-600",
    title: "text-emerald-900",
    text: "text-emerald-800",
    subtext: "text-emerald-700",
  },
  atrasado: {
    wrapper: "border-red-200 bg-red-50",
    icon: "text-red-600",
    title: "text-red-900",
    text: "text-red-800",
    subtext: "text-red-700",
  },
  pendente: {
    wrapper: "border-amber-200 bg-amber-50",
    icon: "text-amber-600",
    title: "text-amber-900",
    text: "text-amber-800",
    subtext: "text-amber-700",
  },
  programado: {
    wrapper: "border-slate-200 bg-slate-50",
    icon: "text-slate-600",
    title: "text-slate-900",
    text: "text-slate-800",
    subtext: "text-slate-700",
  },
  cancelado: {
    wrapper: "border-slate-200 bg-slate-100",
    icon: "text-slate-500",
    title: "text-slate-700",
    text: "text-slate-600",
    subtext: "text-slate-500",
  },
} as const;

const dateFormatter = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});

const vencimentoFormatter = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
});

const currencyFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

type Pagamentos = Awaited<ReturnType<typeof getPagamentosByMatricula>>;

export function MatriculaPagamentoPanel({
  pagamentos,
  alunoNome,
  status,
  periodicidade,
}: {
  pagamentos: Pagamentos;
  alunoNome: string;
  status: (typeof MATRICULA_STATUSES)[number];
  periodicidade: PeriodicidadeKey;
}) {
  if ((status !== "assinada" && status !== "cancelada") || pagamentos.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-muted/40 p-4 text-center">
        <Lock className="h-10 w-10 text-muted-foreground" />
        <p className="text-base font-semibold text-foreground">
          Pagamento bloqueado
        </p>
        <p className="text-sm text-muted-foreground">
          Disponível após{" "}
          {periodicidade === "diaria"
            ? "o preenchimento do formulário"
            : "a assinatura do documento"}
          .
        </p>
      </div>
    );
  }

  // A parcela "pendente" (no máximo uma, por construção) é sempre o ciclo
  // atual/em curso — já vencido ou não. Enquanto não existir nenhuma, o
  // retrato principal é o último pagamento confirmado (mês corrente já
  // quitado), não a próxima parcela — essa aparece só como complemento
  // (ver "Próxima parcela" abaixo). Só na ausência de qualquer parcela paga
  // é que a próxima "programado" vira o retrato principal (ex.: matrícula
  // recém-assinada, ainda sem nenhum pagamento), e só na ausência de
  // qualquer parcela viva cai para o último cancelamento.
  const pendenteAtual = pagamentos.find((item) => item.status === "pendente");

  const proximaProgramada = pagamentos
    .filter((item) => item.status === "programado")
    .sort((a, b) => a.numeroParcela - b.numeroParcela)[0];

  const ultimoPago = pagamentos
    .filter((item) => item.status === "pago")
    .sort((a, b) => b.numeroParcela - a.numeroParcela)[0];

  const ultimoCancelado = pagamentos
    .filter((item) => item.status === "cancelado")
    .sort((a, b) => b.numeroParcela - a.numeroParcela)[0];

  const pagamento =
    pendenteAtual ?? ultimoPago ?? proximaProgramada ?? ultimoCancelado;
  const situacao = getSituacaoPagamento(pagamento.status, pagamento.vencimento);
  const pago = situacao === "pago";
  const atrasado = situacao === "atrasado";
  const pendente = situacao === "pendente";
  const programado = situacao === "programado";
  const cancelado = situacao === "cancelado";
  const cor = ESTILO_SITUACAO[situacao];
  const numeroParcela = pagamento.numeroParcela;
  const parcelasPagas = pagamentos.filter((item) => item.status === "pago").length;
  const parcelado =
    periodicidade !== "diaria" &&
    periodicidade !== "mensal" &&
    pagamentos.length > 1;

  return (
    <div
      className={`flex flex-col items-center gap-3 rounded-xl border p-4 text-center ${cor.wrapper}`}
    >
      {pago ? (
        <CheckCircle2 className={`h-10 w-10 ${cor.icon}`} />
      ) : atrasado ? (
        <AlertTriangle className={`h-10 w-10 ${cor.icon}`} />
      ) : cancelado ? (
        <Ban className={`h-10 w-10 ${cor.icon}`} />
      ) : programado ? (
        <Clock className={`h-10 w-10 ${cor.icon}`} />
      ) : (
        <Wallet className={`h-10 w-10 ${cor.icon}`} />
      )}
      <p className={`text-base font-semibold ${cor.title}`}>
        {pago
          ? "Pagamento confirmado"
          : atrasado
            ? "Pagamento atrasado"
            : cancelado
              ? "Parcela cancelada"
              : programado
                ? "Próxima parcela programada"
                : "Pagamento pendente"}
      </p>
      {parcelado && (
        <p className={`text-xs ${cor.subtext}`}>
          Parcela {numeroParcela} de {pagamentos.length} · {parcelasPagas} paga
          {parcelasPagas === 1 ? "" : "s"}
        </p>
      )}
      <p className={`text-sm ${cor.text}`}>
        {currencyFormatter.format(Number(pagamento.valor))}
      </p>
      <p className={`text-xs ${cor.subtext}`}>
        Vencimento: {vencimentoFormatter.format(new Date(pagamento.vencimento))}
      </p>

      {pago ? (
        <>
          <p className="text-xs text-emerald-700">
            {pagamento.formaPagamento &&
              `via ${
                FORMAS_PAGAMENTO_OPCOES.find(
                  ({ key }) => key === pagamento.formaPagamento,
                )?.label
              } `}
            {pagamento.pagoEm &&
              `em ${dateFormatter.format(new Date(pagamento.pagoEm))}`}
          </p>
          {proximaProgramada && (
            <p className="text-xs text-emerald-700">
              Próxima parcela em{" "}
              {vencimentoFormatter.format(new Date(proximaProgramada.vencimento))}
            </p>
          )}
        </>
      ) : pendente || atrasado ? (
        <ConcluirPagamentoDialog
          pagamentoId={pagamento.id}
          alunoNome={alunoNome}
          valor={pagamento.valor}
        />
      ) : null}
    </div>
  );
}
