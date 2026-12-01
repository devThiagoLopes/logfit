import { z } from "zod";

import { ALUNO_GENEROS, ALUNO_SITUACOES } from "@/lib/db/aluno-schema";

// Valida os dígitos verificadores do CPF (não só o formato), rejeitando
// sequências como 111.111.111-11 ou 123.456.789-00 que batem com a regex
// mas não correspondem a um CPF matematicamente válido.
function isValidCpf(cpf: string): boolean {
  const digits = cpf.replace(/\D/g, "");
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;

  const digitoVerificador = (tamanhoBase: number) => {
    const soma = digits
      .slice(0, tamanhoBase)
      .split("")
      .reduce(
        (acc, digito, index) => acc + Number(digito) * (tamanhoBase + 1 - index),
        0,
      );
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };

  return (
    digitoVerificador(9) === Number(digits[9]) &&
    digitoVerificador(10) === Number(digits[10])
  );
}

function optionalText(max: number) {
  return z
    .string()
    .trim()
    .max(max, `Máximo de ${max} caracteres`)
    .optional()
    .transform((value) => (value ? value : undefined));
}

export const createAlunoSchema = z.object({
  nome: z.string().trim().min(3, "Informe o nome completo").max(100),
  email: z
    .string()
    .trim()
    .max(160, "E-mail muito longo")
    .email("E-mail inválido")
    .optional()
    .or(z.literal(""))
    .transform((value) => (value ? value : undefined)),
  dataNascimento: optionalText(10),
  genero: z.enum(ALUNO_GENEROS).optional(),
  endereco: optionalText(120),
  numero: optionalText(10),
  bairro: optionalText(80),
  cidade: optionalText(80),
  uf: optionalText(2),
  cep: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined))
    .refine(
      (value) => !value || /^\d{5}-\d{3}$/.test(value),
      "CEP inválido. Use o formato 00000-000",
    ),
  telefone: z
    .string()
    .trim()
    .regex(
      /^\(\d{2}\) \d{4,5}-\d{4}$/,
      "Informe um telefone válido no formato (00) 00000-0000",
    ),
  cpf: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined))
    .refine(
      (value) => !value || /^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(value),
      "CPF inválido. Use o formato 000.000.000-00",
    )
    .refine((value) => !value || isValidCpf(value), "CPF inválido."),
  rg: optionalText(20),
  situacao: z.enum(ALUNO_SITUACOES).default("ativo"),
  debito: z.coerce.number().min(0, "Débito inválido").default(0),
  observacoes: optionalText(1000),
});

// Formato bruto digitado no formulário (antes do coerce/transform do Zod).
export type CreateAlunoFormInput = z.input<typeof createAlunoSchema>;

// Formato validado/normalizado, usado pelo service e pela Server Action.
export type CreateAlunoInput = z.infer<typeof createAlunoSchema>;
