import { eq } from "drizzle-orm";

import { auth } from "../src/lib/auth/auth";
import { getDb } from "../src/lib/db";
import { user } from "../src/lib/db/schema";

async function main() {
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  const name = "Administrador";

  // Sem fallback: um login padrão hardcoded (ex.: admin@logfit.com /
  // Admin@2026) fica público no histórico do repositório, e é fácil rodar
  // este script sem definir as variáveis — criaria o admin da conta real
  // com credencial conhecida por qualquer um que leia o código-fonte.
  if (!email || !password) {
    console.error(
      "Defina SEED_ADMIN_EMAIL e SEED_ADMIN_PASSWORD antes de rodar este script.",
    );
    process.exit(1);
  }

  await auth.api.signUpEmail({ body: { email, password, name } });
  await getDb().update(user).set({ role: "admin" }).where(eq(user.email, email));

  console.log(`Admin criado: ${email}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
