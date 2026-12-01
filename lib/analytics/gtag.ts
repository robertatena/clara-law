// Helpers pro Google tag (gtag.js) carregado em app/layout.tsx. O gtag.js
// em si e o consent default (tudo 'denied') ficam no layout, porque
// precisam executar antes de qualquer outro script na página — aqui só
// ficam as duas chamadas que o resto do app precisa disparar depois.

export const GOOGLE_ADS_ID = "AW-18599619494";
export const GOOGLE_ADS_CONVERSAO_COMPRA = "Mz-TCJik4cAdEKbX_qRF";

declare global {
  interface Window {
    dataLayer: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export function gtagConsentUpdate(concedido: boolean): void {
  try {
    const estado = concedido ? "granted" : "denied";
    window.gtag?.("consent", "update", {
      ad_storage: estado,
      ad_user_data: estado,
      ad_personalization: estado,
      analytics_storage: estado,
    });
  } catch {
    // gtag pode não ter carregado ainda — segue sem bloquear a UI
  }
}

// Dispara a conversão "Compra" do Google Ads uma única vez por compra —
// dedupe por transaction_id fica a cargo de quem chama (ver app/sucesso).
export function gtagConversaoCompra(transactionId: string, valor: number): void {
  try {
    window.gtag?.("event", "conversion", {
      send_to: `${GOOGLE_ADS_ID}/${GOOGLE_ADS_CONVERSAO_COMPRA}`,
      value: valor,
      currency: "BRL",
      transaction_id: transactionId,
    });
  } catch {
    // gtag pode não ter carregado ainda — segue sem bloquear a UI
  }
}
