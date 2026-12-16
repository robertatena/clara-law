// Captura eventos de analytics direto do servidor (POST pra API de captura
// do PostHog) — necessário pro cron (lembrete_enviado) e pros cliques em
// link de e-mail (lembrete_clicado), que não têm navegador/JS pra usar
// lib/analytics/track.ts. Fire-and-forget: nunca lança, nunca bloqueia a
// resposta do cron/rota que chamou.
//
// distinctId é SEMPRE o id interno do lead (leads.id) — nunca e-mail, nunca
// nome. Mesmo cuidado de PII do analytics client-side, só que aqui não tem
// o filtro automático de lib/analytics/track.ts, então as properties
// passadas também precisam já vir limpas de PII pelo chamador.

export async function captureServerEvent(
  distinctId: string,
  event: string,
  properties?: Record<string, unknown>
): Promise<void> {
  try {
    const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!host || !key) return;

    await fetch(`${host}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: key,
        event,
        properties,
        distinct_id: distinctId,
        timestamp: new Date().toISOString(),
      }),
    });
  } catch (err) {
    console.error("capture_server_event_failed", { event, error: err instanceof Error ? err.message : String(err) });
  }
}
