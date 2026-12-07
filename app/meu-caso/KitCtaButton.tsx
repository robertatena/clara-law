"use client";

import { trackEvent } from "@/lib/analytics/track";

export default function KitCtaButton({ token }: { token: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        trackEvent("kit_cta_clicado", { produto: "pacote", metodo: "cartao", posicao: "meu_caso" });
        window.location.href = `/api/leads/checkout?token=${encodeURIComponent(token)}&origem=meu_caso`;
      }}
      className="w-full rounded-full bg-[#D4AF37] text-[#0e2b50] font-black text-base py-4"
    >
      Quero meu Kit Juizado — R$49,90 →
    </button>
  );
}
