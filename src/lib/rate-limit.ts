// Limitador simples de requisições por janela de tempo, em memória.
//
// Objetivo: dificultar um script automatizado que, com um token de
// dispositivo comprometido, tentasse varrer /api/checkin/autorizar
// testando CPFs ou (mais fácil ainda, já que matrícula é sequencial)
// matrículas 1, 2, 3... para coletar nome/foto/situação de cada aluno.
// Uma catraca real não precisa de mais que poucas chamadas por segundo.
//
// Limitação conhecida: em deploy serverless (ex. Vercel) cada instância
// tem sua própria memória, então o limite é por instância, não global —
// não é uma garantia forte contra um atacante distribuído, mas já corta
// o caso comum de um script simples rodando em loop contra um único
// endpoint, e os 429 ficam registrados nos logs para detecção.
const registros = new Map<string, number[]>();

export function dentroDoLimite(
  chave: string,
  limite: number,
  janelaMs: number,
): boolean {
  const agora = Date.now();
  const timestamps = (registros.get(chave) ?? []).filter(
    (t) => agora - t < janelaMs,
  );

  if (timestamps.length >= limite) {
    registros.set(chave, timestamps);
    return false;
  }

  timestamps.push(agora);
  registros.set(chave, timestamps);
  return true;
}
