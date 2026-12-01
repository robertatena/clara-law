// Polling público (mas limitado) usado por /sucesso pra duas coisas:
// 1. "pago" — se já existe uma linha em user_casos pra esse session_id/pix id,
//    ou seja, se o fulfillCheckout (que só roda depois que o Stripe/AbacatePay
//    confirmou o pagamento) já rodou. É o sinal que /sucesso usa pra saber se
//    pode disparar compra_concluida (PostHog) e a conversão do Google Ads —
//    sem isso, bastava alguém colar ?session_id=qualquer-coisa na URL pra
//    contar uma compra que nunca aconteceu.
// 2. "pronto" — se além de paga, a petição (só existe pro Kit Juizado) já tem
//    pelo menos uma versão gerada (completa ou parcial), pra mostrar os
//    botões de download.
// Aceita os dois formatos de redirect: Stripe manda ?session_id=..., o fluxo
// Pix manda ?src=pix&id=<transactionId>.

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { signCasoToken } from "@/lib/caso-acesso-token";

export const runtime = "nodejs";

export async function GET(req: Request) {
  if (!checkRateLimit(`caso-status:${clientIp(req)}`, 60, 10 * 60_000)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const url = new URL(req.url);
  const sessionId = url.searchParams.get("session_id");
  const pixId = url.searchParams.get("src") === "pix" ? url.searchParams.get("id") : null;

  if (!sessionId && !pixId) {
    return NextResponse.json({ pronto: false, pago: false });
  }

  const col = sessionId ? "stripe_session_id" : "abacate_transaction_id";
  const valor = sessionId || pixId || "";

  const { data: row, error } = await supabaseAdmin
    .from("user_casos")
    .select("id, peticao_status, tipo_caso")
    .eq(col, valor)
    .maybeSingle();

  // Erro de banco/schema não é "ainda não ficou pronto" — loga separado pra
  // não escondido atrás do polling normal (que é silencioso de propósito).
  if (error) {
    console.error("caso_status_query_error", { col, valor, code: error.code, message: error.message });
    return NextResponse.json({ pronto: false, pago: false, error: "servico_indisponivel" }, { status: 500 });
  }
  if (!row) {
    return NextResponse.json({ pronto: false, pago: false });
  }

  // salvarCasoNoSupabase grava tipo_caso = "analise_contrato" só pra esse
  // produto (ver lib/checkout-fulfillment.ts); qualquer outro valor é o Kit
  // Juizado. A linha só existe depois que fulfillCheckout rodou, ou seja,
  // depois que o Stripe/AbacatePay confirmou o pagamento — por isso "a linha
  // existe" já é o sinal de "pago", independente do status da petição.
  const produto = row.tipo_caso === "analise_contrato" ? "analise" : "pacote";

  if (row.peticao_status !== "parcial" && row.peticao_status !== "completo") {
    return NextResponse.json({ pronto: false, pago: true, produto });
  }

  let downloadToken: string;
  try {
    downloadToken = signCasoToken(row.id);
  } catch (err) {
    console.error("caso_status_sem_secret", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ pronto: false, pago: true, produto });
  }

  return NextResponse.json({ pronto: true, pago: true, produto, casoId: row.id, downloadToken });
}
