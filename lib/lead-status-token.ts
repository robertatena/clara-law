// Token assinado (HMAC) pra marcar o status do caso ("resolveu?") e pro
// link de checkout direto do e-mail de lembrete — mesmo padrão de
// lib/lead-unsub-token.ts. Segredo dedicado (LEAD_STATUS_SECRET), nunca
// reaproveitado de LEAD_LEMBRETE_SECRET ou outro (mesma convenção do
// projeto: um segredo por caso de uso). TTL de 90 dias cobre bem o período
// entre o plano grátis e a decisão de ir pro Juizado.

import crypto from "crypto";

const TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 dias

function getSecret(): string {
  const secret = process.env.LEAD_STATUS_SECRET;
  if (!secret) {
    throw new Error("LEAD_STATUS_SECRET não configurada");
  }
  return secret;
}

export type LeadStatusTokenPayload = { leadId: string; exp: number };

export function signLeadStatusToken(leadId: string): string {
  const payload: LeadStatusTokenPayload = { leadId, exp: Date.now() + TOKEN_TTL_MS };
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getSecret()).update(b64).digest("base64url");
  return `${b64}.${sig}`;
}

export function verifyLeadStatusToken(token: string): LeadStatusTokenPayload | null {
  const parts = (token || "").split(".");
  if (parts.length !== 2) return null;
  const [b64, sig] = parts;
  const expected = crypto.createHmac("sha256", getSecret()).update(b64).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as LeadStatusTokenPayload;
    if (!payload.leadId || typeof payload.exp !== "number") return null;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}
