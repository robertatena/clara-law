"use client";

// Bloco "Passo 2: Consumidor.gov.br guiado" — reaproveitado tanto no
// resultado de /enviar (dados ainda em memória no wizard) quanto em
// /meu-caso (dados recarregados de leads.descricao_caso/tipo_caso via
// token). "use client" porque tem os dois eventos client-side do funil
// (consumidorgov_texto_copiado, consumidorgov_link_clicado) — um Server
// Component pode renderizar isso como filho sem problema.

import { useState } from "react";
import { trackEvent } from "@/lib/analytics/track";
import { gerarTextoConsumidorGov } from "@/lib/gerar-texto-consumidor-gov";
import { KIT_ENABLED } from "@/lib/feature-flags";

const PASSOS = [
  "Acesse consumidor.gov.br e cadastre-se (ou entre, se já tiver conta)",
  "Busque a empresa pelo nome ou CNPJ",
  "Abra uma reclamação nova e cole o texto acima",
  "Acompanhe a resposta pela própria plataforma — você recebe um prazo de resposta",
];

export default function ConsumidorGovBlock({ tipoCaso, descricaoCaso }: { tipoCaso: string; descricaoCaso: string }) {
  const [copiado, setCopiado] = useState(false);
  const texto = gerarTextoConsumidorGov(tipoCaso, descricaoCaso);

  return (
    <div className="rounded-[24px] border border-amber-200 bg-white p-6">
      <div className="flex items-center gap-3 mb-4">
        <div className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center text-amber-700 font-bold text-sm flex-shrink-0">2</div>
        <div>
          <div className="text-xs font-semibold text-amber-600 uppercase tracking-wider">Não precisa esperar o prazo da notificação acabar</div>
          <div className="text-lg font-bold text-[#0e2b50]">Registre no Consumidor.gov.br</div>
        </div>
      </div>
      <p className="text-sm text-slate-600 mb-4 leading-relaxed">
        Sem resposta em 3 dias? Você já pode registrar no Consumidor.gov.br — não precisa esperar o prazo final da notificação (10 dias) acabar. A Clara já aponta um texto pra você colar direto na reclamação — revise antes de enviar.
      </p>
      <div className="rounded-[14px] bg-slate-50 border border-slate-200 p-4 mb-4">
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Texto pra colar na reclamação</div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(texto);
              setCopiado(true);
              trackEvent("consumidorgov_texto_copiado", { caso: tipoCaso });
              setTimeout(() => setCopiado(false), 2000);
            }}
            className="rounded-full bg-[#0e2b50] text-white px-3 py-1.5 text-xs font-semibold"
          >
            {copiado ? "✓ Copiado!" : "📋 Copiar texto"}
          </button>
        </div>
        <div className="text-sm text-slate-700 whitespace-pre-line leading-relaxed">{texto}</div>
      </div>
      <div className="space-y-1.5 mb-4">
        {PASSOS.map((s, i) => (
          <div key={s} className="flex gap-2 items-start text-xs text-slate-600">
            <span className="w-5 h-5 rounded-full bg-slate-200 text-slate-700 font-bold text-[10px] flex items-center justify-center flex-shrink-0 mt-0.5">{i + 1}</span>
            <span>{s}</span>
          </div>
        ))}
      </div>
      <a
        href="https://consumidor.gov.br"
        target="_blank"
        rel="noreferrer"
        onClick={() => trackEvent("consumidorgov_link_clicado", { caso: tipoCaso })}
        className="inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white text-slate-700 text-xs font-semibold px-3 py-2"
      >
        Abrir consumidor.gov.br →
      </a>
      <p className="text-xs text-slate-400 mt-3 leading-relaxed">
        Nem toda empresa está cadastrada na plataforma. Se não encontrar a empresa, o próximo passo é o Procon{KIT_ENABLED ? " ou o Kit Juizado" : " ou o Reclame Aqui"}.
      </p>
    </div>
  );
}
