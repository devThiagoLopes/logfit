import { NextResponse } from "next/server";
import { toNextJsHandler } from "better-auth/next-js";

import { auth } from "@/lib/auth/auth";

const { GET, POST: authPost } = toNextJsHandler(auth);

export { GET };

// Autocadastro público fica desativado: contas só são criadas por um admin
// via /usuarios (services/usuarios.ts, que chama auth.api.signUpEmail
// diretamente, sem passar por esta rota HTTP). Sem este bloqueio, qualquer
// visitante conseguiria POSTar aqui, ganhar sessão com role "aluno"
// (defaultValue em lib/auth/auth.ts) e acessar o resto do dashboard.
export async function POST(request: Request) {
  const { pathname } = new URL(request.url);
  if (pathname.endsWith("/sign-up/email")) {
    return NextResponse.json(
      { error: "Cadastro público desativado." },
      { status: 403 },
    );
  }

  return authPost(request);
}
