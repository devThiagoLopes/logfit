"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const tooltipStyle = {
  backgroundColor: "var(--popover)",
  color: "var(--popover-foreground)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  fontSize: 12,
  padding: "6px 10px",
};

function formatHoraMinuto(timestamp: number) {
  const data = new Date(timestamp);
  return `${String(data.getHours()).padStart(2, "0")}:${String(
    data.getMinutes(),
  ).padStart(2, "0")}`;
}

const TRES_HORAS_MS = 3 * 60 * 60 * 1000;

// Ticks fixos de 3 em 3 horas (00h, 03h, 06h...), alinhados ao horário do
// relógio — não ao início da janela. Como os dados são uma janela rolante
// das últimas 24h (a ponta direita é sempre "agora"), a posição de cada
// tick no eixo muda conforme o tempo passa, mas os rótulos continuam
// sempre os mesmos 8 horários.
function ticksDeTresEmTresHoras(inicio: number, fim: number) {
  const primeiro = new Date(inicio);
  primeiro.setMinutes(0, 0, 0);
  while (primeiro.getHours() % 3 !== 0 || primeiro.getTime() < inicio) {
    primeiro.setHours(primeiro.getHours() + 1);
  }

  const ticks: number[] = [];
  for (let tick = primeiro.getTime(); tick <= fim; tick += TRES_HORAS_MS) {
    ticks.push(tick);
  }
  return ticks;
}

// Degraus fixos de escala do eixo Y: a linha usa sempre o menor desses
// valores que ainda caiba o maior ponto da série. Acima de 50, o teto
// passa a ser a lotação máxima da academia (ou o próprio maior valor, se
// não houver lotação cadastrada ou ela for menor que os dados).
const ESCALAS_FIXAS = [5, 10, 25, 50];

function escalaMaximaDoEixo(maiorValor: number, lotacaoMaxima: number) {
  for (const escala of ESCALAS_FIXAS) {
    if (maiorValor <= escala) return escala;
  }
  return Math.max(lotacaoMaxima, maiorValor);
}

export function MovimentoPorHoraChart({
  data,
  lotacaoMaxima = 0,
}: {
  data: { horario: string; total: number }[];
  lotacaoMaxima?: number;
}) {
  const pontos = data.map((item) => ({
    horario: new Date(item.horario).getTime(),
    total: item.total,
  }));

  if (pontos.length === 0) {
    return (
      <div className="flex h-[220px] items-center justify-center text-sm text-muted-foreground">
        Sem dados de ocupação nas últimas 24 horas.
      </div>
    );
  }

  const ticks = ticksDeTresEmTresHoras(
    pontos[0].horario,
    pontos[pontos.length - 1].horario,
  );
  const maiorValor = Math.max(0, ...pontos.map((ponto) => ponto.total));
  const escalaMaxima = escalaMaximaDoEixo(maiorValor, lotacaoMaxima);

  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={pontos} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid
          vertical={false}
          stroke="var(--border)"
          strokeDasharray="3 3"
        />
        <XAxis
          dataKey="horario"
          type="number"
          domain={["dataMin", "dataMax"]}
          ticks={ticks}
          tickFormatter={formatHoraMinuto}
          tickLine={false}
          axisLine={false}
          tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
        />
        <YAxis
          allowDecimals={false}
          domain={[0, escalaMaxima]}
          tickLine={false}
          axisLine={false}
          width={32}
          tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          labelStyle={{ color: "var(--popover-foreground)" }}
          labelFormatter={(value) => formatHoraMinuto(Number(value))}
          formatter={(value) => [value, "Pessoas"]}
        />
        <Line
          type="monotone"
          dataKey="total"
          stroke="var(--chart-1)"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          dot={false}
          activeDot={{ r: 4 }}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}
