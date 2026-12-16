// Checkout do Kit Juizado direto a partir de um lead — usado pelo link do
// e-mail de lembrete de 10 dias (origem=email_d10) e pelo CTA de /meu-caso
// (origem=meu_caso). Autenticado só pelo token assinado
// (lib/lead-status-token.ts), sem login. Reaproveita a mesma sessão Stripe
// de /api/checkout (preço/produto "pacote") — nunca duplica o valor aqui.
//
// Redireciona pra /ir-para-checkout em vez de ir direto pro Stripe: é o
// jeito de medir kit_cta_clicado num clique de e-mail (sem JS) sem abrir
// uma exceção de captura server-side só pra esse evento — mantém
// kit_cta_clicado 100% client-side, igual ao resto do funil.

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { verifyLeadStatusToken } from "@/lib/lead-status-token";
import { KIT_ENABLED } from "@/lib/feature-flags";

export const runtime = "nodejs";

type Origem = "email_d10" | "meu_caso";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") || "";
  const origemRaw = url.searchParams.get("origem") || "";
  const origem: Origem = origemRaw === "meu_caso" ? "meu_caso" : "email_d10";

  // Decisão jurídica de 2026-12-09: o Kit Juizado não pode ser vendido até
  // definirmos o modelo (risco OAB/TRF-2). Links antigos (e-mail/bookmark)
  // caem em /meu-caso, que já mostra só os passos grátis com o Kit desligado.
  if (!KIT_ENABLED) {
    return NextResponse.redirect(`${url.origin}/meu-caso?token=${encodeURIComponent(token)}`, 302);
  }

  let payload: ReturnType<typeof verifyLeadStatusToken>;
  try {
    payload = verifyLeadStatusToken(token);
  } catch (err) {
    console.error("leads_checkout_sem_secret", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "servico_indisponivel" }, { status: 500 });
  }
  if (!payload) {
    return NextResponse.json({ error: "token_invalido" }, { status: 400 });
  }

  const { data: lead, error } = await supabaseAdmin
    .from("leads")
    .select("email, tipo_caso, descricao_caso")
    .eq("id", payload.leadId)
    .maybeSingle();

  if (error || !lead?.email) {
    console.error("leads_checkout_lead_nao_encontrado", { leadId: payload.leadId, code: error?.code });
    return NextResponse.json({ error: "lead_nao_encontrado" }, { status: 404 });
  }

  try {
    const res = await fetch(`${url.origin}/api/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: lead.email,
        origin: url.origin,
        produto: "pacote",
        metadata: {
          tipo_caso: lead.tipo_caso || "",
          descricao: lead.descricao_caso || "",
        },
      }),
    });
    const data = await res.json();
    if (!data.url) {
      return NextResponse.json({ error: "checkout_indisponivel" }, { status: 502 });
    }
    return NextResponse.redirect(
      `${url.origin}/ir-para-checkout?url=${encodeURIComponent(data.url)}&posicao=${encodeURIComponent(origem)}`,
      302
    );
  } catch (err) {
    console.error("leads_checkout_falhou", { leadId: payload.leadId, error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ error: "checkout_indisponivel" }, { status: 502 });
  }
}
