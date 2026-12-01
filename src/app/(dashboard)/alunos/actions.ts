"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { auth } from "@/lib/auth/auth";
import { hasRole } from "@/lib/permissions";
import { createAluno, updateAluno, deleteAluno } from "@/services/alunos";
import {
  createAlunoSchema,
  type CreateAlunoFormInput,
} from "@/lib/validations/aluno";

async function requireAdmin() {
  const session = await auth.api.getSession({ headers: await headers() });
  return hasRole(session?.user, ["admin"]);
}

// O Drizzle ORM envolve o erro do driver `postgres` num DrizzleQueryError
// cuja `.message` é só "Failed query: ..." — a mensagem real do Postgres
// (com "unique constraint") fica em `error.cause`, não em `error.message`.
function isCpfUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.message.includes("unique")) return true;
  return error.cause instanceof Error && error.cause.message.includes("unique");
}

export async function createAlunoAction(
  input: CreateAlunoFormInput,
): Promise<
  { error: string } | { success: true; id: string; nome: string }
> {
  if (!(await requireAdmin())) {
    return { error: "Você não tem permissão para cadastrar alunos." };
  }

  const parsed = createAlunoSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }

  let created;
  try {
    created = await createAluno(parsed.data);
  } catch (error) {
    if (isCpfUniqueViolation(error)) {
      return { error: "Já existe um aluno cadastrado com esse CPF." };
    }
    return { error: "Erro ao cadastrar aluno." };
  }

  revalidatePath("/alunos");
  return { success: true, id: created.id, nome: created.nome };
}

export async function updateAlunoAction(
  id: string,
  input: CreateAlunoFormInput,
) {
  if (!(await requireAdmin())) {
    return { error: "Você não tem permissão para editar alunos." };
  }

  const parsed = createAlunoSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }

  try {
    await updateAluno(id, parsed.data);
  } catch (error) {
    if (isCpfUniqueViolation(error)) {
      return { error: "Já existe um aluno cadastrado com esse CPF." };
    }
    return { error: "Erro ao atualizar aluno." };
  }

  revalidatePath("/alunos");
  return { success: true };
}

export async function deleteAlunoAction(id: string) {
  if (!(await requireAdmin())) {
    return { error: "Você não tem permissão para excluir alunos." };
  }

  try {
    await deleteAluno(id);
  } catch {
    return { error: "Erro ao excluir aluno." };
  }

  revalidatePath("/alunos");
  return { success: true };
}
