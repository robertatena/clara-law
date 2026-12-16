// Página de retomada do caso a partir do e-mail de lembrete de 3 dias
// ("Ainda não" resolvido) — Server Component, autenticado só pelo token
// assinado (lib/lead-status-token.ts), sem login. Mostra o mesmo bloco de
// Consumidor.gov.br guiado do resultado de /enviar (ConsumidorGovBlock),
// a partir do que foi persistido em leads.descricao_caso/tipo_caso, e o
// CTA do Kit Juizado como passo seguinte.

import { supabaseAdmin } from "@/lib/supabase-server";
import { verifyLeadStatusToken } from "@/lib/lead-status-token";
import ConsumidorGovBlock from "@/app/components/ConsumidorGovBlock";
import KitCtaButton from "./KitCtaButton";
import { KIT_ENABLED } from "@/lib/feature-flags";

const TITULO_POR_TIPO: Record<string, string> = {
  voo_atrasado: "Meu voo atrasou",
  voo_cancelado: "Meu voo foi cancelado",
  bagagem: "Minha bagagem foi perdida ou danificada",
  produto_defeito: "Comprei algo com defeito",
  cobranca_indevida: "Cobrança indevida ou Serasa",
  servico_nao_entregue: "Paguei por um serviço que não foi entregue",
};

export default async function MeuCasoPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;

  let payload: ReturnType<typeof verifyLeadStatusToken>;
  try {
    payload = verifyLeadStatusToken(token || "");
  } catch {
    return <MensagemErro texto="Link indisponível no momento. Tente novamente mais tarde." />;
  }
  if (!payload) {
    return <MensagemErro texto="Esse link não é mais válido." />;
  }

  const { data: lead } = await supabaseAdmin
    .from("leads")
    .select("tipo_caso, descricao_caso")
    .eq("id", payload.leadId)
    .maybeSingle();

  if (!lead) {
    return <MensagemErro texto="Não encontramos seu caso." />;
  }

  const tipoCaso = lead.tipo_caso || "";
  const titulo = TITULO_POR_TIPO[tipoCaso] || "Seu caso";

  return (
    <main className="min-h-screen bg-[#F8F7F4] py-10 px-4">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <div className="text-xs font-semibold text-[#185FA5] uppercase tracking-wider mb-1">Clara Law</div>
          <h1 className="text-2xl font-black text-[#0e2b50]">{titulo}</h1>
          <p className="text-sm text-slate-500 mt-1">A empresa ainda não resolveu? A Clara aponta o próximo passo.</p>
        </div>

        <ConsumidorGovBlock tipoCaso={tipoCaso} descricaoCaso={lead.descricao_caso || ""} />

        <div className="rounded-[24px] border-2 border-[#D4AF37] bg-white p-6">
          <div className="text-lg font-bold text-[#0e2b50] mb-2">Se o consumidor.gov.br também não resolver</div>
          {KIT_ENABLED ? (
            <>
              <p className="text-sm text-slate-600 mb-4 leading-relaxed">
                O próximo passo é o Juizado Especial. O Kit Juizado tem o modelo de petição pra você revisar antes de protocolar, e o passo a passo do JEC. <strong>R$49,90 · pagamento único.</strong>
              </p>
              <KitCtaButton token={token || ""} />
            </>
          ) : (
            <p className="text-sm text-slate-600 leading-relaxed">
              O próximo passo grátis é registrar no Procon ou no Reclame Aqui. O Juizado Especial é gratuito e dispensa advogado até 20 salários mínimos — o próprio cartório do JEC ajuda a formalizar a reclamação no balcão.
            </p>
          )}
        </div>
      </div>
    </main>
  );
}

function MensagemErro({ texto }: { texto: string }) {
  return (
    <main className="min-h-screen bg-[#F8F7F4] flex items-center justify-center px-4">
      <div className="text-center max-w-md">
        <h1 className="text-xl font-bold text-[#0e2b50] mb-2">Ops</h1>
        <p className="text-sm text-slate-600">{texto}</p>
      </div>
    </main>
  );
}
