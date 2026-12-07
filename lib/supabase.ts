import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_KEY!;

export const supabase = createClient(supabaseUrl, supabaseKey);

export async function salvarCaso(dados: {
  tipo_caso: string;
  cia_aerea: string;
  nome_completo: string;
  cpf: string;
  email_usuario: string;
  telefone: string;
  num_voo: string;
  data_voo: string;
  tempo_atraso: string;
  recebeu_comida: string;
  recebeu_hotel: string;
  despesas_extras: string;
  contrato_aceito: boolean;
}) {
  const { data, error } = await supabase
    .from("casos")
    .insert([{ ...dados, contrato_aceito_em: new Date().toISOString() }])
    .select()
    .single();

  if (error) throw error;
  return data;
}

function pastaPassageiro(nomeCompleto: string, casoId: string) {
  const slug = nomeCompleto
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `${slug}_${casoId.slice(0, 8)}`;
}

export async function uploadDocumento(casoId: string, arquivo: File, nome: string, nomePassageiro = "") {
  const ext = arquivo.name.split(".").pop();
  const pasta = pastaPassageiro(nomePassageiro, casoId);
  const path = `${pasta}/${nome}.${ext}`;

  const { error } = await supabase.storage
    .from("Documentos Clara")
    .upload(path, arquivo, { upsert: true });

  if (error) throw error;
  return path;
}

export async function uploadContrato(casoId: string, blob: Blob, nomePassageiro = "") {
  const pasta = pastaPassageiro(nomePassageiro, casoId);
  const path = `contratos/${pasta}/contrato.pdf`;
  const { error } = await supabase.storage
    .from("Documentos Clara")
    .upload(path, blob, { upsert: true, contentType: "application/pdf" });
  if (error) throw error;
  return path;
}

// Grava via /api/leads (service role, servidor) em vez do cliente anon
// direto — a tabela leads tem RLS com policy de INSERT pra anon mas SEM
// policy de SELECT (não expõe e-mail de ninguém), então um insert feito no
// browser com .select() pedia RETURNING, era negado pelo RLS e o insert
// inteiro falhava com 401 (achado real: a tabela tinha 0 linhas por isso).
export async function salvarLead(dados: {
  email: string;
  origem: "caso" | "contrato" | "jec";
  tipo_caso?: string;
  querLembrete?: boolean;
  descricaoCaso?: string;
  utm?: { utm_source?: string; utm_medium?: string; utm_campaign?: string };
}): Promise<void> {
  if (!dados.email) return;
  try {
    await fetch("/api/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dados),
    });
  } catch (err) {
    console.log("Erro ao salvar lead:", err instanceof Error ? err.message : err);
  }
}

export async function marcarEmailEnviado(casoId: string) {
  const { error } = await supabase
    .from("casos")
    .update({ email_enviado: true, email_enviado_em: new Date().toISOString(), status: "email_enviado" })
    .eq("id", casoId);

  if (error) throw error;
}
