"use client";

// Ponte client-side entre /api/leads/checkout (servidor) e o Stripe —
// existe só pra medir kit_cta_clicado num clique que veio de um link de
// e-mail (sem JS) sem precisar de uma exceção de captura server-side só
// pra esse evento. Dispara o evento e redireciona imediatamente.

import { useEffect } from "react";
import { trackEvent } from "@/lib/analytics/track";

export default function IrParaCheckout() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const url = params.get("url");
    const posicao = params.get("posicao") || undefined;
    if (!url) return;
    trackEvent("kit_cta_clicado", { produto: "pacote", metodo: "cartao", posicao });
    window.location.href = url;
  }, []);

  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", fontFamily: "Arial, sans-serif", color: "#1a2340" }}>
      Redirecionando para o pagamento…
    </div>
  );
}
