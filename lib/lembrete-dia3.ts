// E-mail de lembrete, mandado pelo cron (app/api/cron/lembrete-dia3) 3 dias
// depois de alguém gerar o plano grátis — pergunta se a empresa já
// respondeu e, conforme a resposta, fecha o caso ou leva pro passo seguinte
// (Consumidor.gov.br, em /meu-caso). Reaproveita o transporter compartilhado
// de lib/mailer.ts.

import { transporter, emailConfigurado } from "@/lib/mailer";
import { signLeadUnsubToken } from "@/lib/lead-unsub-token";
import { signLeadStatusToken } from "@/lib/lead-status-token";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://www.claralaw.com.br";

function montarHtml(leadId: string): string {
  const statusToken = signLeadStatusToken(leadId);
  const linkResolvido = `${APP_URL}/api/leads/status?token=${encodeURIComponent(statusToken)}&valor=resolvido&dia=3`;
  const linkNaoResolvido = `${APP_URL}/api/leads/status?token=${encodeURIComponent(statusToken)}&valor=nao_resolvido&dia=3`;
  const linkDescadastro = `${APP_URL}/api/leads/descadastrar?token=${encodeURIComponent(signLeadUnsubToken(leadId))}`;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="UTF-8" /></head>
<body style="margin:0;padding:0;background:#F8F7F4;font-family:Arial,sans-serif;">
  <div style="max-width:600px;margin:0 auto;padding:32px 20px;">

    <div style="background:#1a2340;border-radius:12px;padding:24px;text-align:center;margin-bottom:20px;">
      <div style="color:#D4AF37;font-size:11px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;">Clara Law</div>
      <h1 style="color:#fff;font-size:22px;font-weight:800;margin:8px 0 0;">A empresa respondeu?</h1>
    </div>

    <div style="background:#fff;border-radius:12px;padding:28px 24px;border:1px solid #E0DDD6;">
      <p style="color:#374151;font-size:15px;line-height:1.7;margin:0 0 20px;">
        Há 3 dias você notificou a empresa através da Clara Law. Conta pra gente como ficou:
      </p>

      <div style="text-align:center;margin:24px 0;">
        <a href="${linkResolvido}" style="display:inline-block;background:#16A34A;color:#fff;font-weight:800;font-size:14px;padding:12px 22px;border-radius:40px;text-decoration:none;margin:4px;">
          ✓ Resolveu
        </a>
        <a href="${linkNaoResolvido}" style="display:inline-block;background:#D4AF37;color:#1a2340;font-weight:800;font-size:14px;padding:12px 22px;border-radius:40px;text-decoration:none;margin:4px;">
          Ainda não →
        </a>
      </div>

      <p style="color:#6b7280;font-size:14px;line-height:1.7;margin:20px 0 0;">
        Se ainda não resolveu, a Clara aponta o próximo passo — registrar no consumidor.gov.br com um texto pronto pra colar.
      </p>

      <hr style="border:none;border-top:1px solid #E0DDD6;margin:24px 0 16px;" />

      <p style="color:#9ca3af;font-size:11px;line-height:1.6;text-align:center;margin:0;">
        A Clara Law é uma plataforma educacional. Os documentos são orientativos.<br />
        Não quer mais receber esses lembretes? <a href="${linkDescadastro}" style="color:#9ca3af;text-decoration:underline;">Descadastrar</a>.
      </p>
    </div>

  </div>
</body>
</html>`;
}

export async function enviarLembreteDia3(email: string, leadId: string): Promise<void> {
  if (!emailConfigurado()) {
    console.warn("lembrete_dia3_skipped_missing_credentials");
    return;
  }
  await transporter.sendMail({
    from: `"Clara Law" <${process.env.GMAIL_USER}>`,
    to: email,
    subject: "A empresa respondeu?",
    html: montarHtml(leadId),
  });
}
