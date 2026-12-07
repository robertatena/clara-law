// Link clicado nos botões "Resolveu" / "Ainda não" do e-mail de lembrete
// de 3 dias (lib/lembrete-dia3.ts) — sem login, autenticado só pelo token
// assinado (lib/lead-status-token.ts). Marca leads.status e dispara o
// evento server-side correspondente (sem navegador no clique de e-mail).

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { verifyLeadStatusToken } from "@/lib/lead-status-token";
import { captureServerEvent } from "@/lib/analytics/capture-server";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") || "";
  const valorRaw = url.searchParams.get("valor") || "";
  const dia = url.searchParams.get("dia") || "";
  const valor = valorRaw === "resolvido" || valorRaw === "nao_resolvido" ? valorRaw : null;

  let payload: ReturnType<typeof verifyLeadStatusToken>;
  try {
    payload = verifyLeadStatusToken(token);
  } catch (err) {
    console.error("leads_status_sem_secret", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "servico_indisponivel" }, { status: 500 });
  }
  if (!payload || !valor) {
    return NextResponse.json({ error: "token_ou_valor_invalido" }, { status: 400 });
  }

  const { error } = await supabaseAdmin
    .from("leads")
    .update({ status: valor, status_atualizado_em: new Date().toISOString() })
    .eq("id", payload.leadId);

  if (error) {
    console.error("leads_status_update_error", { leadId: payload.leadId, code: error.code, message: error.message });
    return NextResponse.json({ error: "servico_indisponivel" }, { status: 500 });
  }

  await captureServerEvent(payload.leadId, "lembrete_clicado", { dia, resposta: valor });

  if (valor === "resolvido") {
    return new NextResponse(
      `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8" /><title>Caso encerrado</title></head>
      <body style="font-family:Arial,sans-serif;background:#F8F7F4;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
        <div style="text-align:center;max-width:420px;padding:24px;">
          <h1 style="color:#1a2340;font-size:20px;">Que bom! Fechamos por aqui.</h1>
          <p style="color:#374151;font-size:14px;line-height:1.6;">Obrigado por contar pra gente. Se precisar da Clara de novo, é só voltar.</p>
        </div>
      </body></html>`,
      { headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }

  return NextResponse.redirect(`${url.origin}/meu-caso?token=${encodeURIComponent(token)}`, 302);
}
