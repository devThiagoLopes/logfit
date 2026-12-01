// Converte uma data "civil" (sem horário relevante — ex: "2026-12-01" vindo
// de um <input type="date">) em meia-noite no fuso horário local.
//
// `new Date("2026-12-01")` interpreta esse formato como meia-noite UTC (regra
// do próprio JS para strings ISO sem horário). Em fusos negativos (ex.
// Brasil, UTC-3) isso desloca a data em 1 dia ao formatar ou comparar com
// `new Date()`/`Intl.DateTimeFormat` sem fuso explícito — que é como o resto
// do sistema lida com datas (vencimento de parcelas, "hoje" em
// `inicioDoDia()`, etc). Também aceita um timestamp ISO completo (ex: testes
// que chamam os services direto com `new Date().toISOString()`), usando só a
// parte da data.
export function parseDataCivil(valor: string): Date {
  const [ano, mes, dia] = valor.slice(0, 10).split("-").map(Number);
  return new Date(ano, mes - 1, dia);
}
