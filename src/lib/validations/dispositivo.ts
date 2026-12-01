import { z } from "zod";

import { DISPOSITIVO_TIPOS } from "@/lib/db/dispositivo-schema";

export const createDispositivoSchema = z
  .object({
    nome: z.string().trim().min(2, "Informe o nome do dispositivo").max(100),
    local: z
      .string()
      .trim()
      .max(100)
      .optional()
      .transform((value) => (value ? value : undefined)),
    tipo: z.enum(DISPOSITIVO_TIPOS).default("catraca"),
    // Campo vazio coerce("") vira 0, que falha em .positive() antes mesmo de
    // chegar no .refine() abaixo — aí quem aparece é essa mensagem genérica
    // em vez de "Informe a lotação máxima da catraca". Normaliza "" para
    // undefined antes do coerce para esse caso cair direto no refine.
    lotacaoMaxima: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.coerce.number().int().positive("Informe uma lotação válida").optional(),
    ),
  })
  .transform((data) => ({
    ...data,
    // Lotação só existe para catraca; vibração não usa o campo.
    lotacaoMaxima: data.tipo === "catraca" ? data.lotacaoMaxima : undefined,
  }))
  .refine(
    (data) => data.tipo !== "catraca" || data.lotacaoMaxima !== undefined,
    {
      message: "Informe a lotação máxima da catraca",
      path: ["lotacaoMaxima"],
    },
  );

export type CreateDispositivoFormInput = z.input<typeof createDispositivoSchema>;
export type CreateDispositivoInput = z.infer<typeof createDispositivoSchema>;
