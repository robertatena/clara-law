"use client";

import LegalInsightsCard from "@/components/LegalInsightsCard";
import ContratoModal from "@/components/ContratoModal";
import { salvarCaso, uploadDocumento, uploadContrato, salvarLead } from "@/lib/supabase";
import { createBrowserSupabase } from "@/lib/supabase-auth";
import { gerarEmailEmpresa } from "@/lib/gerar-email-empresa";
import { maskBRL, parseBRL } from "@/lib/format-brl";
import { avaliarValorCausa, faixaSalarioMinimo } from "@/lib/jec-limites";
import { DisclaimerBox } from "@/app/components/DisclaimerBox";
import OrientacaoOrgaos from "@/components/OrientacaoOrgaos";
import ConsumidorGovBlock from "@/app/components/ConsumidorGovBlock";
import { trackEvent } from "@/lib/analytics/track";
import { lerUtm } from "@/lib/analytics/utm";
import { KIT_ENABLED } from "@/lib/feature-flags";
import { useEffect, useRef, useState } from "react";

// ─── HELPERS ──────────────────────────────────────────────────────────────────

// Flag temporária — Pix fora do ar por problema na API key AbacatePay.
// Reverter (true → false) quando a chave for reativada/trocada e o /api/pix/create
// voltar a retornar QR code em vez de "Invalid or inactive API key".
const PIX_TEMPORARIAMENTE_INDISPONIVEL = false;

function emailValido(email: string): boolean {
  const e = (email || "").trim();
  // Formato mínimo: algo + @ + algo + . + algo (sem espaços)
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

// ─── TIPOS ────────────────────────────────────────────────────────────────────

type Modo = "contrato" | "caso" | null;

type TipoCaso =
  | "voo_atrasado"
  | "voo_cancelado"
  | "bagagem"
  | "produto_defeito"
  | "cobranca_indevida"
  | "servico_nao_entregue"
  | "outro";

type ResultData = {
  score?: number;
  nota_geral?: number;
  resumo?: string;
  visao_geral?: string[];
  riscos_principais?: Array<{ titulo?: string; linguagem_simples?: string; risco?: string }>;
  pontos_atencao?: Array<{ titulo?: string; explicacao?: string; risco?: string; por_que_importa?: string }>;
  perguntas_para_negociar?: string[];
  email_pronto?: { assunto?: string; corpo?: string };
  analise_completa?: { leitura_detalhada?: string[]; recomendacoes?: string[] };
  base_legal?: Array<{ titulo?: string; fundamento?: string }>;
  grafico_risco?: { financeiro?: number; saida?: number; obrigacoes?: number };
  paywall?: { locked?: boolean; cta?: string; subtexto?: string };
  orientacao_final?: string;
  plano_acao?: {
    resumo_direitos?: string;
    email_empresa?: { assunto: string; corpo: string };
    pedidos_cabiveis?: string[];
  };
};

// ─── DADOS ────────────────────────────────────────────────────────────────────

const CONTRACT_TYPES = [
  "União estável / família", "Locação", "Compra e venda", "Prestação de serviços",
  "Trabalho", "Financiamento / empréstimo", "Plano de saúde", "Educação",
  "Assinatura / fidelidade", "Outro",
];

const ROLE_OPTIONS = [
  "Sou cliente / consumidor(a)", "Sou contratante", "Sou contratado(a) / prestador(a)",
  "Sou locatário(a) / inquilino(a)", "Sou locador(a) / proprietário(a)", "Sou comprador(a)",
  "Sou vendedor(a)", "Sou empregado(a)", "Sou empregador(a)", "Sou aluno(a)",
  "Sou responsável", "Sou fiador(a)", "Outro",
];

const SITUACOES_CASO: { id: TipoCaso; icon: string; titulo: string; desc: string }[] = [
  { id: "voo_atrasado",         icon: "⏱️", titulo: "Meu voo atrasou",                           desc: "Fiquei esperando no aeroporto e não fui assistido como deveria" },
  { id: "voo_cancelado",        icon: "✈️", titulo: "Meu voo foi cancelado",                     desc: "A companhia cancelou o voo sem oferecer solução adequada" },
  { id: "bagagem",              icon: "🧳", titulo: "Minha bagagem foi perdida ou danificada",   desc: "Mala extraviada, violada ou com itens danificados" },
  { id: "produto_defeito",      icon: "📦", titulo: "Comprei algo com defeito",                  desc: "A loja ou fabricante se recusa a trocar, consertar ou devolver" },
  { id: "cobranca_indevida",    icon: "💳", titulo: "Cobrança indevida ou Serasa",               desc: "Cobraram algo que não devo ou colocaram meu nome no SPC/Serasa" },
  { id: "servico_nao_entregue", icon: "🔧", titulo: "Paguei por um serviço que não foi entregue", desc: "Empresa não entregou o serviço contratado e não quer devolver" },
];

// Resposta imediata — aparece assim que o tipo de caso é escolhido (grade ou
// atalho ?caso=), antes de pedir qualquer detalhe. Mesmo registro jurídico
// do restante do arquivo: a Clara aponta/orienta, nunca promete resultado.
const RESPOSTA_IMEDIATA: Record<TipoCaso, { titulo: string; pontos: string[]; fonte: string }> = {
  produto_defeito: {
    titulo: "Prazos do Código de Defesa do Consumidor",
    pontos: [
      "Você tem 30 dias (produtos não duráveis) ou 90 dias (duráveis) para reclamar do defeito, contados da entrega (ou de quando o defeito aparece, se for oculto).",
      "A partir da reclamação, a loja ou o fabricante têm até 30 dias para resolver o problema.",
      "Se não resolver nesse prazo, você pode escolher entre troca do produto, devolução do dinheiro ou abatimento no preço.",
    ],
    fonte: "CDC, art. 18 e 26.",
  },
  voo_atrasado: {
    titulo: "Seus direitos no atraso de voo",
    pontos: [
      "A companhia deve prestar assistência material: comunicação a partir de 1h de atraso, alimentação a partir de 2h e hospedagem/transporte a partir de 4h.",
      "Despesas extras comprovadas (hotel, transporte, refeição) costumam ser reembolsáveis.",
    ],
    fonte: "Resolução ANAC 400/2016.",
  },
  voo_cancelado: {
    titulo: "Seus direitos no cancelamento de voo",
    pontos: [
      "Você pode escolher entre reacomodação, reembolso integral ou viagem em data futura.",
      "A companhia também deve prestar assistência material completa até a solução.",
    ],
    fonte: "Resolução ANAC 400/2016, art. 21 e 25.",
  },
  bagagem: {
    titulo: "Seus direitos com bagagem extraviada ou danificada",
    pontos: [
      "A companhia tem até 7 dias (voo doméstico) ou 21 dias (internacional) para localizar bagagem extraviada.",
      "Itens danificados, furtados ou faltantes costumam dar direito a indenização pelo valor comprovado.",
    ],
    fonte: "Resolução ANAC 400/2016; Convenção de Montreal.",
  },
  cobranca_indevida: {
    titulo: "Seus direitos na cobrança indevida",
    pontos: [
      "Cobrança de algo que você não deve costuma dar direito à devolução em dobro do valor cobrado.",
      "Negativação no Serasa/SPC sem motivo costuma gerar direito a indenização por dano moral.",
    ],
    fonte: "CDC, art. 42; Súmula 385 do STJ.",
  },
  servico_nao_entregue: {
    titulo: "Seus direitos no serviço não entregue",
    pontos: [
      "Você pode exigir o cumprimento do serviço contratado, aceitar um serviço equivalente, ou cancelar com devolução integral do valor pago.",
      "Se já tentou resolver direto com a empresa sem sucesso, uma notificação formal costuma ser o próximo passo.",
    ],
    fonte: "CDC, art. 35.",
  },
  outro: {
    titulo: "Seus direitos como consumidor",
    pontos: [
      "O Código de Defesa do Consumidor protege você em diversas situações — a Clara te ajuda a identificar o caminho certo pro seu caso.",
    ],
    fonte: "CDC.",
  },
};

const CIAS_AEREAS = [
  {
    id: "latam", nome: "LATAM Airlines",
    canal: "Formulário online na Central de Ajuda",
    link: "https://www.latamairlines.com/br/pt/central-ajuda",
    email: "atendimento@latam.com",
    sac: "0800 0123 200",
  },
  {
    id: "gol", nome: "GOL Linhas Aéreas",
    canal: "Formulário online em Fale com a GOL",
    link: "https://www.voegol.com.br/atendimento",
    email: "sac@voegol.com.br",
    sac: "0800 704 0465",
  },
  {
    id: "azul", nome: "Azul Linhas Aéreas",
    canal: "WhatsApp e formulário online",
    link: "https://www.voeazul.com.br/atendimento",
    email: "atendimento@voeazul.com.br",
    sac: "0800 884 4040",
  },
  {
    id: "outra", nome: "Outra companhia",
    canal: "A Clara vai te ajudar a encontrar o canal certo",
    link: "", email: "", sac: "",
  },
];

// ─── COMPONENTE PRINCIPAL ─────────────────────────────────────────────────────

export default function Page() {

  const [modo, setModo] = useState<Modo>(null);
  const [step, setStep] = useState(0);

  const [contractType, setContractType] = useState("União estável / família");
  const [inputMethod, setInputMethod] = useState<"upload" | "paste">("upload");
  const [fileName, setFileName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [papelNoContrato, setPapelNoContrato] = useState("");
  const contractTextRef = useRef<HTMLTextAreaElement | null>(null);
  // Ref no container do ResultadoContrato pra rolar automaticamente até o card
  // quando a análise for desbloqueada (?unlocked=true ou reanaliseDe).
  const resultadoContainerRef = useRef<HTMLDivElement | null>(null);

  const [tipoCaso, setTipoCaso] = useState<TipoCaso | null>(null);
  // Sub-tela dentro do Step 2 (enviar-v2: telas curtas de 2-3 campos em vez de
  // um formulário único por tipo). Reseta pra 1 sempre que um tipo novo é
  // escolhido (grade ou atalho de URL) — ver escolherTipoCaso().
  const [casoSubStep, setCasoSubStep] = useState(1);
  const descricaoCasoRef = useRef<HTMLTextAreaElement | null>(null);
  const [ciaAerea, setCiaAerea] = useState("");

  // Dados pessoais para casos de voo
  const [nomeCompleto, setNomeCompleto] = useState("");
  const [cpf, setCpf] = useState("");
  const [numVoo, setNumVoo] = useState("");
  const [dataVoo, setDataVoo] = useState("");

  // Campos estruturados pro e-mail de notificação e registro do caso
  const [tempoAtraso, setTempoAtraso] = useState("");
  const [assistenciaComida, setAssistenciaComida] = useState("");
  const [assistenciaHotel, setAssistenciaHotel] = useState("");
  const [prejuizoExtra, setPrejuizoExtra] = useState("");
  const [tipoBagagem, setTipoBagagem] = useState("");
  // Bagagem — extras
  const [bagPir, setBagPir] = useState("");
  const [bagValor, setBagValor] = useState("");
  const avisoBagValor = avaliarValorCausa(parseBRL(bagValor));

  // Voo cancelado — campos específicos (reusa nomeCompleto, cpf, numVoo, dataVoo, ciaAerea)
  const [voocanOferecido, setVoocanOferecido] = useState("");
  const [voocanAviso, setVoocanAviso] = useState("");
  const [voocanPrejuizos, setVoocanPrejuizos] = useState<string[]>([]);

  // Cobrança indevida / Serasa
  const [cobrancaTipo, setCobrancaTipo] = useState("");
  const [cobrancaEmpresa, setCobrancaEmpresa] = useState("");
  const [cobrancaValor, setCobrancaValor] = useState("");
  const avisoCobrancaValor = avaliarValorCausa(parseBRL(cobrancaValor));
  const [cobrancaSerasa, setCobrancaSerasa] = useState("");
  const [cobrancaComprovante, setCobrancaComprovante] = useState("");

  // Produto com defeito
  const [prodNome, setProdNome] = useState("");
  const [prodProblema, setProdProblema] = useState("");
  const [prodPrazo, setProdPrazo] = useState("");
  const [prodOnde, setProdOnde] = useState("");
  const [prodEmpresa, setProdEmpresa] = useState("");
  const [prodValor, setProdValor] = useState("");
  const avisoProdValor = avaliarValorCausa(parseBRL(prodValor));

  // Serviço não entregue
  const [servNome, setServNome] = useState("");
  const [servEmpresa, setServEmpresa] = useState("");
  const [servValor, setServValor] = useState("");
  const avisoServValor = avaliarValorCausa(parseBRL(servValor));

  // Aviso do valor relevante pro tipo de caso ativo — usado pra ajustar o
  // texto "Sem advogado" do card do Kit Juizado (Passo 3) quando o valor
  // já digitado passar de 20 salários mínimos.
  const avisoValorAtivo =
    tipoCaso === "bagagem" ? avisoBagValor :
    tipoCaso === "cobranca_indevida" ? avisoCobrancaValor :
    tipoCaso === "produto_defeito" ? avisoProdValor :
    tipoCaso === "servico_nao_entregue" ? avisoServValor :
    null;
  // "produto_defeito" cobre dois regimes jurídicos distintos (ver
  // lib/gerar-email-empresa.ts): vício de qualidade (art. 18, com prazo de
  // reparo de 30 dias antes de troca/devolução/abatimento) vs.
  // descumprimento de oferta (arts. 30/35, sem o prazo de reparo). Os cards
  // do Kit Juizado abaixo citam "prazo de 10 dias pra responder" como gatilho
  // pro JEC — só é verdade pro regime de oferta; no vício, o JEC só cabe
  // depois do prazo de reparo de 30 dias.
  const prodEhVicio = tipoCaso === "produto_defeito" && prodProblema !== "nao_entregue" && prodProblema !== "diferente_anunciado";
  const [servPrazo, setServPrazo] = useState("");
  const [servComprovante, setServComprovante] = useState("");
  const [servResposta, setServResposta] = useState("");

  // Método de pagamento nos cards de checkout (pacote e análise).
  // "cartao" mantém o fluxo Stripe atual; "pix" abre modal com QR AbacatePay.
  const [metodoPagamento, setMetodoPagamento] = useState<"cartao" | "pix">("cartao");
  const [pixData, setPixData] = useState<{ id: string; brCode: string; brCodeBase64: string; expiresAt: string; amount: number } | null>(null);
  const [pixStatus, setPixStatus] = useState<"loading" | "aguardando" | "pago" | "expirado" | "erro">("loading");
  const [pixCopiado, setPixCopiado] = useState(false);
  // Controle explícito de abertura do modal — evita que "loading" inicial
  // apareça na tela e que o estado "erro" feche o modal silenciosamente.
  const [pixModalAberto, setPixModalAberto] = useState(false);
  // Metadata do Pix ativo — usada pelo polling pra passar email/produto/etc
  // pra o /api/pix/status/[id] executar fulfill server-side (workaround do
  // webhook AbacatePay que hoje não dispara).
  const [pixMetadata, setPixMetadata] = useState<Record<string, string>>({});
  // Guarda de qual produto disparou o Pix — usado pelo polling pra decidir
  // pra onde redirecionar após PAID (/sucesso pra pacote, /enviar?unlocked pra análise).
  const [pixProduto, setPixProduto] = useState<"pacote" | "analise" | null>(null);

  // Novos estados
  const [telefone, setTelefone] = useState("");
  // Gate do Kit Juizado — CPF/telefone/documentos/Termos só são pedidos aqui,
  // no momento da compra, nunca antes do plano de ação e do e-mail grátis.
  const [mostrarContrato, setMostrarContrato] = useState(false);
  const [casoId, setCasoId] = useState<string | null>(null);
  // Token assinado pelo servidor (/api/caso/preparar-email) que comprova que
  // o e-mail de notificação exibido veio de lá — usado só pra saber se o
  // aviso "te mandamos uma cópia" é verdade (a cópia em si já foi disparada
  // em analisarCaso() assim que o token chegou).
  const [emailCopiaToken, setEmailCopiaToken] = useState<string | null>(null);
  const [docBilhete, setDocBilhete] = useState<File | null>(null);
  const [docAtraso, setDocAtraso] = useState<File | null>(null);
  const [docDespesas, setDocDespesas] = useState<File | null>(null);

  const [emailUsuario, setEmailUsuario] = useState("");
  const [querLembrete, setQuerLembrete] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [resultado, setResultado] = useState<ResultData | null>(null);
  const [descricaoCasoFinal, setDescricaoCasoFinal] = useState("");
  const [unlockedAnalysis, setUnlockedAnalysis] = useState(false);
  // Reanálise grátis: quando /enviar recebe ?reanalise=<caso_id> e o user
  // autenticado é dono do caso original de análise, `reanaliseDe` guarda o id
  // e pula o paywall. Verificação de ownership feita via Supabase RLS.
  const [reanaliseDe, setReanaliseDe] = useState<string | null>(null);
  const [checkoutLoading, setCheckoutLoading] = useState(false);

  const isVoo = tipoCaso === "voo_atrasado" || tipoCaso === "voo_cancelado" || tipoCaso === "bagagem";
  const isCasoAtivo = tipoCaso === "voo_atrasado" || tipoCaso === "voo_cancelado" || tipoCaso === "bagagem" || tipoCaso === "cobranca_indevida" || tipoCaso === "produto_defeito" || tipoCaso === "servico_nao_entregue";
  const totalStepsContrato = 5;
  const totalStepsCaso = 3;
  const totalSteps = modo === "contrato" ? totalStepsContrato : totalStepsCaso;

  // Progresso fino do fluxo "caso" — substitui a barra macro de "Etapa X/3"
  // (que não refletia as sub-telas do Step 2). Conta as telas reais: resposta
  // imediata (1) + sub-telas de detalhe do tipo escolhido + e-mail (1).
  const casoTelasTotal = tipoCaso ? maxSubStepsPorTipo(tipoCaso) + 2 : 0;
  const casoTelaIndex =
    !tipoCaso ? 0 :
    step === 1 ? 1 :
    step === 2 ? 1 + casoSubStep :
    step === 3 ? casoTelasTotal :
    step === 99 ? casoTelasTotal :
    0;

  // Atalho de anúncio: /enviar?caso=produto_defeito (etc.) pula Step 0 e a
  // grade do Step 1, caindo direto na resposta imediata do tipo já escolhido.
  // UTM é capturado antes disso, no module-load de lib/analytics/init.ts —
  // não precisa de tratamento aqui. enviar_view é disparado sempre (venha ou
  // não pelo atalho), uma vez por carregamento da página.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const casoParam = params.get("caso");
    const tiposValidos = SITUACOES_CASO.map((s) => s.id) as string[];
    const casoValido = casoParam && tiposValidos.includes(casoParam) ? (casoParam as TipoCaso) : null;
    if (casoValido) {
      setModo("caso");
      setStep(1);
      setTipoCaso(casoValido);
      setCasoSubStep(1);
      trackEvent("enviar_tipo_caso", { tipo: casoValido, caso: casoValido, origem: "link" });
      trackEvent("enviar_etapa_vista", { etapa: "resposta_imediata", caso: casoValido });
      window.history.replaceState({}, "", "/enviar");
    }
    trackEvent("enviar_view", { caso: casoValido ?? undefined });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("unlocked") === "true") {
      const saved = localStorage.getItem("clara_resultado");
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (parsed.resultado) {
            setResultado(parsed.resultado);
            if (parsed.contractType) setContractType(parsed.contractType);
            setUnlockedAnalysis(true);
            setModo(parsed.modo || "contrato");
            setStep(99);
            window.history.replaceState({}, "", "/enviar");

            // Persiste o resultado da primeira análise paga no user_casos
            // criado pelo webhook. Rota busca o caso mais recente do user
            // que ainda não tem resultado — idempotente. Falha silenciosa
            // não bloqueia a UX (unlock já rolou no client).
            fetch("/api/analise/salvar-resultado", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contractType: parsed.contractType || "",
                resultado: parsed.resultado,
              }),
            }).catch((err) => console.warn("salvar_resultado_primeira_fail", err));
          }
        } catch { /* ignora */ }
      }
    }
  }, []);

  // Reanálise grátis via /enviar?reanalise=<caso_id>
  // Valida via Supabase (RLS): só entra em modo reanálise se user autenticado
  // for dono do caso E o caso for tipo "analise_contrato". Falha silenciosa
  // (segue fluxo normal, cobra) se qualquer verificação falhar.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("reanalise");
    if (!id) return;
    let cancelado = false;
    (async () => {
      try {
        const supabase = createBrowserSupabase();
        const { data: { user } } = await supabase.auth.getUser();
        if (cancelado || !user) return;
        const { data: caso } = await supabase
          .from("user_casos")
          .select("id, tipo_caso, dados_json")
          .eq("id", id)
          .eq("tipo_caso", "analise_contrato")
          .maybeSingle();
        if (cancelado || !caso) return;
        setModo("contrato");
        setReanaliseDe(id);
        const ct = (caso.dados_json as Record<string, unknown> | null)?.contractType;
        if (typeof ct === "string" && ct) setContractType(ct);
        // Limpa a URL — evita revisitas re-triggerarem o modo reanálise
        window.history.replaceState({}, "", "/enviar");
      } catch { /* ignora — fluxo normal segue */ }
    })();
    return () => { cancelado = true; };
  }, []);

  // Scroll até o card verde de confirmação quando a análise for desbloqueada.
  // Cobre os dois caminhos: (a) volta do pagamento (?unlocked=true), (b) reanálise
  // grátis (?reanalise=<id> após analisar()). Prioriza o âncora do card verde
  // ("análise desbloqueada" ou "reanálise grátis") pra o usuário ver imediatamente
  // o feedback do sucesso; fallback pro topo do wrapper se por algum motivo o
  // âncora ainda não renderizou.
  useEffect(() => {
    if (!unlockedAnalysis || !resultado || modo !== "contrato") return;
    // Espera 2 frames: um pra React montar o DOM novo, outro pro browser calcular layout
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const anchor = document.getElementById("analise-unlocked-anchor");
        if (anchor) {
          anchor.scrollIntoView({ behavior: "smooth", block: "center" });
        } else {
          resultadoContainerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });
  }, [unlockedAnalysis, resultado, modo]);

  // Telemetria de etapa — só pro fluxo "caso" (o que o teste de anúncio usa).
  // Disparo IMPERATIVO (direto no ponto da transição), não reativo a partir
  // de um id derivado do estado: a versão anterior comparava um id ("tipo",
  // "resposta_imediata", "detalhes_N", "email") contra o valor do render
  // anterior numa dependência de useEffect — se duas atualizações de estado
  // (ex.: casoSubStep e step mudando juntos, ou dois cliques rápidos antes do
  // React re-renderizar) ficassem batched num único commit, o valor
  // intermediário nunca era renderizado e o efeito nunca via aquele id, então
  // a tela correspondente nunca era contada. Disparando direto em next()/
  // back()/escolherTipoCaso(), cada transição tentada conta exatamente uma
  // vez, não importa como o React agrupa os renders.
  function trackEtapaVista(etapa: string, casoOverride?: TipoCaso | null) {
    trackEvent("enviar_etapa_vista", { etapa, caso: (casoOverride ?? tipoCaso) ?? undefined });
  }

  // Escolha do tipo de caso na grade — reseta a sub-tela do Step 2 (um tipo
  // novo começa do zero, mesmo se outro tipo já tinha avançado sub-telas).
  function escolherTipoCaso(tipo: TipoCaso) {
    setTipoCaso(tipo);
    setCasoSubStep(1);
    trackEvent("enviar_tipo_caso", { tipo, caso: tipo, origem: "click" });
    trackEtapaVista("resposta_imediata", tipo);
  }

  async function registrarLead(payload: any) {
    try {
      await fetch("/api/lead", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (err) { console.error("Lead error:", err); }
  }

  function escolherModo(m: Modo) {
    setModo(m);
    setStep(1);
    setError("");
    if (m === "caso") {
      trackEvent("enviar_inicio");
      trackEvent("enviar_etapa_vista", { etapa: "tipo" });
    } else if (m === "contrato") trackEvent("analise_contrato_inicio");
  }

  function next() {
    setError("");
    if (modo === "contrato") {
      if (step === 1 && !contractType) { setError("Escolha o tipo de contrato."); return; }
      if (step === 2) {
        if (inputMethod === "upload" && !file) { setError("Envie um arquivo para continuar."); return; }
        const pasted = contractTextRef.current?.value || "";
        if (inputMethod === "paste" && pasted.trim().length < 50) { setError("Cole pelo menos um trecho do contrato."); return; }
      }
      if (step === 3 && !papelNoContrato) { setError("Escolha seu papel no contrato."); return; }
      if (step === 4 && !emailValido(emailUsuario)) { setError("Informe seu e-mail para receber os documentos"); return; }
    }
    if (modo === "caso") {
      if (step === 1 && !tipoCaso) { setError("Escolha o que aconteceu com você."); return; }
      if (step === 1 && tipoCaso) {
        trackEtapaVista("detalhes_1");
        setStep((s) => s + 1);
        return;
      }
      if (step === 2) {
        const erro = validarSubStepCaso();
        if (erro) { setError(erro); return; }
        const maxima = maxSubStepsPorTipo(tipoCaso);
        if (casoSubStep < maxima) {
          const proximo = casoSubStep + 1;
          setCasoSubStep(proximo);
          trackEtapaVista(`detalhes_${proximo}`);
          return;
        }
        setCasoSubStep(1);
        trackEtapaVista("email");
        setStep((s) => s + 1);
        return;
      }
    }
    setStep((s) => s + 1);
  }

  // Valida só os campos da sub-tela atual do Step 2 (telas curtas de 2-3
  // campos) — o valor da causa (bagValor/cobrancaValor/servValor/prodValor)
  // deixou de ser obrigatório em todos os tipos: pode ficar em branco e ser
  // preenchido depois, na página do caso.
  function validarSubStepCaso(): string | null {
    if (tipoCaso === "voo_atrasado") {
      if (casoSubStep === 1) {
        if (!nomeCompleto.trim()) return "Informe seu nome completo.";
        if (!numVoo.trim()) return "Informe o número do voo.";
      } else if (casoSubStep === 2) {
        if (!dataVoo) return "Informe a data do voo.";
        if (!ciaAerea) return "Selecione a companhia aérea.";
      }
      return null; // substeps 3 e 4 (assistências) são opcionais
    }
    if (tipoCaso === "voo_cancelado") {
      if (casoSubStep === 1) {
        if (!nomeCompleto.trim()) return "Informe seu nome completo.";
        if (!numVoo.trim()) return "Informe o número do voo.";
      } else if (casoSubStep === 2) {
        if (!dataVoo) return "Informe a data do voo.";
        if (!ciaAerea) return "Selecione a companhia aérea.";
      } else if (casoSubStep === 3) {
        if (!voocanOferecido) return "Selecione o que a companhia ofereceu.";
        if (!voocanAviso) return "Selecione quando você soube do cancelamento.";
      }
      return null; // substep 4 (prejuízos) é opcional
    }
    if (tipoCaso === "bagagem") {
      if (casoSubStep === 1) {
        if (!nomeCompleto.trim()) return "Informe seu nome completo.";
        if (!numVoo.trim()) return "Informe o número do voo.";
      } else if (casoSubStep === 2) {
        if (!dataVoo) return "Informe a data do voo.";
        if (!ciaAerea) return "Selecione a companhia aérea.";
      } else if (casoSubStep === 3) {
        if (!tipoBagagem) return "Selecione o que aconteceu com sua bagagem.";
        if (!bagPir) return "Informe se você fez o PIR na companhia.";
      }
      return null; // substep 4 (valor) é opcional
    }
    if (tipoCaso === "cobranca_indevida") {
      if (casoSubStep === 1) {
        if (!cobrancaTipo) return "Selecione o que a empresa fez.";
        if (!cobrancaEmpresa.trim()) return "Informe o nome da empresa.";
      } else if (casoSubStep === 2) {
        if (!cobrancaSerasa) return "Informe se seu nome foi ao Serasa/SPC.";
      } else if (casoSubStep === 3) {
        if (!cobrancaComprovante) return "Informe se você tem comprovante.";
      }
      return null; // valor (na tela 2) é opcional
    }
    if (tipoCaso === "produto_defeito") {
      if (casoSubStep === 1) {
        if (!prodNome.trim()) return "Informe o que você comprou.";
        if (!prodProblema) return "Selecione qual o problema.";
      } else if (casoSubStep === 2) {
        if (!prodPrazo) return "Informe quando você comprou.";
        if (!prodOnde) return "Informe onde você comprou.";
      } else if (casoSubStep === 3) {
        if (!prodEmpresa.trim()) return "Informe o nome da empresa.";
      }
      return null; // valor (na tela 3) é opcional
    }
    if (tipoCaso === "servico_nao_entregue") {
      if (casoSubStep === 1) {
        if (!servNome.trim()) return "Informe qual serviço foi contratado.";
        if (!servEmpresa.trim()) return "Informe o nome da empresa.";
      } else if (casoSubStep === 2) {
        if (!servPrazo) return "Informe quando foi contratado.";
      } else if (casoSubStep === 3) {
        if (!servComprovante) return "Informe se tem comprovante de pagamento.";
        if (!servResposta) return "Informe se a empresa respondeu alguma vez.";
      }
      return null; // valor (na tela 2) é opcional
    }
    // Fallback (!isCasoAtivo) — textarea único, sem sub-telas.
    if ((descricaoCasoRef.current?.value || "").trim().length < 30) return "Conta um pouco mais sobre o que aconteceu.";
    return null;
  }

  function maxSubStepsPorTipo(tipo: TipoCaso | null): number {
    switch (tipo) {
      case "voo_atrasado": return 4;
      case "voo_cancelado": return 4;
      case "bagagem": return 4;
      case "cobranca_indevida": return 3;
      case "produto_defeito": return 3;
      case "servico_nao_entregue": return 3;
      default: return 1;
    }
  }

  function back() {
    setError("");
    if (modo === "caso" && step === 2 && casoSubStep > 1) {
      const anterior = casoSubStep - 1;
      setCasoSubStep(anterior);
      trackEtapaVista(`detalhes_${anterior}`);
      return;
    }
    if (modo === "caso" && step === 2 && casoSubStep === 1) {
      trackEtapaVista("resposta_imediata");
      setStep((s) => Math.max(1, s - 1));
      return;
    }
    if (modo === "caso" && step === 1 && tipoCaso) {
      setTipoCaso(null);
      // Não usa trackEtapaVista aqui: "?? tipoCaso" trataria null como
      // "nenhum override" e cairia de volta pro tipo antigo (ainda não
      // limpo nesse fechamento, por conta do setTipoCaso ser assíncrono).
      trackEvent("enviar_etapa_vista", { etapa: "tipo" });
      return;
    }
    if (step === 1) { setModo(null); setStep(0); return; }
    if (modo === "caso" && step === 3) {
      const ultima = maxSubStepsPorTipo(tipoCaso);
      setCasoSubStep(ultima);
      trackEtapaVista(`detalhes_${ultima}`);
      setStep((s) => Math.max(1, s - 1));
      return;
    }
    setStep((s) => Math.max(1, s - 1));
  }


  async function analisar() {
    if (!emailValido(emailUsuario)) { setError("Informe seu e-mail para receber os documentos"); return; }
    salvarLead({ email: emailUsuario, origem: "contrato" });
    try {
      setLoading(true); setError(""); setResultado(null);
      const formData = new FormData();
      if (file) formData.append("file", file);
      formData.append("contractText", contractTextRef.current?.value || "");
      formData.append("contractType", contractType);
      formData.append("papelNoContrato", papelNoContrato);
      formData.append("contextoExtra", `E-mail: ${emailUsuario}.`);
      const res = await fetch("/api/analyze-pdf", { method: "POST", body: formData });
      const raw = await res.text();
      let data: any;
      try { data = JSON.parse(raw); } catch { throw new Error("Resposta inválida da análise."); }
      if (!res.ok) throw new Error(data?.error || "Não foi possível analisar.");
      // Reanálise vinculada a caso pago pula o paywall automaticamente.
      const jaDesbloqueado = !!reanaliseDe;
      setUnlockedAnalysis(jaDesbloqueado);
      setResultado(data);
      trackEvent("analise_contrato_plano_gerado");
      registrarLead({
        email: emailUsuario, modo: "contrato",
        tipoContrato: contractType, papel: papelNoContrato,
        arquivo: inputMethod === "upload" ? (fileName || "upload") : "texto_colado",
        nota: data?.nota_geral || "", evento: "analise_gerada",
      });
      setStep(99);

      // Persiste o resultado no banco em 2 cenários:
      //  - Reanálise (jaDesbloqueado=true, reanaliseDe presente) → cria user_casos filho
      //  - Primeira análise paga: será chamado no useEffect de ?unlocked=true abaixo
      // Aqui só disparamos o path da reanálise; primeira paga tem hook próprio.
      if (jaDesbloqueado && reanaliseDe) {
        fetch("/api/analise/salvar-resultado", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            parent_caso_id: reanaliseDe,
            contractType,
            resultado: data,
          }),
        }).catch((err) => console.warn("salvar_resultado_reanalise_fail", err));
      }
    } catch (err: any) {
      setError(err?.message || "Erro ao analisar.");
    } finally { setLoading(false); }
  }

  async function analisarCaso() {
    if (!emailValido(emailUsuario)) { setError("Informe seu e-mail para receber os documentos"); return; }
    try {
      setLoading(true); setError(""); setResultado(null);
      let descricaoCaso = descricaoCasoRef.current?.value || "";
      const cia = CIAS_AEREAS.find((c) => c.id === ciaAerea);
      // Pra voo, o nome da empresa vem do catálogo (cia). Pros outros tipos,
      // vem do campo "Qual empresa?" que o usuário já preencheu — sem isso,
      // o cabeçalho do e-mail ficava com o placeholder "[NOME DA EMPRESA...]".
      const nomeEmpresaInformada =
        tipoCaso === "produto_defeito" ? prodEmpresa :
        tipoCaso === "servico_nao_entregue" ? servEmpresa :
        tipoCaso === "cobranca_indevida" ? cobrancaEmpresa :
        undefined;
      const ciaParaEmail: { nome?: string; email?: string } | undefined =
        cia ?? (nomeEmpresaInformada ? { nome: nomeEmpresaInformada } : undefined);
      if (isVoo) {
        const tipoLabel: Record<string,string> = { "voo_atrasado": "atraso do voo", "voo_cancelado": "cancelamento do voo", "bagagem": "problema com bagagem" };
        const dataFormatada = dataVoo ? new Date(dataVoo + "T12:00:00").toLocaleDateString("pt-BR") : "data não informada";
        descricaoCaso = `Passageiro ${nomeCompleto}${cpf ? `, CPF ${cpf}` : ""}. Voo ${numVoo} em ${dataFormatada} pela ${cia?.nome || "companhia aérea"}. Problema: ${tipoLabel[tipoCaso!] || tipoCaso}.`;
        if (tipoCaso === "voo_cancelado") {
          const ofLabel: Record<string,string> = {
            nada: "nada foi oferecido",
            reacomodacao_ruim: "reacomodação em voo muito posterior (+4h)",
            reembolso_atrasado: "reembolso demorou ou não foi recebido",
            vale_viagem: "ofereceram apenas vale-viagem",
          };
          const avLabel: Record<string,string> = {
            sem_aviso: "sem aviso prévio (soube no aeroporto)",
            menos_24h: "com menos de 72h de antecedência",
            mais_72h: "com mais de 72h de antecedência",
          };
          const prejLabel: Record<string,string> = {
            hotel: "hotel perdido",
            reuniao: "reunião/evento perdido",
            outros_gastos: "outros gastos comprovados",
            nenhum: "sem prejuízos adicionais",
          };
          const prejTxt = voocanPrejuizos.length > 0 ? voocanPrejuizos.map((v) => prejLabel[v] || v).join(", ") : "não informado";
          descricaoCaso += ` Oferta da companhia: ${ofLabel[voocanOferecido] || voocanOferecido}. Aviso: ${avLabel[voocanAviso] || voocanAviso}. Prejuízos: ${prejTxt}.`;
        } else if (tipoCaso === "bagagem") {
          const bagLabel: Record<string,string> = {
            extraviada: "mala extraviada (não chegou)",
            danificada: "mala danificada",
            itens_furtados: "itens furtados da mala",
            atrasou_muito: "mala atrasou muito",
          };
          const pirLabel: Record<string,string> = {
            sim: "sim, tem PIR",
            nao: "não fez PIR",
            tentei_nao_consegui: "tentou mas não conseguiu registrar PIR",
          };
          const bagValorTxt = bagValor.trim() ? ` Valor estimado do prejuízo: R$ ${bagValor}.` : "";
          descricaoCaso += ` Ocorrência: ${bagLabel[tipoBagagem] || tipoBagagem}. PIR: ${pirLabel[bagPir] || bagPir}.${bagValorTxt}`;
        }
      } else if (tipoCaso === "servico_nao_entregue") {
        const prazoLabel: Record<string,string> = {
          menos_7d: "menos de 7 dias",
          "7_30d": "entre 7 e 30 dias",
          "30_90d": "entre 30 e 90 dias",
          mais_90d: "mais de 90 dias",
        };
        const compLabel: Record<string,string> = { sim: "sim", nao: "não" };
        const respLabel: Record<string,string> = {
          nunca: "nunca respondeu",
          prometeu_nao_entregou: "prometeu entregar mas não entregou",
          prometeu_nao_devolveu: "disse que ia devolver mas não devolveu",
        };
        const servValorTxt = servValor.trim() ? ` Valor pago: R$ ${servValor}.` : "";
        descricaoCaso =
          `Serviço contratado: ${servNome}. Empresa: ${servEmpresa}.${servValorTxt} ` +
          `Contratado há: ${prazoLabel[servPrazo] || servPrazo}. Comprovante: ${compLabel[servComprovante] || servComprovante}. ` +
          `Retorno da empresa: ${respLabel[servResposta] || servResposta}.`;
      } else if (tipoCaso === "cobranca_indevida") {
        const tpLabel: Record<string,string> = {
          nao_devo: "cobrança de algo que o consumidor não deve",
          serasa_sem_motivo: "negativação no Serasa/SPC sem motivo",
          valor_errado: "cobrança de valor errado (maior que o combinado)",
          apos_cancel: "cobrança persistente após cancelamento",
        };
        const serasaLabel: Record<string,string> = { sim: "sim", nao: "não", nao_sei: "não sabe ainda" };
        const compLabel: Record<string,string> = { sim: "sim, tem comprovante", nao: "não tem comprovante" };
        const cobrancaValorTxt = cobrancaValor.trim() ? ` Valor cobrado: R$ ${cobrancaValor}.` : "";
        descricaoCaso =
          `Situação: ${tpLabel[cobrancaTipo] || cobrancaTipo}. Empresa: ${cobrancaEmpresa}.${cobrancaValorTxt} ` +
          `Negativação (Serasa/SPC): ${serasaLabel[cobrancaSerasa] || cobrancaSerasa}. ` +
          `Comprovante: ${compLabel[cobrancaComprovante] || cobrancaComprovante}.`;
      } else if (tipoCaso === "produto_defeito") {
        const probLabel: Record<string,string> = {
          defeito_entrega: "produto chegou com defeito",
          parou_pouco_tempo: "produto parou de funcionar em pouco tempo",
          diferente_anunciado: "produto diferente do que foi anunciado",
          nao_entregue: "produto não foi entregue",
        };
        const prazoLabel: Record<string,string> = {
          ate_30d: "menos de 30 dias",
          "30_90d": "entre 30 e 90 dias",
          "90d_6m": "entre 90 dias e 6 meses",
          mais_6m: "mais de 6 meses",
        };
        const ondeLabel: Record<string,string> = {
          loja_fisica: "loja física",
          site_app: "site/app (compra online)",
          marketplace: "marketplace (Mercado Livre, Shopee, etc)",
        };
        const prodValorTxt = prodValor.trim() ? ` Valor: R$ ${prodValor}.` : "";
        descricaoCaso =
          `Produto: ${prodNome}. Problema: ${probLabel[prodProblema] || prodProblema}. ` +
          `Comprado ${prazoLabel[prodPrazo] || prodPrazo} em ${ondeLabel[prodOnde] || prodOnde}. ` +
          `Empresa: ${prodEmpresa}.${prodValorTxt}`;
      }
      setDescricaoCasoFinal(descricaoCaso);
      salvarLead({ email: emailUsuario, origem: "caso", tipo_caso: tipoCaso ?? undefined, querLembrete, descricaoCaso, utm: lerUtm() });
      const situacao = SITUACOES_CASO.find((s) => s.id === tipoCaso);
      const res = await fetch("/api/analyze-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modo: "caso", tipoCaso, descricaoCaso,
          ciaAerea: cia?.nome || "", email: emailUsuario,
          contextoExtra: `Tipo: ${situacao?.titulo}. Cia: ${cia?.nome || "N/A"}. Descrição: ${descricaoCaso}`,
        }),
      });
      const raw = await res.text();
      let data: any;
      try { data = JSON.parse(raw); } catch { data = {}; }
      if (!data.plano_acao) data.plano_acao = {};
      data.plano_acao.resumo_direitos = data.plano_acao.resumo_direitos || gerarResumoDireitos(tipoCaso!, cia, prodProblema, prodOnde, prodPrazo);
      data.plano_acao.pedidos_cabiveis = data.plano_acao.pedidos_cabiveis || pedidosCabiveis(tipoCaso!, prodProblema);

      // O e-mail de notificação e o token pra mandar cópia são sempre gerados
      // no SERVIDOR (/api/caso/preparar-email) — nunca confiamos em
      // assunto/corpo computados aqui pra disparar e-mail de verdade depois.
      // Se essa chamada falhar, cai pro gerador local só pra exibição —
      // nesse caso não há token, então a cópia por e-mail não é enviada.
      let token: string | null = null;
      try {
        const prepRes = await fetch("/api/caso/preparar-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tipoCaso, descricao: descricaoCaso,
            ciaNome: ciaParaEmail?.nome, ciaEmail: ciaParaEmail?.email,
            email: emailUsuario,
            prodProblema: tipoCaso === "produto_defeito" ? prodProblema : undefined,
            prodOnde: tipoCaso === "produto_defeito" ? prodOnde : undefined,
            prodPrazo: tipoCaso === "produto_defeito" ? prodPrazo : undefined,
            servPrazo: tipoCaso === "servico_nao_entregue" ? servPrazo : undefined,
          }),
        });
        const prepData = await prepRes.json();
        if (prepRes.ok && prepData.assunto && prepData.corpo) {
          data.plano_acao.email_empresa = { assunto: prepData.assunto, corpo: prepData.corpo };
          token = prepData.token;
        }
      } catch { /* segue com o fallback abaixo */ }
      if (!data.plano_acao.email_empresa) {
        data.plano_acao.email_empresa = gerarEmailEmpresa(tipoCaso!, descricaoCaso, ciaParaEmail, prodProblema, prodOnde, prodPrazo, servPrazo);
      }

      setResultado(data);
      setEmailCopiaToken(token);
      trackEvent("plano_gerado", { caso: tipoCaso ?? undefined });
      registrarLead({ email: emailUsuario, modo: "caso", tipoCaso, ciaAerea, evento: "caso_gerado" });
      // Manda uma cópia do e-mail grátis pro próprio usuário — não bloqueia a
      // navegação se falhar. Só dispara quando temos o token assinado.
      if (token) {
        fetch("/api/enviar-copia-notificacao", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        }).catch(() => {});
      }
      trackEvent("enviar_resultado_visto", { caso: tipoCaso ?? undefined });
      setStep(99);
    } catch (err: any) {
      setError(err?.message || "Erro ao analisar o caso.");
    } finally { setLoading(false); }
  }

  async function handleCheckout() {
    if (!resultado) return;
    if (!emailValido(emailUsuario)) { setError("Informe seu e-mail para receber os documentos"); return; }
    setError("");
    setCheckoutLoading(true);
    localStorage.setItem("clara_resultado", JSON.stringify({ resultado, contractType, modo }));
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: emailUsuario,
          origin: window.location.origin,
          produto: "analise",
        }),
      });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
      else setError("Não foi possível iniciar o pagamento.");
    } catch { setError("Erro ao iniciar o pagamento."); }
    finally { setCheckoutLoading(false); }
  }

  const isResultado = step === 99;
  const progressStep = isResultado ? totalSteps : step;
  const showProgress = step > 0;

  // ─── Helpers de checkout (usados tanto pelo fluxo Cartão quanto Pix) ────
  // Gera o e-mail pra empresa, grava no localStorage e devolve a "descricaoCurta"
  // usada no metadata do provider de pagamento.
  function prepararCheckoutMetadata(): string {
    const cia = CIAS_AEREAS.find((c) => c.id === ciaAerea);
    const nomeEmpresaInformada =
      tipoCaso === "produto_defeito" ? prodEmpresa :
      tipoCaso === "servico_nao_entregue" ? servEmpresa :
      tipoCaso === "cobranca_indevida" ? cobrancaEmpresa :
      undefined;
    const ciaParaEmail: { nome?: string; email?: string } | undefined =
      cia ?? (nomeEmpresaInformada ? { nome: nomeEmpresaInformada } : undefined);
    const dataFmt = dataVoo ? new Date(dataVoo + "T12:00:00").toLocaleDateString("pt-BR") : "";
    let descricao = "";
    if (isVoo) {
      const tipoLabel: Record<string, string> = { voo_atrasado: "atraso do voo", voo_cancelado: "cancelamento do voo", bagagem: "problema com bagagem" };
      descricao = `Passageiro ${nomeCompleto}${cpf ? ", CPF " + cpf : ""}. Voo ${numVoo}${dataFmt ? " em " + dataFmt : ""}. ${SITUACOES_CASO.find((s) => s.id === tipoCaso)?.titulo || tipoLabel[tipoCaso!] || ""}.`;
    } else if (tipoCaso === "cobranca_indevida") {
      const valorTxt = cobrancaValor.trim() ? ` Valor cobrado: R$ ${cobrancaValor}.` : "";
      descricao = `Empresa: ${cobrancaEmpresa}.${valorTxt} Negativação (Serasa/SPC): ${cobrancaSerasa === "sim" ? "sim" : cobrancaSerasa === "nao" ? "não" : "não sabe ainda"}.`;
    } else if (tipoCaso === "produto_defeito") {
      const valorTxt = prodValor.trim() ? ` Valor: R$ ${prodValor}.` : "";
      descricao = `Produto: ${prodNome}. Empresa: ${prodEmpresa}.${valorTxt}`;
    } else if (tipoCaso === "servico_nao_entregue") {
      const valorTxt = servValor.trim() ? ` Valor pago: R$ ${servValor}.` : "";
      descricao = `Serviço: ${servNome}. Empresa: ${servEmpresa}.${valorTxt}`;
    }

    // Salva o e-mail gerado no localStorage pra /sucesso mostrar
    try {
      const emailGerado = gerarEmailEmpresa(tipoCaso!, descricao, ciaParaEmail, prodProblema, prodOnde, prodPrazo, servPrazo);
      const paraEmpresa =
        isVoo ? (cia && cia.id !== "outra" && cia.email ? cia.email : "consulte o site da companhia") :
        tipoCaso === "cobranca_indevida" ? "consulte o site da empresa (SAC)" :
        tipoCaso === "produto_defeito" ? "consulte o site da loja (SAC)" :
        tipoCaso === "servico_nao_entregue" ? "consulte o site da empresa (SAC)" :
        "consulte o site da empresa";
      localStorage.setItem("clara_email_gerado", JSON.stringify({
        assunto: emailGerado.assunto,
        corpo: emailGerado.corpo,
        para: paraEmpresa,
        geradoEm: new Date().toISOString(),
      }));
    } catch { /* segue mesmo se falhar */ }

    // Descrição curta pro webhook salvar em user_casos
    const situacaoTitulo = SITUACOES_CASO.find((s) => s.id === tipoCaso)?.titulo ?? tipoCaso ?? "";
    let descricaoCurta = situacaoTitulo;
    if (isVoo && nomeCompleto) {
      descricaoCurta = `${situacaoTitulo} — ${nomeCompleto}${numVoo ? ` · Voo ${numVoo}` : ""}`;
    } else if (tipoCaso === "cobranca_indevida" && cobrancaEmpresa) {
      descricaoCurta = `Cobrança indevida — ${cobrancaEmpresa}${cobrancaValor.trim() ? ` · R$ ${cobrancaValor}` : ""}`;
    } else if (tipoCaso === "produto_defeito" && prodNome) {
      descricaoCurta = `Produto defeituoso — ${prodNome}${prodEmpresa ? ` · ${prodEmpresa}` : ""}`;
    } else if (tipoCaso === "servico_nao_entregue" && servNome) {
      descricaoCurta = `Serviço não entregue — ${servNome}${servEmpresa ? ` · ${servEmpresa}` : ""}`;
    } else if (tipoCaso === "bagagem" && nomeCompleto) {
      descricaoCurta = `${situacaoTitulo} — ${nomeCompleto}${numVoo ? ` · Voo ${numVoo}` : ""}`;
    }
    return descricaoCurta;
  }

  async function iniciarCheckoutStripe() {
    if (!emailValido(emailUsuario)) { setError("Informe seu e-mail para receber os documentos"); return; }
    setError("");
    trackEvent("checkout_aberto", { produto: "pacote", metodo: "cartao" });
    const descricaoCurta = prepararCheckoutMetadata();
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: emailUsuario,
          origin: window.location.origin,
          produto: "pacote",
          metadata: { tipo_caso: tipoCaso ?? "", descricao: descricaoCurta },
        }),
      });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
      else setError("Não foi possível iniciar o pagamento. Tente novamente.");
    } catch {
      setError("Erro ao iniciar o pagamento. Tente novamente.");
    }
  }

  async function iniciarCheckoutPix() {
    if (!emailValido(emailUsuario)) { setError("Informe seu e-mail para receber os documentos"); return; }
    setError("");
    trackEvent("checkout_aberto", { produto: "pacote", metodo: "pix" });
    setPixModalAberto(true);
    setPixStatus("loading");
    setPixData(null);
    setPixProduto("pacote");
    const descricaoCurta = prepararCheckoutMetadata();
    // Guarda a metadata pra o polling passar pro /api/pix/status quando detectar PAID.
    setPixMetadata({
      email: emailUsuario,
      produto: "pacote",
      tipo_caso: tipoCaso ?? "",
      descricao: descricaoCurta,
    });
    try {
      const res = await fetch("/api/pix/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: emailUsuario,
          produto: "pacote",
          metadata: { tipo_caso: tipoCaso ?? "", descricao: descricaoCurta },
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.brCodeBase64) {
        setError("Não foi possível gerar o Pix agora. Tente Cartão de crédito ou tente de novo em instantes.");
        setPixStatus("erro");
        return;
      }
      setPixData({ id: data.id, brCode: data.brCode, brCodeBase64: data.brCodeBase64, expiresAt: data.expiresAt, amount: data.amount });
      setPixStatus("aguardando");
    } catch {
      setError("Erro ao gerar Pix. Tente Cartão de crédito ou tente de novo.");
      setPixStatus("erro");
    }
  }

  // ─── Handlers de checkout da Análise de Contrato ────────────────────────
  // Cartão e Pix usam a mesma infra dinâmica (/api/checkout e /api/pix/create),
  // que lê o preço de PRODUTOS.analise no backend — evita depender de um
  // Payment Link estático do Stripe com preço fixo (fonte do bug de preço errado).
  async function iniciarCheckoutAnaliseStripe() {
    if (!emailValido(emailUsuario)) { setError("Informe seu e-mail para receber os documentos"); return; }
    setError("");
    trackEvent("checkout_aberto", { produto: "analise", metodo: "cartao" });
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: emailUsuario,
          origin: window.location.origin,
          produto: "analise",
          metadata: { contractType: contractType || "" },
        }),
      });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
      else setError("Não foi possível iniciar o pagamento. Tente novamente.");
    } catch {
      setError("Erro ao iniciar o pagamento. Tente novamente.");
    }
  }

  async function iniciarCheckoutAnalisePix() {
    if (!emailValido(emailUsuario)) { setError("Informe seu e-mail para receber os documentos"); return; }
    setError("");
    trackEvent("checkout_aberto", { produto: "analise", metodo: "pix" });
    setPixModalAberto(true);
    setPixStatus("loading");
    setPixData(null);
    setPixProduto("analise");
    // Salva o resultado da análise no localStorage pra sobreviver ao redirect
    // pós-PAID (o Page usa isso pra restaurar o unlocked em /enviar?unlocked=true).
    try {
      localStorage.setItem("clara_resultado", JSON.stringify({ resultado, contractType, modo }));
    } catch { /* segue mesmo se falhar */ }
    // Guarda a metadata pra o polling passar pro /api/pix/status quando detectar PAID.
    setPixMetadata({
      email: emailUsuario,
      produto: "analise",
      contractType: contractType || "",
    });
    try {
      const res = await fetch("/api/pix/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: emailUsuario,
          produto: "analise",
          metadata: { contractType: contractType || "" },
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.brCodeBase64) {
        setError("Não foi possível gerar o Pix agora. Tente Cartão de crédito ou tente de novo em instantes.");
        setPixStatus("erro");
        return;
      }
      setPixData({ id: data.id, brCode: data.brCode, brCodeBase64: data.brCodeBase64, expiresAt: data.expiresAt, amount: data.amount });
      setPixStatus("aguardando");
    } catch {
      setError("Erro ao gerar Pix. Tente Cartão de crédito ou tente de novo.");
      setPixStatus("erro");
    }
  }

  // Polling do status do Pix a cada 4s, enquanto o modal está aberto e status = aguardando.
  useEffect(() => {
    if (!pixData || pixStatus !== "aguardando") return;
    let cancelado = false;
    const tick = async () => {
      try {
        // Passa metadata na URL — quando o backend detectar PAID, executa fulfillCheckout
        // server-side (workaround do webhook AbacatePay). Idempotente do lado do backend.
        const qs = new URLSearchParams(pixMetadata).toString();
        const url = `/api/pix/status/${encodeURIComponent(pixData.id)}${qs ? `?${qs}` : ""}`;
        const res = await fetch(url, { cache: "no-store" });
        const data = await res.json();
        if (cancelado) return;
        const status = String(data.status || "").toUpperCase();
        if (status === "PAID") {
          setPixStatus("pago");
          // Redirect varia por produto:
          //  - pacote: /sucesso (bloco email pronto + acompanhar caso)
          //  - análise: /enviar?unlocked=true (recupera resultado do localStorage e mostra unlocked)
          const target = pixProduto === "analise"
            ? "/enviar?unlocked=true"
            : "/sucesso?src=pix&id=" + encodeURIComponent(pixData.id);
          setTimeout(() => { window.location.href = target; }, 1500);
        } else if (status === "EXPIRED" || status === "CANCELLED" || status === "FAILED") {
          setPixStatus("expirado");
        }
      } catch { /* silencia falhas transientes */ }
    };
    const interval = setInterval(tick, 4000);
    tick();
    return () => { cancelado = true; clearInterval(interval); };
  }, [pixData, pixStatus, pixProduto, pixMetadata]);

  return (
    <main className="clara-mobile-fix min-h-screen bg-[#f6f8fc] px-4 py-8 md:px-6 md:py-10">
      <div className="mx-auto max-w-4xl">

        {/* Header */}
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p className="text-sm text-slate-600">
              {step === 0 ? "A Clara está aqui para te ajudar." : "Vamos por etapas."}
            </p>
            <h1 className="text-5xl font-black text-[#0e2b50]">
              {isResultado && modo === "caso" ? "Seu plano de ação"
                : isResultado ? "Resultado da análise"
                : modo === "caso" ? "Entenda e encaminhe seu caso"
                : modo === "contrato" ? "Entenda seu contrato"
                : "O que você precisa hoje?"}
            </h1>
          </div>
          <a href="/" className="rounded-full border border-slate-200 bg-white px-6 py-4 text-[15px] font-semibold text-[#0e2b50]">
            Voltar para a Home
          </a>
        </div>

        {/* Progresso — uma barra só. No fluxo "caso" com tipo já escolhido,
            conta as telas reais (resposta imediata + sub-telas + e-mail); na
            grade inicial (sem tipo) e no fluxo "contrato", usa a etapa macro. */}
        {modo === "caso" && tipoCaso ? (
          casoTelaIndex > 0 && (
            <div className="mb-6 rounded-[24px] border border-slate-200 bg-white p-5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-600">Passo</span>
                <span className="text-sm font-semibold text-[#2854ff]">{casoTelaIndex} de {casoTelasTotal}</span>
              </div>
              <div className="h-3 rounded-full bg-slate-100">
                <div className="h-3 rounded-full bg-[#2854ff] transition-all duration-500"
                  style={{ width: `${(casoTelaIndex / casoTelasTotal) * 100}%` }} />
              </div>
            </div>
          )
        ) : (
          showProgress && modo !== "caso" && (
            <div className="mb-6 rounded-[24px] border border-slate-200 bg-white p-5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-600">Etapa</span>
                <span className="text-sm font-semibold text-[#2854ff]">{Math.min(progressStep, totalSteps)}/{totalSteps}</span>
              </div>
              <div className="h-3 rounded-full bg-slate-100">
                <div className="h-3 rounded-full bg-[#2854ff] transition-all duration-500"
                  style={{ width: `${(Math.min(progressStep, totalSteps) / totalSteps) * 100}%` }} />
              </div>
            </div>
          )
        )}

        {error && (
          <div className="mb-6 rounded-[20px] border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700">{error}</div>
        )}

        {/* STEP 0: ESCOLHA DO MODO */}
        {step === 0 && (
          <div className="rounded-[24px] border border-slate-200 bg-white p-6 md:p-8">
            <p className="text-base text-slate-600 mb-6">Escolha o que se encaixa melhor na sua situação:</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

              <button type="button" onClick={() => escolherModo("contrato")}
                className="rounded-[20px] border-2 border-slate-200 bg-slate-50 p-6 text-left hover:border-[#0e2b50] hover:bg-white transition-all">
                <div className="text-4xl mb-4">📋</div>
                <h3 className="text-xl font-bold text-[#0e2b50] mb-2">Tenho um contrato para analisar</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Vou assinar algo e quero entender os riscos, ou já tenho um contrato com pontos de dúvida.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {["Locação", "Serviços", "Trabalho", "Financiamento"].map((t) => (
                    <span key={t} className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">{t}</span>
                  ))}
                </div>
              </button>

              <button type="button" onClick={() => escolherModo("caso")}
                className="rounded-[20px] border-2 border-slate-200 bg-slate-50 p-6 text-left hover:border-[#D4AF37] hover:bg-white transition-all">
                <div className="text-4xl mb-4">⚡</div>
                <h3 className="text-xl font-bold text-[#0e2b50] mb-2">Aconteceu algo e quero resolver</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Tive um problema com uma empresa e quero saber o que fazer — e-mail, reclamação, ou juizado.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {["Voo atrasado", "Produto com defeito", "Cobrança indevida", "Serviço não entregue"].map((t) => (
                    <span key={t} className="rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-700">{t}</span>
                  ))}
                </div>
                <div className="mt-3 rounded-[10px] bg-green-50 border border-green-100 px-3 py-2 text-xs text-green-700 font-medium">
                  💡 Muitos casos se resolvem por e-mail — sem ir ao fórum
                </div>
              </button>
            </div>
          </div>
        )}

        {/* CONTRATO step 1 */}
        {modo === "contrato" && step === 1 && (
          <Shell title="Que tipo de contrato você quer analisar?" subtitle="Escolha a categoria que mais se aproxima do seu caso.">
            <select value={contractType} onChange={(e) => setContractType(e.target.value)}
              className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-4 text-lg outline-none">
              {CONTRACT_TYPES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
            <Nav nextLabel="Continuar" onNext={next} onBack={back} />
          </Shell>
        )}

        {/* CONTRATO step 2 */}
        {modo === "contrato" && step === 2 && (
          <Shell title="Como você prefere enviar o contrato?" subtitle="Você pode anexar um arquivo ou colar o texto.">
            <div className="mb-4 flex gap-3">
              {(["upload", "paste"] as const).map((m) => (
                <button key={m} type="button" onClick={() => setInputMethod(m)}
                  className={`rounded-full px-4 py-2 text-sm font-semibold ${inputMethod === m ? "bg-[#0e2b50] text-white" : "border border-slate-200 bg-white text-slate-700"}`}>
                  {m === "upload" ? "Anexar arquivo" : "Colar texto"}
                </button>
              ))}
            </div>
            {inputMethod === "upload" ? (
              <div className="rounded-[18px] border border-dashed border-slate-300 bg-slate-50 p-5">
                <input type="file" accept=".pdf,.doc,.docx,.txt"
                  onChange={(e) => { const f = e.target.files?.[0] || null; setFile(f); setFileName(f?.name || ""); }}
                  className="block w-full rounded-[14px] border border-slate-300 bg-white px-4 py-3 text-base" />
                <p className="mt-3 text-sm text-slate-500">{fileName || "Nenhum arquivo selecionado ainda."}</p>
              </div>
            ) : (
              <textarea ref={contractTextRef} rows={12} placeholder="Cole aqui o texto do contrato..."
                className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-4 text-base outline-none" />
            )}
            <Nav onNext={next} onBack={back} />
          </Shell>
        )}

        {/* CONTRATO step 3 */}
        {modo === "contrato" && step === 3 && (
          <Shell title="Qual é o seu papel nesse contrato?" subtitle="Isso ajuda a Clara a interpretar os pontos com mais contexto.">
            <select value={papelNoContrato} onChange={(e) => setPapelNoContrato(e.target.value)}
              className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-4 text-lg outline-none">
              <option value="">Selecione</option>
              {ROLE_OPTIONS.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
            <Nav onNext={next} onBack={back} />
          </Shell>
        )}

        {/* CONTRATO step 4 */}
        {modo === "contrato" && step === 4 && (
          <Shell title="Qual é o seu e-mail?" subtitle="Você vai receber a análise e os documentos por aqui.">
            <input type="email" required value={emailUsuario} onChange={(e) => setEmailUsuario(e.target.value)}
              placeholder="voce@email.com"
              className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-4 text-lg outline-none" />
            {emailUsuario.trim().length > 0 && !emailValido(emailUsuario) ? (
              <p className="mt-1.5 text-xs font-semibold text-red-600">⚠ Esse e-mail não parece completo — confira se está certo.</p>
            ) : (
              <p className="mt-1.5 text-xs text-slate-500">Confira se está certo: é pra esse e-mail que vamos mandar sua análise.</p>
            )}
            <p className="mt-3 text-xs text-slate-400 leading-relaxed">
              Ao continuar, você concorda com o uso do seu e-mail conforme nossa{" "}
              <a href="/privacidade" target="_blank" rel="noopener noreferrer" className="underline text-slate-500 hover:text-slate-700">política de privacidade</a>.
            </p>
            <Nav nextLabel="Revisar e analisar" onNext={next} onBack={back} />
          </Shell>
        )}

        {/* CONTRATO step 5 */}
        {modo === "contrato" && step === 5 && (
          <Shell title="Tudo certo para analisar" subtitle="Veja se esse resumo representa bem o seu contexto.">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-[18px] border border-slate-200 bg-slate-50 p-4">
                <div className="text-sm text-slate-500">Tipo de contrato</div>
                <div className="mt-1 text-lg font-semibold text-[#123047]">{contractType}</div>
              </div>
              <div className="rounded-[18px] border border-slate-200 bg-slate-50 p-4">
                <div className="text-sm text-slate-500">Envio</div>
                <div className="mt-1 text-lg font-semibold text-[#123047]">
                  {inputMethod === "upload" ? (fileName || "Arquivo") : "Texto colado"}
                </div>
              </div>
              {papelNoContrato && (
                <div className="rounded-[18px] border border-slate-200 bg-slate-50 p-4">
                  <div className="text-sm text-slate-500">Seu papel</div>
                  <div className="mt-1 text-lg font-semibold text-[#123047]">{papelNoContrato}</div>
                </div>
              )}
            </div>
            <div className="mt-8 flex items-center justify-between mobile-action-row">
              <button type="button" onClick={back} className="rounded-full border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700">Voltar</button>
              <button type="button" onClick={analisar} disabled={loading} className="rounded-full bg-[#0e2b50] px-6 py-3 text-sm font-semibold text-white disabled:opacity-50">
                {loading ? "Analisando..." : "Analisar contrato"}
              </button>
            </div>
          </Shell>
        )}

        {/* CASO step 1 — grade de tipos (só quando nenhum tipo foi escolhido ainda) */}
        {modo === "caso" && step === 1 && !tipoCaso && (
          <Shell title="O que aconteceu com você?" subtitle="Escolha a situação que melhor descreve o seu caso.">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {SITUACOES_CASO.map((s) => {
                const ativo = s.id === "voo_atrasado" || s.id === "voo_cancelado" || s.id === "bagagem" || s.id === "cobranca_indevida" || s.id === "produto_defeito" || s.id === "servico_nao_entregue";
                return (
                  <button key={s.id} type="button"
                    onClick={() => { if (ativo) escolherTipoCaso(s.id); }}
                    className={`rounded-[18px] border-2 p-4 text-left transition-all relative ${
                      !ativo ? "border-slate-100 bg-slate-50 cursor-not-allowed opacity-60" :
                      tipoCaso === s.id ? "border-[#D4AF37] bg-amber-50" : "border-slate-200 bg-white hover:border-slate-300"
                    }`}>
                    {!ativo && (
                      <span className="absolute top-2 right-2 text-[10px] font-bold bg-slate-200 text-slate-500 px-2 py-0.5 rounded-full">Em breve</span>
                    )}
                    <div className="flex items-start gap-3">
                      <span className="text-2xl flex-shrink-0 mt-0.5">{s.icon}</span>
                      <div>
                        <div className="text-sm font-semibold text-[#0e2b50] mb-1">{s.titulo}</div>
                        <div className="text-xs text-slate-500 leading-relaxed">{s.desc}</div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
            <div className="mt-8">
              <button type="button" onClick={back} className="rounded-full border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700">Voltar</button>
            </div>
          </Shell>
        )}

        {/* CASO step 1 — resposta imediata (assim que o tipo é escolhido, por clique ou pelo atalho ?caso=) */}
        {modo === "caso" && step === 1 && tipoCaso && (
          <Shell title={RESPOSTA_IMEDIATA[tipoCaso].titulo} subtitle="Antes de pedir qualquer detalhe, veja o que a lei já garante a você.">
            <div className="rounded-[14px] bg-blue-50 border border-blue-100 p-4 space-y-2.5">
              {RESPOSTA_IMEDIATA[tipoCaso].pontos.map((p, i) => (
                <div key={i} className="flex gap-2 items-start text-sm text-blue-800 leading-relaxed">
                  <span className="mt-0.5" aria-hidden="true">•</span>
                  <span>{p}</span>
                </div>
              ))}
              <div className="text-xs text-blue-600 pt-1">Fonte: {RESPOSTA_IMEDIATA[tipoCaso].fonte} · Orientativo, a Clara aponta o caminho — não substitui um advogado.</div>
            </div>
            <Nav nextLabel="Montar meu plano" onNext={next} onBack={back} />
          </Shell>
        )}

        {/* CASO step 2 — VOO ATRASADO, em 4 sub-telas curtas (dados pessoais + cia + perguntas de atraso) */}
        {modo === "caso" && step === 2 && tipoCaso === "voo_atrasado" && (
          <Shell title={casoSubStep === 1 ? "Seus dados" : casoSubStep === 2 ? "Seu voo" : casoSubStep === 3 ? "Sobre o atraso" : "Mais detalhes (opcional)"}
            subtitle="A Clara vai preparar tudo com seu nome e número de voo.">
            {casoSubStep === 1 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Nome completo</label>
                  <input type="text" value={nomeCompleto} onChange={(e) => setNomeCompleto(e.target.value)}
                    placeholder="Como consta no documento de identidade"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
                {/* CPF só é pedido depois, na hora do Kit Juizado (petição) — não antes do plano grátis */}
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Número do voo</label>
                  <input type="text" value={numVoo} onChange={(e) => setNumVoo(e.target.value.toUpperCase())}
                    placeholder="Ex: LA1234 ou G31234"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
              </div>
            )}
            {casoSubStep === 2 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Data do voo</label>
                  <input type="date" value={dataVoo} onChange={(e) => setDataVoo(e.target.value)}
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-3">Companhia aérea</label>
                  <div className="grid grid-cols-2 gap-2">
                    {CIAS_AEREAS.map((cia) => (
                      <button key={cia.id} type="button" onClick={() => setCiaAerea(cia.id)}
                        className={`rounded-[16px] border-2 p-3 text-left transition-all ${ciaAerea === cia.id ? "border-[#D4AF37] bg-amber-50" : "border-slate-200 bg-white hover:border-slate-300"}`}>
                        <div className="text-sm font-semibold text-[#0e2b50]">{cia.nome}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {casoSubStep === 3 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Quanto tempo de atraso?</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { v: "1_2h", l: "1 a 2 horas" },
                      { v: "2_4h", l: "2 a 4 horas" },
                      { v: "4_8h", l: "4 a 8 horas" },
                      { v: "8_12h", l: "8 a 12 horas" },
                      { v: "12_24h", l: "12 a 24 horas" },
                      { v: "mais_24h", l: "Mais de 24 horas" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setTempoAtraso(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-xs font-semibold transition-all ${tempoAtraso === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Recebeu voucher de alimentação?</label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { v: "sim", l: "Sim, adequado" },
                      { v: "voucher_pequeno", l: "Sim, mas insuficiente" },
                      { v: "nao", l: "Não recebi nada" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setAssistenciaComida(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-xs font-semibold transition-all ${assistenciaComida === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {casoSubStep === 4 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Recebeu voucher de hotel?</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { v: "sim", l: "Sim" },
                      { v: "nao", l: "Não recebi" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setAssistenciaHotel(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-xs font-semibold transition-all ${assistenciaHotel === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Teve despesas extras comprovadas?</label>
                  <p className="text-xs text-slate-500 mb-2">Hotel, transporte, refeição paga do próprio bolso</p>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { v: "sim", l: "Sim, tenho notas" },
                      { v: "nao", l: "Não tive" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setPrejuizoExtra(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-xs font-semibold transition-all ${prejuizoExtra === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {/* Telefone e documentos só são pedidos depois, na hora do Kit Juizado */}
            <Nav nextLabel="Continuar" onNext={next} onBack={back} />
          </Shell>
        )}

        {/* CASO step 2 — VOO CANCELADO, em 4 sub-telas curtas */}
        {modo === "caso" && step === 2 && tipoCaso === "voo_cancelado" && (
          <Shell title={casoSubStep === 1 ? "Seus dados" : casoSubStep === 2 ? "Seu voo" : casoSubStep === 3 ? "Sobre o cancelamento" : "Prejuízo adicional (opcional)"}
            subtitle="A Clara vai preparar tudo com seu nome e número de voo.">
            {casoSubStep === 1 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Nome completo</label>
                  <input type="text" value={nomeCompleto} onChange={(e) => setNomeCompleto(e.target.value)}
                    placeholder="Como consta no documento de identidade"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
                {/* CPF só é pedido depois, na hora do Kit Juizado (petição) — não antes do plano grátis */}
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Número do voo</label>
                  <input type="text" value={numVoo} onChange={(e) => setNumVoo(e.target.value.toUpperCase())}
                    placeholder="Ex: LA1234 ou G31234"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
              </div>
            )}
            {casoSubStep === 2 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Data do voo</label>
                  <input type="date" value={dataVoo} onChange={(e) => setDataVoo(e.target.value)}
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-3">Companhia aérea</label>
                  <div className="grid grid-cols-2 gap-2">
                    {CIAS_AEREAS.map((cia) => (
                      <button key={cia.id} type="button" onClick={() => setCiaAerea(cia.id)}
                        className={`rounded-[16px] border-2 p-3 text-left transition-all ${ciaAerea === cia.id ? "border-[#D4AF37] bg-amber-50" : "border-slate-200 bg-white hover:border-slate-300"}`}>
                        <div className="text-sm font-semibold text-[#0e2b50]">{cia.nome}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {casoSubStep === 3 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">O que a companhia ofereceu?</label>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { v: "nada", l: "Nada — não ofereceram alternativa" },
                      { v: "reacomodacao_ruim", l: "Reacomodação em voo muito posterior (+4h)" },
                      { v: "reembolso_atrasado", l: "Reembolso, mas demorou / não recebi" },
                      { v: "vale_viagem", l: "Vale-viagem que não quero" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setVoocanOferecido(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-xs font-semibold text-left transition-all ${voocanOferecido === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">O cancelamento foi avisado com antecedência?</label>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { v: "sem_aviso", l: "Não — soube no aeroporto" },
                      { v: "menos_24h", l: "Menos de 72h antes" },
                      { v: "mais_72h", l: "Mais de 72h antes" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setVoocanAviso(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-xs font-semibold text-left transition-all ${voocanAviso === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {casoSubStep === 4 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Teve prejuízo além do voo? <span className="text-slate-400 font-normal">(pode marcar mais de um, ou deixar em branco)</span></label>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { v: "hotel", l: "Hotel perdido" },
                      { v: "reuniao", l: "Reunião/evento perdido" },
                      { v: "outros_gastos", l: "Outros gastos comprovados" },
                      { v: "nenhum", l: "Não tive prejuízo adicional" },
                    ].map((op) => {
                      const marcado = voocanPrejuizos.includes(op.v);
                      return (
                        <button key={op.v} type="button"
                          onClick={() => {
                            if (op.v === "nenhum") { setVoocanPrejuizos(marcado ? [] : ["nenhum"]); return; }
                            const semNenhum = voocanPrejuizos.filter((v) => v !== "nenhum");
                            setVoocanPrejuizos(marcado ? semNenhum.filter((v) => v !== op.v) : [...semNenhum, op.v]);
                          }}
                          className={`rounded-[12px] border-2 p-2 text-xs font-semibold text-left transition-all ${marcado ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                          {op.l}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
            <Nav nextLabel="Continuar" onNext={next} onBack={back} />
          </Shell>
        )}

        {/* CASO step 2 — BAGAGEM, em 4 sub-telas curtas */}
        {modo === "caso" && step === 2 && tipoCaso === "bagagem" && (
          <Shell title={casoSubStep === 1 ? "Seus dados" : casoSubStep === 2 ? "Seu voo" : casoSubStep === 3 ? "Sua bagagem" : "Valor do prejuízo (opcional)"}
            subtitle="A Clara vai preparar tudo com base na ANAC 400/2016 e na Convenção de Montreal.">
            {casoSubStep === 1 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Nome completo</label>
                  <input type="text" value={nomeCompleto} onChange={(e) => setNomeCompleto(e.target.value)}
                    placeholder="Como consta no documento de identidade"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
                {/* CPF só é pedido depois, na hora do Kit Juizado (petição) — não antes do plano grátis */}
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Número do voo</label>
                  <input type="text" value={numVoo} onChange={(e) => setNumVoo(e.target.value.toUpperCase())}
                    placeholder="Ex: LA1234 ou G31234"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
              </div>
            )}
            {casoSubStep === 2 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Data do voo</label>
                  <input type="date" value={dataVoo} onChange={(e) => setDataVoo(e.target.value)}
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-3">Companhia aérea</label>
                  <div className="grid grid-cols-2 gap-2">
                    {CIAS_AEREAS.map((cia) => (
                      <button key={cia.id} type="button" onClick={() => setCiaAerea(cia.id)}
                        className={`rounded-[16px] border-2 p-3 text-left transition-all ${ciaAerea === cia.id ? "border-[#D4AF37] bg-amber-50" : "border-slate-200 bg-white hover:border-slate-300"}`}>
                        <div className="text-sm font-semibold text-[#0e2b50]">{cia.nome}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {casoSubStep === 3 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">O que aconteceu com sua bagagem?</label>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { v: "extraviada", l: "Mala extraviada (não chegou)" },
                      { v: "danificada", l: "Mala danificada (chegou com dano)" },
                      { v: "itens_furtados", l: "Itens furtados da mala" },
                      { v: "atrasou_muito", l: "Mala atrasou muito" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setTipoBagagem(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-sm font-semibold text-left transition-all ${tipoBagagem === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Você fez o registro na companhia (PIR)?</label>
                  <p className="text-xs text-slate-500 mb-2">PIR é o Property Irregularity Report — registro obrigatório no balcão da cia no aeroporto.</p>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { v: "sim", l: "Sim, tenho o número do PIR" },
                      { v: "nao", l: "Não fiz o registro" },
                      { v: "tentei_nao_consegui", l: "Tentei mas não consegui" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setBagPir(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-sm font-semibold text-left transition-all ${bagPir === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {casoSubStep === 4 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Qual o valor estimado do prejuízo?</label>
                  <p className="text-xs text-slate-500 mb-2">Some o valor dos itens perdidos, danificados ou furtados. Pode deixar em branco e preencher depois.</p>
                  <input type="text" inputMode="decimal" value={bagValor ? `R$ ${bagValor}` : ""} onChange={(e) => setBagValor(maskBRL(e.target.value))}
                    onBlur={() => trackEvent("enviar_valor_preenchido", { faixa: faixaSalarioMinimo(parseBRL(bagValor)) })}
                    placeholder="R$ 0,00 (opcional)"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                  {avisoBagValor && (
                    <p className={`text-xs mt-1.5 font-semibold ${avisoBagValor.nivel === "acima_teto" ? "text-red-600" : "text-amber-700"}`}>
                      ⚠ {avisoBagValor.mensagem}
                    </p>
                  )}
                </div>
              </div>
            )}
            <Nav nextLabel="Continuar" onNext={next} onBack={back} />
          </Shell>
        )}

        {/* CASO step 2 — COBRANÇA INDEVIDA / SERASA, em 3 sub-telas curtas */}
        {modo === "caso" && step === 2 && tipoCaso === "cobranca_indevida" && (
          <Shell title={casoSubStep === 1 ? "O que aconteceu" : casoSubStep === 2 ? "Valor e Serasa" : "Comprovante"}
            subtitle="A Clara vai preparar sua notificação com base nas suas respostas.">
            {casoSubStep === 1 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">O que a empresa fez com você?</label>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { v: "nao_devo", l: "Cobraram algo que não devo" },
                      { v: "serasa_sem_motivo", l: "Meu nome foi ao Serasa/SPC sem motivo" },
                      { v: "valor_errado", l: "Cobraram valor errado (maior que o combinado)" },
                      { v: "apos_cancel", l: "Continuaram cobrando após cancelamento" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setCobrancaTipo(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-sm font-semibold text-left transition-all ${cobrancaTipo === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Qual empresa está te cobrando?</label>
                  <p className="text-xs text-slate-500 mb-2">Pode ser banco, financeira, operadora, loja — qualquer uma.</p>
                  <input type="text" value={cobrancaEmpresa} onChange={(e) => setCobrancaEmpresa(e.target.value)}
                    placeholder="Ex: Banco X, Operadora Y, Loja Z"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
              </div>
            )}
            {casoSubStep === 2 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Qual valor estão cobrando? <span className="text-slate-400 font-normal">(opcional)</span></label>
                  <p className="text-xs text-slate-500 mb-2">Mesmo que seja pequeno, a lei prevê devolução. Pode deixar em branco e preencher depois.</p>
                  <input type="text" inputMode="decimal" value={cobrancaValor ? `R$ ${cobrancaValor}` : ""} onChange={(e) => setCobrancaValor(maskBRL(e.target.value))}
                    onBlur={() => trackEvent("enviar_valor_preenchido", { faixa: faixaSalarioMinimo(parseBRL(cobrancaValor)) })}
                    placeholder="R$ 0,00 (opcional)"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                  {avisoCobrancaValor && (
                    <p className={`text-xs mt-1.5 font-semibold ${avisoCobrancaValor.nivel === "acima_teto" ? "text-red-600" : "text-amber-700"}`}>
                      ⚠ {avisoCobrancaValor.mensagem}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Seu nome foi para o Serasa ou SPC?</label>
                  <p className="text-xs text-slate-500 mb-2">Negativação indevida costuma gerar indenização por dano moral — mesmo sem prejuízo comprovado.</p>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { v: "sim", l: "Sim" },
                      { v: "nao", l: "Não" },
                      { v: "nao_sei", l: "Não sei ainda" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setCobrancaSerasa(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-xs font-semibold transition-all ${cobrancaSerasa === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {casoSubStep === 3 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Você tem algum comprovante?</label>
                  <p className="text-xs text-slate-500 mb-2">Pagamento, cancelamento, contrato — qualquer coisa que mostre que a cobrança está errada. Se não tiver, tudo bem — ainda tem como resolver.</p>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { v: "sim", l: "Sim, tenho" },
                      { v: "nao", l: "Não tenho" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setCobrancaComprovante(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-xs font-semibold transition-all ${cobrancaComprovante === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            <Nav nextLabel="Continuar" onNext={next} onBack={back} />
          </Shell>
        )}

        {/* CASO step 2 — PRODUTO COM DEFEITO, em 3 sub-telas curtas (a) nome+problema (b) prazo+onde (c) empresa+valor(opcional) */}
        {modo === "caso" && step === 2 && tipoCaso === "produto_defeito" && (
          <Shell title={casoSubStep === 1 ? "O que você comprou?" : casoSubStep === 2 ? "Quando e onde?" : "Empresa e valor"}
            subtitle="A Clara vai preparar sua notificação com base no CDC art. 18.">
            {casoSubStep === 1 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">O que você comprou?</label>
                  <p className="text-xs text-slate-500 mb-2">Ex: celular, geladeira, roupa, sapato…</p>
                  <input type="text" value={prodNome} onChange={(e) => setProdNome(e.target.value)}
                    placeholder="Nome do produto"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Qual o problema?</label>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { v: "defeito_entrega", l: "Produto chegou com defeito" },
                      { v: "parou_pouco_tempo", l: "Parou de funcionar em pouco tempo" },
                      { v: "diferente_anunciado", l: "É diferente do que foi anunciado" },
                      { v: "nao_entregue", l: "Produto não foi entregue" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setProdProblema(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-sm font-semibold text-left transition-all ${prodProblema === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {casoSubStep === 2 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Quando você comprou?</label>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { v: "ate_30d", l: "Menos de 30 dias" },
                      { v: "30_90d", l: "Entre 30 e 90 dias" },
                      { v: "90d_6m", l: "Entre 90 dias e 6 meses" },
                      { v: "mais_6m", l: "Mais de 6 meses" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setProdPrazo(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-sm font-semibold text-left transition-all ${prodPrazo === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Onde comprou?</label>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { v: "loja_fisica", l: "Loja física" },
                      { v: "site_app", l: "Site / app (compra online)" },
                      { v: "marketplace", l: "Marketplace (Mercado Livre, Shopee, etc)" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setProdOnde(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-sm font-semibold text-left transition-all ${prodOnde === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {casoSubStep === 3 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Qual empresa?</label>
                  <input type="text" value={prodEmpresa} onChange={(e) => setProdEmpresa(e.target.value)}
                    placeholder="Nome da loja/fabricante"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Valor do produto <span className="text-slate-400 font-normal">(opcional)</span></label>
                  <input type="text" inputMode="decimal" value={prodValor ? `R$ ${prodValor}` : ""} onChange={(e) => setProdValor(maskBRL(e.target.value))}
                    onBlur={() => trackEvent("enviar_valor_preenchido", { faixa: faixaSalarioMinimo(parseBRL(prodValor)) })}
                    placeholder="R$ 0,00 (opcional)"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                  {avisoProdValor && (
                    <p className={`text-xs mt-1.5 font-semibold ${avisoProdValor.nivel === "acima_teto" ? "text-red-600" : "text-amber-700"}`}>
                      ⚠ {avisoProdValor.mensagem}
                    </p>
                  )}
                  <p className="text-xs text-slate-400 mt-1.5">Pode deixar em branco e preencher depois.</p>
                </div>
              </div>
            )}
            <Nav nextLabel="Continuar" onNext={next} onBack={back} />
          </Shell>
        )}

        {/* CASO step 2 — SERVIÇO NÃO ENTREGUE, em 3 sub-telas curtas */}
        {modo === "caso" && step === 2 && tipoCaso === "servico_nao_entregue" && (
          <Shell title={casoSubStep === 1 ? "O serviço" : casoSubStep === 2 ? "Valor e prazo" : "Comprovante e resposta"}
            subtitle="A Clara vai preparar sua notificação com base no CDC art. 35.">
            {casoSubStep === 1 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Qual serviço você contratou?</label>
                  <p className="text-xs text-slate-500 mb-2">Ex: academia, curso online, reforma, delivery, assinatura…</p>
                  <input type="text" value={servNome} onChange={(e) => setServNome(e.target.value)}
                    placeholder="Nome ou tipo do serviço"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Qual empresa?</label>
                  <input type="text" value={servEmpresa} onChange={(e) => setServEmpresa(e.target.value)}
                    placeholder="Nome da empresa"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                </div>
              </div>
            )}
            {casoSubStep === 2 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Qual o valor pago? <span className="text-slate-400 font-normal">(opcional)</span></label>
                  <input type="text" inputMode="decimal" value={servValor ? `R$ ${servValor}` : ""} onChange={(e) => setServValor(maskBRL(e.target.value))}
                    onBlur={() => trackEvent("enviar_valor_preenchido", { faixa: faixaSalarioMinimo(parseBRL(servValor)) })}
                    placeholder="R$ 0,00 (opcional)"
                    className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-3 text-base outline-none" />
                  {avisoServValor && (
                    <p className={`text-xs mt-1.5 font-semibold ${avisoServValor.nivel === "acima_teto" ? "text-red-600" : "text-amber-700"}`}>
                      ⚠ {avisoServValor.mensagem}
                    </p>
                  )}
                  <p className="text-xs text-slate-400 mt-1.5">Pode deixar em branco e preencher depois.</p>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Quando foi contratado?</label>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { v: "menos_7d", l: "Menos de 7 dias" },
                      { v: "7_30d", l: "Entre 7 e 30 dias" },
                      { v: "30_90d", l: "Entre 30 e 90 dias" },
                      { v: "mais_90d", l: "Mais de 90 dias" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setServPrazo(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-sm font-semibold text-left transition-all ${servPrazo === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {casoSubStep === 3 && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Tem comprovante de pagamento?</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { v: "sim", l: "Sim" },
                      { v: "nao", l: "Não" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setServComprovante(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-xs font-semibold transition-all ${servComprovante === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">A empresa respondeu alguma vez?</label>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { v: "nunca", l: "Nunca respondeu" },
                      { v: "prometeu_nao_entregou", l: "Prometeu entregar mas não entregou" },
                      { v: "prometeu_nao_devolveu", l: "Disse que vai devolver mas não devolveu" },
                    ].map((op) => (
                      <button key={op.v} type="button" onClick={() => setServResposta(op.v)}
                        className={`rounded-[12px] border-2 p-2 text-sm font-semibold text-left transition-all ${servResposta === op.v ? "border-[#D4AF37] bg-amber-50 text-[#0e2b50]" : "border-slate-200 bg-white text-slate-600"}`}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            <Nav nextLabel="Continuar" onNext={next} onBack={back} />
          </Shell>
        )}

        {/* CASO step 2 — OUTROS (fallback textarea para tipos ainda não implementados) */}
        {modo === "caso" && step === 2 && !isCasoAtivo && (
          <Shell title="Conta com suas palavras o que aconteceu" subtitle="Quanto mais detalhe, mais preciso será o plano de ação da Clara.">
            <div className="mb-4 rounded-[14px] bg-blue-50 border border-blue-100 p-4 text-sm text-blue-800">
              <strong className="font-medium">Dicas para um relato completo:</strong>
              <ul className="mt-2 space-y-1 text-xs text-blue-700">
                <li>• Quando aconteceu? (data aproximada)</li>
                <li>• Qual empresa?</li>
                <li>• O que foi prometido e o que você recebeu?</li>
                <li>• Quanto pagou ou quanto perdeu?</li>
                <li>• Já tentou resolver antes? Como responderam?</li>
              </ul>
            </div>
            <textarea ref={descricaoCasoRef} rows={10}
              placeholder="Ex: Em março comprei um produto que apresentou defeito em 2 semanas. A loja se recusou a trocar..."
              className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-4 text-base outline-none leading-relaxed" />
            <Nav nextLabel="Montar meu plano" onNext={next} onBack={back} />
          </Shell>
        )}

        {/* CASO step 3 — e-mail */}
        {modo === "caso" && step === 3 && (
          <Shell title="Qual é o seu e-mail?" subtitle="Enviaremos seu plano de ação e seu e-mail de notificação grátis para este endereço.">
            <input type="email" required value={emailUsuario} onChange={(e) => setEmailUsuario(e.target.value)}
              placeholder="voce@email.com"
              className="w-full rounded-[18px] border border-slate-300 bg-white px-4 py-4 text-lg outline-none" />
            {emailUsuario.trim().length > 0 && !emailValido(emailUsuario) ? (
              <p className="mt-1.5 text-xs font-semibold text-red-600">⚠ Esse e-mail não parece completo — confira se está certo.</p>
            ) : (
              <p className="mt-1.5 text-xs text-slate-500">Confira se está certo: é pra esse e-mail que vamos mandar seu plano e sua notificação.</p>
            )}
            <label className="mt-4 flex items-start gap-2.5 text-sm text-slate-600 leading-relaxed cursor-pointer">
              <input type="checkbox" checked={querLembrete} onChange={(e) => setQuerLembrete(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300" />
              Quero receber lembretes nos dias 3 e 10, caso a empresa não responda
            </label>
            <p className="mt-3 text-xs text-slate-400 leading-relaxed">
              Ao continuar, você concorda com o uso do seu e-mail conforme nossa{" "}
              <a href="/privacidade" target="_blank" rel="noopener noreferrer" className="underline text-slate-500 hover:text-slate-700">política de privacidade</a>.
            </p>
            <div className="mt-8 flex items-center justify-between mobile-action-row">
              <button type="button" onClick={back} className="rounded-full border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700">Voltar</button>
              <button type="button" onClick={analisarCaso} disabled={loading} className="rounded-full bg-[#0e2b50] px-6 py-3 text-sm font-semibold text-white disabled:opacity-50">
                {loading ? "Montando seu plano..." : "Montar meu plano de ação"}
              </button>
            </div>
          </Shell>
        )}

        {/* RESULTADO CASO */}
        {step === 99 && modo === "caso" && resultado && (
          <div className="space-y-5">
            <div className="rounded-[24px] border border-slate-200 bg-white p-6">
              <div className="flex items-center gap-3 mb-4">
                <span className="text-3xl">{SITUACOES_CASO.find(s => s.id === tipoCaso)?.icon || "⚡"}</span>
                <div>
                  <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Seu caso</div>
                  <div className="text-xl font-bold text-[#0e2b50]">
                    {tipoCaso === "produto_defeito" && prodProblema === "nao_entregue" ? "Produto não foi entregue" : SITUACOES_CASO.find(s => s.id === tipoCaso)?.titulo}
                  </div>
                </div>
              </div>
              {resultado.plano_acao?.resumo_direitos && (
                <div className="rounded-[14px] bg-blue-50 border border-blue-100 p-4 text-sm text-blue-800 leading-relaxed">
                  {resultado.plano_acao.resumo_direitos}
                </div>
              )}
              {resultado.plano_acao?.pedidos_cabiveis && resultado.plano_acao.pedidos_cabiveis.length > 0 && (
                <div className="mt-3 rounded-[14px] bg-green-50 border border-green-100 p-4">
                  <div className="text-xs font-semibold text-green-700 uppercase tracking-wider mb-2">O que você pode pedir</div>
                  <ul className="space-y-1">
                    {resultado.plano_acao.pedidos_cabiveis.map((item, i) => (
                      <li key={i} className="text-sm font-semibold text-green-800 flex gap-2">
                        <span aria-hidden="true">•</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="text-xs text-green-600 mt-2">Orientativo · depende do caso</div>
                </div>
              )}
            </div>

            {/* Kit Juizado como plano B — aparece aqui, logo no topo do resultado,
                antes até do Passo 1 (e-mail pra empresa). O card completo (preço,
                cartão/Pix, CTA de verdade) continua mais abaixo, igual antes —
                este é só um aviso rápido de que existe um próximo passo caso o
                e-mail não resolva. */}
            <div className="rounded-[18px] border border-[#D4AF37]/40 bg-amber-50/60 p-5">
              <p className="text-sm text-[#854F0B] leading-relaxed">
                {KIT_ENABLED ? (
                  prodEhVicio ? (
                    <><strong>Se a loja não resolver o problema no prazo de reparo de 30 dias</strong>, o Kit Juizado (R$49,90) tem o modelo de petição pra você revisar antes de protocolar, e o passo a passo do JEC.</>
                  ) : (
                    <><strong>Se a loja não responder em 10 dias</strong>, o Kit Juizado (R$49,90) tem o modelo de petição pra você revisar antes de protocolar, e o passo a passo do JEC.</>
                  )
                ) : (
                  <><strong>Se a loja não resolver</strong>, os próximos passos abaixo são grátis: registrar no Consumidor.gov.br e, se precisar, no Procon ou Reclame Aqui.</>
                )}
              </p>
              {KIT_ENABLED && (
                <button
                  type="button"
                  onClick={() => { setMostrarContrato(true); trackEvent("kit_cta_clicado", { produto: "pacote", metodo: metodoPagamento, posicao: "topo" }); }}
                  className="mt-3 rounded-full border border-[#D4AF37] text-[#854F0B] bg-white text-sm font-semibold px-4 py-2"
                >
                  Ver o Kit Juizado →
                </button>
              )}
            </div>

            <>

            {/* Passo 1 */}
            <div className="rounded-[24px] border-2 border-green-200 bg-white p-6">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-8 h-8 rounded-full bg-green-100 flex items-center justify-center text-green-700 font-bold text-sm flex-shrink-0">1</div>
                <div>
                  <div className="text-xs font-semibold text-green-600 uppercase tracking-wider">Comece por aqui</div>
                  <div className="text-lg font-bold text-[#0e2b50]">Mande um e-mail para a empresa</div>
                </div>
              </div>
              <p className="text-sm text-slate-600 mb-4 leading-relaxed">
                Muitos casos avançam nessa etapa. Dê à empresa até 10 dias para responder.
              </p>
              {isVoo && ciaAerea && (() => {
                const cia = CIAS_AEREAS.find(c => c.id === ciaAerea);
                const dataFormatada = dataVoo ? new Date(dataVoo + "T12:00:00").toLocaleDateString("pt-BR") : "";
                return cia ? (
                  <div className="rounded-[14px] bg-blue-50 border border-blue-200 p-4 mb-4 space-y-4">
                    <div className="text-xs font-semibold text-blue-700 uppercase tracking-wider">Como enviar sua reclamação para a {cia.nome}</div>
                    {/* Dados do caso */}
                    {nomeCompleto && (
                      <div className="rounded-[12px] bg-white border border-blue-200 px-4 py-3 space-y-1">
                        <div className="text-xs font-semibold text-slate-500 mb-1.5">Seus dados para o e-mail</div>
                        <div className="text-xs text-slate-700"><span className="font-medium">Passageiro:</span> {nomeCompleto}{cpf ? ` — CPF ${cpf}` : ""}</div>
                        <div className="text-xs text-slate-700"><span className="font-medium">Voo:</span> {numVoo}{dataFormatada ? ` em ${dataFormatada}` : ""}</div>
                      </div>
                    )}
                    {/* E-mail direto */}
                    {cia.email && (
                      <div className="flex items-center gap-3 rounded-[12px] bg-white border border-blue-200 px-4 py-3">
                        <span className="text-lg">✉️</span>
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-semibold text-slate-500 mb-0.5">E-mail SAC</div>
                          <span className="text-sm font-bold text-blue-700 break-all">{cia.email}</span>
                        </div>
                        <a href={`mailto:${cia.email}?subject=${encodeURIComponent(`Notificação formal — Voo ${numVoo || ""}`)}&body=${encodeURIComponent(`Prezados,\n\nMeu nome é ${nomeCompleto || "[SEU NOME]"}${cpf ? ", CPF " + cpf : ""}.\n\n[DESCREVA O PROBLEMA AQUI]\n\nNúmero do voo: ${numVoo || "[NÚMERO]"}\nData: ${dataFormatada || "[DATA]"}\n\nAguardo retorno.\n\n${nomeCompleto || "[SEU NOME]"}`)}`}
                          className="rounded-full bg-blue-600 text-white text-xs font-semibold px-3 py-1.5 whitespace-nowrap flex-shrink-0">
                          Abrir e-mail →
                        </a>
                      </div>
                    )}
                    {/* Docs etapa 1 */}
                    <div>
                      <div className="text-xs font-semibold text-blue-800 mb-2">Documentos para anexar neste e-mail</div>
                      <div className="space-y-1.5">
                        {[
                          { doc: "Comprovante de reserva/bilhete", req: true },
                          { doc: "Comprovante do atraso/cancelamento", desc: "print do app, e-mail da cia ou boarding pass", req: true },
                          { doc: "Notas de despesas extras", desc: "hotel, refeição — se tiver", req: false },
                        ].map((d) => (
                          <div key={d.doc} className="flex items-start gap-2 text-xs text-blue-800">
                            <span className="mt-0.5">{d.req ? "✅" : "⚪"}</span>
                            <span>{d.doc}{d.desc ? <span className="text-blue-600"> — {d.desc}</span> : null}{!d.req ? <span className="text-slate-400"> (opcional)</span> : null}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      {[
                        cia.email ? `Clique em "Abrir e-mail" — o assunto e seus dados já estarão preenchidos` : "Copie o texto do e-mail gerado abaixo",
                        "Anexe os documentos listados acima",
                        "Envie e guarde o número de protocolo que você vai receber",
                      ].map((s, i) => (
                        <div key={i} className="flex gap-2 items-start text-sm text-blue-800">
                          <span className="w-5 h-5 rounded-full bg-blue-200 text-blue-700 font-bold text-xs flex items-center justify-center flex-shrink-0 mt-0.5">{i + 1}</span>
                          <span>{s}</span>
                        </div>
                      ))}
                    </div>
                    {cia.link ? (
                      <a href={cia.link} target="_blank" rel="noreferrer"
                        className="inline-flex items-center gap-2 rounded-full border border-blue-300 text-blue-700 bg-white text-sm font-medium px-4 py-2">
                        {cia.id === "azul" ? "Abrir formulário / WhatsApp Azul →" : `Ou use o formulário oficial da ${cia.nome} →`}
                      </a>
                    ) : (
                      <span className="text-sm text-blue-700 font-medium">Pesquise a empresa para encontrar o canal oficial.</span>
                    )}
                  </div>
                ) : null;
              })()}
              {resultado.plano_acao?.email_empresa && (() => {
                const email = resultado.plano_acao.email_empresa;
                const destinatario = isVoo ? (CIAS_AEREAS.find(c => c.id === ciaAerea)?.email || "") : "";
                const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1${destinatario ? `&to=${encodeURIComponent(destinatario)}` : ""}&su=${encodeURIComponent(email.assunto)}&body=${encodeURIComponent(email.corpo)}`;
                const mailtoUrl = `mailto:${destinatario}?subject=${encodeURIComponent(email.assunto)}&body=${encodeURIComponent(email.corpo)}`;
                return (
                  <div className="rounded-[14px] border border-slate-200 bg-white p-4">
                    <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                      <div className="text-sm font-semibold text-[#0e2b50]">E-mail de notificação — liberado agora</div>
                      <button onClick={() => {
                        const texto = `Assunto: ${email.assunto}\n\n${email.corpo}`;
                        navigator.clipboard.writeText(texto);
                        trackEvent("email_notificacao_copiado");
                      }} className="rounded-full bg-[#0e2b50] text-white px-3 py-1.5 text-xs font-semibold">📋 Copiar e-mail</button>
                    </div>
                    {destinatario && (
                      <div className="text-xs text-slate-500 mb-2">Destinatário sugerido: <strong className="text-slate-700">{destinatario}</strong></div>
                    )}
                    <div className="text-xs text-slate-400 mb-1">Assunto</div>
                    <div className="text-sm font-semibold text-[#0e2b50] mb-3">{email.assunto}</div>
                    <div className="text-sm text-slate-700 whitespace-pre-line leading-relaxed border-t border-slate-100 pt-3">
                      {email.corpo}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <a href={gmailUrl} target="_blank" rel="noreferrer" onClick={() => trackEvent("abrir_gmail_clicado")} className="rounded-full border border-slate-300 bg-white text-slate-700 text-xs font-semibold px-3 py-1.5">Abrir no Gmail →</a>
                      <a href={mailtoUrl} className="rounded-full border border-slate-300 bg-white text-slate-700 text-xs font-semibold px-3 py-1.5">Abrir no app de e-mail →</a>
                      <span className="inline-block text-xs bg-blue-50 text-blue-700 px-2 py-1 rounded-full font-medium self-center">Gerado pela Clara · orientativo</span>
                    </div>
                    <p className="text-xs text-slate-400 mt-3 leading-relaxed">
                      ⚠️ Modelo orientativo — revise antes de enviar.{emailCopiaToken && emailUsuario ? ` Também te mandamos uma cópia em ${emailUsuario}.` : ""}
                    </p>
                  </div>
                );
              })()}
            </div>

            {/* Passo 2 — Consumidor.gov.br guiado (escada de resolução) */}
            <ConsumidorGovBlock tipoCaso={tipoCaso!} descricaoCaso={descricaoCasoFinal} />

            {/* Passo 3 */}
            <div className="rounded-[24px] border border-amber-200 bg-white p-6">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center text-amber-700 font-bold text-sm flex-shrink-0">3</div>
                <div>
                  <div className="text-xs font-semibold text-amber-600 uppercase tracking-wider">Se a empresa não responder em 10 dias</div>
                  <div className="text-lg font-bold text-[#0e2b50]">
                    {isVoo ? "Registre na ANAC e no consumidor.gov.br" :
                     tipoCaso === "cobranca_indevida" ? "Registre no Procon e no Banco Central" :
                     tipoCaso === "produto_defeito" ? "Registre no Procon e no Reclame Aqui" :
                     "Registre no Procon e no consumidor.gov.br"}
                  </div>
                </div>
              </div>
              <p className="text-sm text-slate-600 mb-5 leading-relaxed">
                Registrar no órgão certo formaliza sua reclamação e pode ajudar a acelerar uma solução.
              </p>

              {/* Documentos novos para esta etapa */}
              {isVoo && (
                <div className="rounded-[14px] bg-amber-50 border border-amber-200 p-4 mb-4">
                  <div className="text-xs font-semibold text-amber-800 uppercase tracking-wider mb-2">Documentos adicionais nesta etapa</div>
                  <div className="space-y-1.5">
                    {[
                      { doc: "Protocolo de atendimento da companhia", desc: "número que você recebeu na Etapa 1", req: true },
                      { doc: "Prazo decorrido", desc: "prova de que a empresa não respondeu (print ou print do e-mail sem retorno)", req: true },
                    ].map((d) => (
                      <div key={d.doc} className="flex items-start gap-2 text-xs text-amber-800">
                        <span className="mt-0.5">✅</span>
                        <span>{d.doc}{d.desc ? <span className="text-amber-600"> — {d.desc}</span> : null}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ANAC/Procon/consumidor.gov.br/Banco Central/Reclame Aqui */}
              <OrientacaoOrgaos tipoCaso={tipoCaso as "voo_atrasado" | "voo_cancelado" | "bagagem" | "produto_defeito" | "servico_nao_entregue" | "cobranca_indevida"} numVoo={numVoo} />
            </div>

            {/* Passo 4 */}
            <div className="rounded-[24px] border-2 border-[#D4AF37] bg-white p-6">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-8 h-8 rounded-full bg-amber-50 border border-[#D4AF37] flex items-center justify-center text-[#D4AF37] font-bold text-sm flex-shrink-0">4</div>
                <div>
                  <div className="text-xs font-semibold text-[#854F0B] uppercase tracking-wider">
                    {avisoValorAtivo?.nivel === "acima_teto" ? "Esse valor passa do teto do Juizado"
                      : avisoValorAtivo?.nivel === "advogado_obrigatorio" ? "Se não resolver — Juizado Especial"
                      : "Se não resolver — sem advogado"}
                  </div>
                  <div className="text-lg font-bold text-[#0e2b50]">Juizado Especial Cível (JEC)</div>
                </div>
              </div>
              <p className="text-sm text-slate-600 mb-4 leading-relaxed">
                {avisoValorAtivo?.nivel === "acima_teto" ? (
                  <>Esse valor passa do teto do Juizado Especial (40 salários mínimos — art. 3º, I, da Lei 9.099/95). Considere reduzir o pedido até o teto ou buscar a Justiça Comum.</>
                ) : avisoValorAtivo?.nivel === "advogado_obrigatorio" ? (
                  prodEhVicio ? (
                    <>Se a loja não resolver o problema no prazo de reparo de 30 dias, o próximo passo é o Juizado Especial. Acima de 20 salários mínimos, a lei exige advogado (art. 9º, Lei 9.099/95).{KIT_ENABLED ? <> O Kit tem o modelo de petição pra você revisar e mostra o fórum certo, mas considere também buscar um advogado. <strong>R$49,90 · pagamento único.</strong></> : null}</>
                  ) : (
                    <>Se a empresa não responder em até 10 dias, o próximo passo é o Juizado Especial. Acima de 20 salários mínimos, a lei exige advogado (art. 9º, Lei 9.099/95).{KIT_ENABLED ? <> O Kit tem o modelo de petição pra você revisar e mostra o fórum certo, mas considere também buscar um advogado. <strong>R$49,90 · pagamento único.</strong></> : null}</>
                  )
                ) : (
                  prodEhVicio ? (
                    <>Se a loja não resolver o problema no prazo de reparo de 30 dias, o próximo passo é o Juizado Especial — gratuito e sem advogado.{KIT_ENABLED ? <> O Kit Juizado tem o modelo de petição pra você revisar e mostra o fórum certo. <strong>R$49,90 · pagamento único.</strong></> : <> O próprio cartório do JEC ajuda a formalizar a reclamação no balcão.</>}</>
                  ) : (
                    <>Se a empresa não responder em até 10 dias, o próximo passo é o Juizado Especial — gratuito e sem advogado.{KIT_ENABLED ? <> O Kit Juizado tem o modelo de petição pra você revisar e mostra o fórum certo. <strong>R$49,90 · pagamento único.</strong></> : <> O próprio cartório do JEC ajuda a formalizar a reclamação no balcão.</>}</>
                  )
                )}
              </p>

              {/* Documentos novos para JEC */}
              <div className="rounded-[14px] bg-amber-50 border border-amber-200 p-4 mb-4">
                <div className="text-xs font-semibold text-amber-800 uppercase tracking-wider mb-2">Documentos adicionais para o JEC</div>
                <div className="space-y-1.5">
                  {[
                    { doc: "CEP e endereço completo", desc: "seu endereço residencial", req: true },
                    { doc: "Comprovante de residência", desc: "conta de luz, água ou extrato recente", req: true },
                    {
                      doc: isVoo ? "Protocolo ANAC ou consumidor.gov.br" :
                        tipoCaso === "cobranca_indevida" ? "Protocolo do Procon ou Banco Central" :
                        tipoCaso === "produto_defeito" ? "Protocolo do Procon ou Reclame Aqui" :
                        "Protocolo do Procon ou consumidor.gov.br",
                      desc: "da Etapa 3",
                      req: true,
                    },
                    { doc: "Assinatura digital ou presença no fórum", req: true },
                  ].map((d) => (
                    <div key={d.doc} className="flex items-start gap-2 text-xs text-amber-800">
                      <span className="mt-0.5">✅</span>
                      <span>{d.doc}{d.desc ? <span className="text-amber-600"> — {d.desc}</span> : null}</span>
                    </div>
                  ))}
                </div>
                {isVoo && ciaAerea && (() => {
                  const cia = CIAS_AEREAS.find(c => c.id === ciaAerea);
                  return cia && cia.id !== "outra" ? (
                    <div className="mt-3 rounded-[10px] bg-white border border-amber-200 px-3 py-2 text-xs text-amber-700">
                      A Clara preenche automaticamente o endereço da {cia.nome} como ré.
                    </div>
                  ) : null;
                })()}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
                {[
                  { icon: "💸", t: "É gratuito",   s: "Sem custas até o julgamento" },
                  avisoValorAtivo
                    ? { icon: "⚠️", t: "Advogado necessário", s: avisoValorAtivo.nivel === "acima_teto" ? "Esse valor passa do teto do Juizado" : "Esse valor passa de 20 salários mínimos" }
                    : { icon: "🤝", t: "Sem advogado", s: "Para causas até 20 salários mínimos" },
                  { icon: "📧", t: "Por e-mail",   s: "Muitos foros aceitam protocolo online" },
                ].map((item) => (
                  <div key={item.t} className="rounded-[14px] bg-amber-50 border border-amber-100 p-3 text-center">
                    <div className="text-xl mb-1">{item.icon}</div>
                    <div className="text-xs font-semibold text-amber-800">{item.t}</div>
                    <div className="text-xs text-amber-700 mt-0.5">{item.s}</div>
                  </div>
                ))}
              </div>
              {KIT_ENABLED && (
                <>
                  {/* Tabs Cartão / Pix */}
                  <div className="flex gap-2 mb-3" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={metodoPagamento === "cartao"}
                      onClick={() => setMetodoPagamento("cartao")}
                      className={`flex-1 rounded-full py-2 text-sm font-semibold transition-all ${
                        metodoPagamento === "cartao"
                          ? "bg-[#0e2b50]/10 text-[#0e2b50] border border-[#0e2b50]/40"
                          : "bg-transparent text-slate-500 border border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      💳 Cartão
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={metodoPagamento === "pix"}
                      onClick={() => setMetodoPagamento("pix")}
                      className={`flex-1 rounded-full py-2 text-sm font-semibold transition-all ${
                        metodoPagamento === "pix"
                          ? "bg-[#0e2b50]/10 text-[#0e2b50] border border-[#0e2b50]/40"
                          : "bg-transparent text-slate-500 border border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      ⚡ Pix
                    </button>
                  </div>

                  {PIX_TEMPORARIAMENTE_INDISPONIVEL && metodoPagamento === "pix" ? (
                    <>
                      <div className="rounded-[14px] bg-[#FFF9ED] border border-[#fcd34d] p-4 text-center">
                        <div className="text-sm font-bold text-[#92400e] mb-1">⚠ Pix temporariamente indisponível</div>
                        <div className="text-xs text-[#92400e] leading-relaxed">
                          Estamos ajustando com o provedor. Enquanto isso, use <strong>Cartão de crédito</strong> na aba ao lado — funcionando normalmente.
                        </div>
                      </div>
                      <p className="text-xs text-slate-400 mt-2 text-center">R$49,90 · pagamento único</p>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => { setMostrarContrato(true); trackEvent("kit_cta_clicado", { produto: "pacote", metodo: metodoPagamento, posicao: "rodape" }); }}
                        className="w-full rounded-full bg-[#D4AF37] text-[#0e2b50] font-black text-base py-4">
                        Quero meu Kit Juizado — R$49,90 →
                      </button>
                      <p className="text-xs text-slate-400 mt-2 text-center">
                        R$49,90 · pagamento único
                        {metodoPagamento === "pix" && <span> · confirmação em segundos</span>}
                      </p>
                      <DisclaimerBox variant="compra" style={{ marginTop: 10 }} />
                    </>
                  )}
                </>
              )}
            </div>

            {/* Gate do Kit Juizado — CPF/telefone/documentos (opcionais) + Termos,
                só agora, na hora de pagar. Ao aceitar, segue pro checkout. */}
            {mostrarContrato && (
              <ContratoModal
                nomePassageiro={nomeCompleto || "Consumidor"}
                tipoLabel={SITUACOES_CASO.find(s => s.id === tipoCaso)?.titulo}
                ciaNome={isVoo ? CIAS_AEREAS.find(c => c.id === ciaAerea)?.nome : undefined}
                numVoo={isVoo ? numVoo : undefined}
                dataVoo={isVoo && dataVoo ? new Date(dataVoo + "T12:00:00").toLocaleDateString("pt-BR") : undefined}
                cpf={cpf}
                onCpfChange={setCpf}
                telefone={telefone}
                onTelefoneChange={setTelefone}
                documentos={isVoo ? [
                  { label: "Comprovante de reserva/bilhete", value: docBilhete, onChange: setDocBilhete },
                  { label: "Comprovante do atraso (print, boarding pass)", value: docAtraso, onChange: setDocAtraso },
                  { label: "Notas de despesas extras (se tiver)", value: docDespesas, onChange: setDocDespesas },
                ] : undefined}
                onFechar={() => setMostrarContrato(false)}
                onAceitar={async (pdfBlob: Blob) => {
                  setMostrarContrato(false);
                  try {
                    const cia = CIAS_AEREAS.find(c => c.id === ciaAerea);
                    const caso = await salvarCaso({
                      tipo_caso: tipoCaso!,
                      cia_aerea: isVoo ? (cia?.nome || ciaAerea) : "",
                      nome_completo: nomeCompleto,
                      cpf,
                      email_usuario: emailUsuario,
                      telefone,
                      num_voo: isVoo ? numVoo : "",
                      data_voo: isVoo ? dataVoo : "",
                      tempo_atraso: isVoo ? tempoAtraso : "",
                      recebeu_comida: isVoo ? assistenciaComida : "",
                      recebeu_hotel: isVoo ? assistenciaHotel : "",
                      despesas_extras: isVoo ? prejuizoExtra : "",
                      contrato_aceito: true,
                    });
                    setCasoId(caso.id);
                    // Alerta interno
                    fetch("/api/alerta-caso", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        nomeCompleto, cpf, emailUsuario, telefone,
                        tipoCaso, ciaAerea: isVoo ? (cia?.nome || ciaAerea) : "",
                        numVoo, dataVoo, casoId: caso.id,
                      }),
                    }).catch(() => {});
                    // Upload contrato assinado
                    await uploadContrato(caso.id, pdfBlob, nomeCompleto);
                    // Upload docs se houver (só voo coleta documento nesta etapa)
                    if (docBilhete) await uploadDocumento(caso.id, docBilhete, "bilhete", nomeCompleto);
                    if (docAtraso) await uploadDocumento(caso.id, docAtraso, "comprovante_atraso", nomeCompleto);
                    if (docDespesas) await uploadDocumento(caso.id, docDespesas, "despesas_extras", nomeCompleto);
                  } catch (err) {
                    console.error("Erro ao salvar caso:", err);
                  }
                  // Segue pro checkout do Kit Juizado (Stripe ou Pix, conforme aba escolhida)
                  if (metodoPagamento === "cartao") iniciarCheckoutStripe();
                  else iniciarCheckoutPix();
                }}
              />
            )}
              </>
          </div>
        )}

        {/* RESULTADO CONTRATO */}
        {step === 99 && modo === "contrato" && resultado && (
          <div ref={resultadoContainerRef}>
            <ResultadoContrato
              resultado={resultado}
              contractType={contractType}
              unlockedAnalysis={unlockedAnalysis}
              emailUsuario={emailUsuario}
              metodoPagamento={metodoPagamento}
              setMetodoPagamento={setMetodoPagamento}
              iniciarCheckoutAnaliseStripe={iniciarCheckoutAnaliseStripe}
              iniciarCheckoutAnalisePix={iniciarCheckoutAnalisePix}
              reanaliseDe={reanaliseDe}
            />
          </div>
        )}

        {/* MODAL PIX — QR + copia-e-cola + polling do status */}
        {pixModalAberto && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Pagamento via Pix"
            style={{
              position: "fixed", inset: 0, background: "rgba(14,43,80,0.72)",
              display: "flex", alignItems: "center", justifyContent: "center",
              zIndex: 100, padding: 16,
            }}
            onClick={() => {
              // Fechar clicando fora só quando não está no meio do polling ativo — evita perder o QR por acidente
              if (pixStatus === "expirado" || pixStatus === "erro") {
                setPixModalAberto(false); setPixData(null); setPixStatus("loading");
              }
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "#fff", borderRadius: 20, padding: 24, maxWidth: 420, width: "100%",
                boxShadow: "0 20px 60px rgba(14,43,80,0.4)",
              }}
            >
              {pixStatus === "loading" && (
                <div style={{ textAlign: "center", padding: "40px 16px" }}>
                  <div style={{ fontSize: 16, color: "#0e2b50", fontWeight: 700 }}>Gerando seu Pix…</div>
                  <div style={{ fontSize: 13, color: "#6b7280", marginTop: 8 }}>Só um instante.</div>
                </div>
              )}

              {pixData && pixStatus === "aguardando" && (
                <>
                  <div style={{ textAlign: "center", marginBottom: 16 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", color: "#D4AF37", textTransform: "uppercase", marginBottom: 6 }}>Pagamento via Pix</div>
                    <div style={{ fontSize: 20, fontWeight: 800, color: "#0e2b50" }}>Escaneie o QR ou copie o código</div>
                    <div style={{ fontSize: 13, color: "#6b7280", marginTop: 6 }}>R$ {(pixData.amount / 100).toFixed(2).replace(".", ",")} · confirmação automática em segundos</div>
                  </div>

                  {/* QR image */}
                  <div style={{ display: "flex", justifyContent: "center", margin: "16px 0", padding: 12, background: "#F8F7F4", borderRadius: 12 }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={pixData.brCodeBase64.startsWith("data:") ? pixData.brCodeBase64 : `data:image/png;base64,${pixData.brCodeBase64}`}
                      alt="QR Code Pix"
                      style={{ width: 200, height: 200, imageRendering: "pixelated" }}
                    />
                  </div>

                  {/* Copia e cola */}
                  <div style={{ background: "#F8F7F4", border: "1px solid #E0DDD6", borderRadius: 10, padding: "10px 12px", marginBottom: 10 }}>
                    <div style={{ fontSize: 10, fontWeight: 600, color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.1em", marginBottom: 4 }}>Código Pix (copia e cola)</div>
                    <div style={{ fontSize: 11, fontFamily: "ui-monospace, Menlo, Consolas, monospace", color: "#374151", wordBreak: "break-all", lineHeight: 1.5, maxHeight: 60, overflow: "auto" }}>
                      {pixData.brCode}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(pixData.brCode);
                        setPixCopiado(true);
                        setTimeout(() => setPixCopiado(false), 2000);
                      } catch {
                        setError("Não foi possível copiar. Selecione o código e copie manualmente.");
                      }
                    }}
                    style={{
                      width: "100%", padding: "12px 16px", borderRadius: 40, border: "none",
                      background: pixCopiado ? "#10b981" : "#1a2340", color: "#fff",
                      fontSize: 14, fontWeight: 700, cursor: "pointer",
                    }}
                  >
                    {pixCopiado ? "✓ Copiado!" : "📋 Copiar código Pix"}
                  </button>

                  <div style={{ marginTop: 14, padding: "10px 12px", background: "#F0F4FF", border: "1px solid #C7D2FE", borderRadius: 8, fontSize: 12, color: "#3730a3", textAlign: "center", lineHeight: 1.5 }}>
                    ⏳ Aguardando confirmação do pagamento…<br />
                    <span style={{ fontSize: 11, color: "#6b7280" }}>Assim que o banco confirmar, você é redirecionado automaticamente.</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => { setPixModalAberto(false); setPixData(null); setPixStatus("loading"); }}
                    style={{ width: "100%", marginTop: 10, padding: "10px", background: "transparent", border: "none", color: "#6b7280", fontSize: 12, cursor: "pointer", textDecoration: "underline" }}
                  >
                    Cancelar e voltar
                  </button>
                </>
              )}

              {pixStatus === "pago" && (
                <div style={{ textAlign: "center", padding: "40px 16px" }}>
                  <div style={{ fontSize: 56, marginBottom: 12 }}>✅</div>
                  <div style={{ fontSize: 20, fontWeight: 800, color: "#065f46", marginBottom: 6 }}>Pagamento confirmado!</div>
                  <div style={{ fontSize: 13, color: "#6b7280" }}>Preparando seu kit…</div>
                </div>
              )}

              {pixStatus === "expirado" && (
                <div style={{ textAlign: "center", padding: "24px 16px" }}>
                  <div style={{ fontSize: 40, marginBottom: 12 }}>⏰</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: "#0e2b50", marginBottom: 6 }}>Pix expirado</div>
                  <div style={{ fontSize: 13, color: "#6b7280", marginBottom: 16 }}>Nenhuma cobrança foi feita. Gere um novo Pix pra tentar de novo.</div>
                  <button
                    type="button"
                    onClick={() => {
                      // Retry usa o mesmo produto que abriu esse modal (pacote ou análise)
                      setPixData(null);
                      setPixStatus("loading");
                      if (pixProduto === "analise") iniciarCheckoutAnalisePix();
                      else iniciarCheckoutPix();
                    }}
                    style={{ background: "#1a2340", color: "#fff", padding: "12px 24px", borderRadius: 40, border: "none", fontSize: 14, fontWeight: 700, cursor: "pointer", marginRight: 8 }}
                  >
                    Gerar novo Pix
                  </button>
                  <button
                    type="button"
                    onClick={() => { setPixModalAberto(false); setPixData(null); setPixStatus("loading"); }}
                    style={{ background: "transparent", color: "#6b7280", padding: "12px 16px", border: "none", fontSize: 13, cursor: "pointer" }}
                  >
                    Fechar
                  </button>
                </div>
              )}

              {pixStatus === "erro" && (
                <div style={{ textAlign: "center", padding: "24px 16px" }}>
                  <div style={{ fontSize: 40, marginBottom: 12 }}>⚠️</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: "#0e2b50", marginBottom: 6 }}>Falha ao gerar Pix</div>
                  <div style={{ fontSize: 13, color: "#6b7280", marginBottom: 16 }}>
                    {error || "Tente Cartão de crédito ou tente de novo em instantes."}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPixData(null);
                      setPixStatus("loading");
                      if (pixProduto === "analise") iniciarCheckoutAnalisePix();
                      else iniciarCheckoutPix();
                    }}
                    style={{ background: "#1a2340", color: "#fff", padding: "12px 24px", borderRadius: 40, border: "none", fontSize: 14, fontWeight: 700, cursor: "pointer", marginRight: 8 }}
                  >
                    Tentar de novo
                  </button>
                  <button
                    type="button"
                    onClick={() => { setPixModalAberto(false); setPixData(null); setPixStatus("loading"); }}
                    style={{ background: "transparent", color: "#6b7280", padding: "12px 16px", border: "none", fontSize: 13, cursor: "pointer" }}
                  >
                    Fechar
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

      </div>

      <style jsx global>{`
        @media (max-width: 768px) {
          .clara-mobile-fix { padding-left: 16px !important; padding-right: 16px !important; }
          .clara-mobile-fix h1 { font-size: 2.7rem !important; line-height: 0.95 !important; letter-spacing: -0.03em !important; }
          .clara-mobile-fix h2 { font-size: 2rem !important; line-height: 1.05 !important; }
          .clara-mobile-fix .mobile-action-row { flex-direction: column-reverse !important; align-items: stretch !important; gap: 12px !important; }
          .clara-mobile-fix .mobile-action-row button, .clara-mobile-fix .mobile-action-row a { width: 100% !important; justify-content: center !important; }
          .clara-mobile-fix input, .clara-mobile-fix select, .clara-mobile-fix textarea { font-size: 16px !important; min-height: 52px !important; }
          .clara-mobile-fix textarea { min-height: 180px !important; }
        }
      `}</style>
    </main>
  );
}

// ─── COMPONENTES AUXILIARES ───────────────────────────────────────────────────

function OpcaoCard({ id, icon, label, desc, selecionada, onClick, cor = "blue" }: {
  id: string; icon: string; label: string; desc?: string;
  selecionada: boolean; onClick: () => void; cor?: "blue" | "amber";
}) {
  const sel = selecionada;
  const ring = cor === "amber"
    ? (sel ? "border-[#D4AF37] bg-amber-50" : "border-slate-200 bg-white hover:border-amber-200")
    : (sel ? "border-[#0e2b50] bg-blue-50" : "border-slate-200 bg-white hover:border-blue-200");
  return (
    <button type="button" onClick={onClick}
      className={`rounded-[16px] border-2 p-3 text-left transition-all ${ring}`}>
      <div className="flex items-start gap-2">
        <span className="text-xl flex-shrink-0 mt-0.5">{icon}</span>
        <div>
          <div className={`text-sm font-semibold leading-snug ${sel ? "text-[#0e2b50]" : "text-slate-700"}`}>{label}</div>
          {desc && <div className="text-xs text-slate-500 mt-0.5 leading-snug">{desc}</div>}
        </div>
      </div>
    </button>
  );
}

function Shell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[24px] border border-slate-200 bg-white p-6 md:p-8">
      <h2 className="text-3xl font-bold text-[#0e2b50]">{title}</h2>
      {subtitle && <p className="mt-2 text-base text-slate-600">{subtitle}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}

function Nav({ nextLabel = "Continuar", onNext, onBack, disabled = false }: {
  nextLabel?: string; onNext: () => void; onBack: () => void; disabled?: boolean;
}) {
  return (
    <div className="mt-8 flex items-center justify-between mobile-action-row">
      <button type="button" onClick={onBack} className="rounded-full border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700">Voltar</button>
      <button type="button" onClick={onNext} disabled={disabled} className="rounded-full bg-[#0e2b50] px-6 py-3 text-sm font-semibold text-white disabled:opacity-50">{nextLabel}</button>
    </div>
  );
}

// ─── RESULTADO CONTRATO ───────────────────────────────────────────────────────

function ResultadoContrato({
  resultado, contractType, unlockedAnalysis,
  emailUsuario, metodoPagamento, setMetodoPagamento,
  iniciarCheckoutAnaliseStripe, iniciarCheckoutAnalisePix,
  reanaliseDe,
}: {
  resultado: ResultData;
  contractType: string;
  unlockedAnalysis: boolean;
  emailUsuario: string;
  metodoPagamento: "cartao" | "pix";
  setMetodoPagamento: (m: "cartao" | "pix") => void;
  iniciarCheckoutAnaliseStripe: () => Promise<void>;
  iniciarCheckoutAnalisePix: () => Promise<void>;
  reanaliseDe: string | null;
}) {
  // emailUsuario recebido como prop pra futuras exibições/valicação inline;
  // hoje só os handlers do pai o consomem via closure.
  void emailUsuario;
  return (
    <div className="space-y-5">
      {(() => {
        const nota = resultado.nota_geral ?? resultado.score ?? null;
        if (nota === null) return null;
        const faltam = Math.max(0, 100 - nota);
        const config = nota >= 70
          ? { ring: "#22c55e", ringLight: "#bbf7d0", bg: "from-green-50 to-white", border: "border-green-200", text: "text-green-600", badge: "bg-green-100 text-green-700", label: "Bom", emoji: "🟢", headline: "Ainda há brechas que podem te custar caro.", stat: "1 em cada 3 contratos nessa faixa gera algum tipo de disputa." }
          : nota >= 45
          ? { ring: "#f59e0b", ringLight: "#fde68a", bg: "from-amber-50 to-white", border: "border-amber-200", text: "text-amber-500", badge: "bg-amber-100 text-amber-700", label: "Precisa de atenção", emoji: "🟡", headline: "Seu contrato tem brechas que podem ser usadas contra você.", stat: "Contratos nessa faixa têm 2x mais chance de gerar cobranças inesperadas." }
          : { ring: "#ef4444", ringLight: "#fecaca", bg: "from-red-50 to-white", border: "border-red-200", text: "text-red-500", badge: "bg-red-100 text-red-700", label: "Em risco", emoji: "🔴", headline: "Esse contrato tem falhas sérias que precisam ser resolvidas antes de assinar.", stat: "Contratos com essa nota são os mais comuns em disputas jurídicas." };
        return (
          <div className={`rounded-[20px] border ${config.border} bg-gradient-to-b ${config.bg} p-6`}>
            <div className="mb-4 flex items-center justify-between">
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${config.badge}`}>{config.emoji} {config.label}</span>
              <span className="text-xs text-slate-400">Segurança contratual</span>
            </div>
            <div className="flex items-center gap-5">
              <div className="relative flex-shrink-0">
                <div className="flex h-24 w-24 items-center justify-center rounded-full border-[6px]" style={{ borderColor: config.ringLight }}>
                  <div className="absolute inset-0 rounded-full border-[6px]" style={{ borderColor: config.ring, clipPath: `inset(0 ${100 - nota}% 0 0 round 100px)` }} />
                  <div className="text-center">
                    <span className={`block text-3xl font-black leading-none ${config.text}`}>{nota}</span>
                    <span className="text-[11px] font-semibold text-slate-400">/100</span>
                  </div>
                </div>
              </div>
              <div className="flex-1">
                <p className="text-base font-bold leading-snug text-[#0e2b50]">{config.headline}</p>
                {faltam > 0 && <p className={`mt-1 text-sm font-semibold ${config.text}`}>Faltam {faltam} pontos para blindar seu contrato.</p>}
              </div>
            </div>
            <div className="mt-5">
              <div className="mb-1 flex justify-between text-xs text-slate-400"><span>Proteção atual</span><span>{nota}/100</span></div>
              <div className="relative h-3 w-full overflow-hidden rounded-full bg-slate-100">
                <div className="h-3 rounded-full transition-all duration-700" style={{ width: `${nota}%`, backgroundColor: config.ring }} />
              </div>
              <p className="mt-2 text-xs text-slate-500 italic">{config.stat}</p>
            </div>
          </div>
        );
      })()}

      {resultado.resumo && (
        <div className="rounded-[18px] border border-slate-200 bg-slate-50 p-5">
          <h3 className="text-xl font-bold text-[#0e2b50]">Resumo da leitura</h3>
          <p className="mt-2 text-base leading-7 text-slate-700">{resultado.resumo}</p>
        </div>
      )}

      {(() => {
        const pontos = [
          ...(resultado.riscos_principais || []).map((r: any) => ({ titulo: r.titulo, explicacao: r.linguagem_simples, risco: r.risco, por_que_importa: undefined as string | undefined })),
          ...(resultado.pontos_atencao || []).map((p: any) => ({ titulo: p.titulo, explicacao: p.explicacao, risco: p.risco, por_que_importa: p.por_que_importa as string | undefined })),
        ];
        if (!pontos.length) return null;
        const riscoStyle = (r?: string) => {
          const v = (r || "").toLowerCase();
          return v === "alto" ? { card: "bg-red-50 border-red-200", badge: "bg-red-100 text-red-700" }
            : v === "medio" || v === "médio" ? { card: "bg-amber-50 border-amber-200", badge: "bg-amber-100 text-amber-700" }
            : { card: "bg-slate-50 border-slate-200", badge: "bg-slate-100 text-slate-700" };
        };
        return (
          <div className="rounded-[18px] border border-slate-200 bg-white p-5">
            <h3 className="text-xl font-bold text-[#0e2b50]">Pontos de atenção</h3>
            <div className="mt-3 space-y-3">
              {pontos.slice(0, 2).map((item, idx) => {
                const s = riscoStyle(item.risco);
                return (
                  <div key={idx} className={`rounded-[14px] border p-4 ${s.card}`}>
                    <div className="flex flex-wrap items-center gap-3">
                      <h4 className="text-lg font-bold text-[#123047]">{item.titulo || `Ponto ${idx + 1}`}</h4>
                      {item.risco && <span className={`rounded-full px-3 py-1 text-xs font-semibold ${s.badge}`}>Risco {item.risco}</span>}
                    </div>
                    {item.explicacao && <p className="mt-2 text-base leading-7 text-slate-700">{item.explicacao}</p>}
                    {item.por_que_importa && (
                      <div className="mt-3 rounded-[10px] bg-white px-4 py-3">
                        <span className="text-sm font-semibold text-[#123047]">Por que importa: </span>
                        <span className="text-sm text-slate-700">{item.por_que_importa}</span>
                      </div>
                    )}
                  </div>
                );
              })}
              {pontos.length > 2 && (
                <div className="rounded-[14px] border border-dashed border-slate-300 bg-slate-50 p-4 text-center">
                  <span className="text-sm text-slate-500">🔒 + {pontos.length - 2} pontos adicionais na análise completa</span>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {Array.isArray(resultado.base_legal) && resultado.base_legal.length > 0 && (
        <div className="rounded-[18px] border border-slate-200 bg-white p-5">
          <h3 className="text-xl font-bold text-[#0e2b50]">Base legal relacionada</h3>
          <div className="mt-3 space-y-3">
            {resultado.base_legal.map((item: any, idx: number) => (
              <div key={idx} className="rounded-[14px] bg-slate-50 p-4">
                <div className="font-semibold text-[#123047]">{item.titulo}</div>
                <div className="mt-1 text-sm text-slate-700">{item.fundamento}</div>
                {item.titulo && (
                  <a href={`https://www.jusbrasil.com.br/busca?q=${encodeURIComponent(`${item.titulo} ${contractType}`)}`}
                    target="_blank" rel="noopener noreferrer"
                    className="mt-2 inline-block text-sm font-semibold text-[#2854ff] hover:underline">
                    Ver no JusBrasil →
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <LegalInsightsCard contractType={contractType} pontos={resultado.pontos_atencao} />

      {unlockedAnalysis && reanaliseDe ? (
        // Reanálise grátis — vinculada ao caso original pago
        <div id="analise-unlocked-anchor" className="rounded-[18px] border-2 border-[#6EE7B7] bg-[#F0FDF9] p-6">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xl">✓</span>
            <h3 className="text-lg font-bold text-[#065f46]">Reanálise grátis</h3>
          </div>
          <p className="text-sm text-[#065f46] leading-relaxed">
            Essa análise está vinculada ao seu caso original — nenhuma cobrança será feita.
          </p>
        </div>
      ) : unlockedAnalysis ? (
        // Análise desbloqueada após pagamento — substitui o paywall
        <div id="analise-unlocked-anchor" className="rounded-[18px] border-2 border-[#6EE7B7] bg-[#F0FDF9] p-6">
          <div className="flex items-center gap-2 mb-2">
            <span className="text-2xl">✅</span>
            <h3 className="text-lg font-bold text-[#065f46]">Análise desbloqueada</h3>
          </div>
          <p className="text-sm text-[#065f46] leading-relaxed mb-1">
            Pagamento confirmado — sua análise completa está liberada abaixo, junto com o e-mail pronto pra você negociar.
          </p>
        </div>
      ) : (
        <div className="rounded-[18px] border-2 border-[#0e2b50] bg-white p-8">
          <h3 className="text-xl font-bold text-[#0e2b50]">Você está a um clique de evitar um problema no seu contrato</h3>
          <p className="mt-1 text-sm text-slate-600">{resultado.paywall?.subtexto || "Desbloqueie a análise completa e proteja-se antes de assinar."}</p>
          <ul className="mt-4 space-y-2 text-sm text-slate-600">
            <li>• Leitura detalhada cláusula por cláusula</li>
            <li>• Recomendações práticas para negociar</li>
            <li>• E-mail pronto com cada ponto do contrato</li>
            <li>• Perguntas para revisar com advogado ou com a outra parte</li>
          </ul>

          {/* Tabs Cartão / Pix — mesma UX do card do pacote, cores adaptadas ao fundo branco */}
          <div className="mt-5 flex gap-2" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={metodoPagamento === "cartao"}
              onClick={() => setMetodoPagamento("cartao")}
              className={`flex-1 rounded-full py-2 text-sm font-semibold transition-all ${
                metodoPagamento === "cartao"
                  ? "bg-[#0e2b50]/10 text-[#0e2b50] border border-[#0e2b50]/40"
                  : "bg-transparent text-slate-500 border border-slate-200 hover:border-slate-300"
              }`}
            >
              💳 Cartão
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={metodoPagamento === "pix"}
              onClick={() => setMetodoPagamento("pix")}
              className={`flex-1 rounded-full py-2 text-sm font-semibold transition-all ${
                metodoPagamento === "pix"
                  ? "bg-[#0e2b50]/10 text-[#0e2b50] border border-[#0e2b50]/40"
                  : "bg-transparent text-slate-500 border border-slate-200 hover:border-slate-300"
              }`}
            >
              ⚡ Pix
            </button>
          </div>

          {PIX_TEMPORARIAMENTE_INDISPONIVEL && metodoPagamento === "pix" ? (
            <>
              <div className="mt-3 rounded-[14px] bg-[#FFF9ED] border border-[#fcd34d] p-4 text-center">
                <div className="text-sm font-bold text-[#92400e] mb-1">⚠ Pix temporariamente indisponível</div>
                <div className="text-xs text-[#92400e] leading-relaxed">
                  Estamos ajustando com o provedor. Enquanto isso, use <strong>Cartão de crédito</strong> na aba ao lado — funcionando normalmente.
                </div>
              </div>
              <p className="mt-3 text-center text-xs text-slate-400">Acesso imediato · Pagamento único</p>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={metodoPagamento === "cartao" ? iniciarCheckoutAnaliseStripe : iniciarCheckoutAnalisePix}
                className="mt-3 w-full rounded-full bg-[#0e2b50] py-3 text-sm font-semibold text-white">
                Desbloquear análise completa — R$9,90 →
              </button>
              <p className="mt-3 text-center text-xs text-slate-400">
                R$9,90 · acesso imediato · pagamento único
                {metodoPagamento === "pix" && <span> · confirmação em segundos</span>}
              </p>
              <DisclaimerBox variant="compra" style={{ marginTop: 8 }} />
            </>
          )}
        </div>
      )}

      {unlockedAnalysis && resultado.email_pronto && (
        <div className="rounded-[14px] bg-slate-50 p-4">
          <h4 className="text-lg font-bold text-[#123047]">E-mail pronto</h4>
          <div className="mt-3 rounded-[12px] bg-white p-4">
            <div className="text-sm text-slate-500">Assunto</div>
            <div className="mt-1 font-semibold text-[#123047]">{resultado.email_pronto.assunto}</div>
          </div>
          <div className="mt-3 rounded-[12px] bg-white p-4 text-slate-700 whitespace-pre-line">{resultado.email_pronto.corpo}</div>
        </div>
      )}

      {resultado.orientacao_final && (
        <div className="rounded-[18px] border border-slate-200 bg-[#f8fbff] p-5">
          <h3 className="text-xl font-bold text-[#0e2b50]">Orientação final</h3>
          <p className="mt-2 text-base leading-7 text-slate-700">{resultado.orientacao_final}</p>
        </div>
      )}
    </div>
  );
}

// ─── FUNÇÕES AUXILIARES ────────────────────────────────────────────────────────

function gerarResumoDireitos(tipo: TipoCaso, cia: typeof CIAS_AEREAS[0] | undefined, prodProblema?: string, prodOnde?: string, prodPrazo?: string): string {
  const ciaNome = cia?.nome || "a companhia aérea";
  switch (tipo) {
    case "voo_atrasado":
      return `Pela Resolução ANAC 400/2016, ${ciaNome} deve oferecer assistência material a partir de 1h de atraso (comunicação), alimentação a partir de 2h e acomodação + transporte a partir de 4h. Casos assim costumam resultar em reembolso das despesas comprovadas e, para atrasos acima de 4h, indenização por danos morais reconhecida pelo TJSP. Orientativo · depende do caso e do juiz.`;
    case "voo_cancelado":
      return `Pela Resolução ANAC 400/2016 (art. 21 e 25), ${ciaNome} deve oferecer reacomodação, reembolso integral ou viagem em data futura — à escolha do passageiro — além de assistência material completa. Cancelamento sem aviso prévio costuma ensejar reparação por dano moral. Orientativo · depende do caso e do juiz.`;
    case "bagagem":
      return `A Resolução ANAC 400/2016 fixa prazo de 7 dias (doméstico) ou 21 dias (internacional) para localização de bagagem extraviada. Casos assim costumam resultar em indenização pelo valor dos itens perdidos ou danificados e, em muitos casos, dano moral. Orientativo · depende do caso e do juiz.`;
    case "produto_defeito": {
      // Mesma distinção de lib/gerar-email-empresa.ts: nao_entregue/
      // diferente_anunciado são descumprimento de oferta (arts. 30/35), não
      // vício a ser reparado em 30 dias (art. 18) — citar o fundamento certo.
      if (prodProblema === "nao_entregue") {
        return `O CDC (art. 35) prevê que, se o produto não foi entregue conforme a oferta, você pode exigir o cumprimento forçado (entrega do produto), aceitar produto equivalente, ou cancelar com devolução integral do valor pago. Orientativo · depende do caso e do juiz.`;
      }
      if (prodProblema === "diferente_anunciado") {
        return `O CDC (arts. 30 e 35) prevê que a oferta/publicidade vincula o fornecedor: se o produto chegou diferente do anunciado, você pode exigir o cumprimento da oferta, aceitar produto equivalente, ou cancelar com devolução integral ou abatimento proporcional do preço. Orientativo · depende do caso e do juiz.`;
      }
      const arrependimento = prodOnde !== "loja_fisica" && prodPrazo === "ate_30d"
        ? " Se a compra foi feita há até 7 dias, você tem ainda direito de arrependimento (art. 49)."
        : "";
      return `O CDC (art. 18) prevê que, em caso de vício ou defeito de produto, a loja/fabricante tem até 30 dias para reparar, a partir da sua reclamação. Não sanado o vício nesse prazo, você pode escolher entre substituição, devolução do valor ou abatimento do preço.${arrependimento} Orientativo · depende do caso e do juiz.`;
    }
    case "cobranca_indevida":
      return `Cobrança de valor que o consumidor não deve vai contra o CDC (art. 42). Casos assim costumam resultar em devolução em dobro do valor cobrado. Se houve negativação indevida no Serasa/SPC, a Súmula 385 do STJ e a jurisprudência dominante costumam reconhecer reparação por dano moral. Orientativo · depende do caso e do juiz.`;
    case "servico_nao_entregue":
      return `Serviço pago e não entregue vai contra o CDC (art. 35). Casos assim costumam resultar em devolução integral do valor pago, mais reparação pelos danos materiais e morais comprovados. Orientativo · depende do caso e do juiz.`;
    default:
      return `O CDC prevê proteção ao consumidor em diversas situações. A Clara vai te ajudar a identificar o caminho certo para resolver seu caso.`;
  }
}

function pedidosCabiveis(tipo: TipoCaso, prodProblema?: string): string[] {
  switch (tipo) {
    case "voo_atrasado":
      return [
        "Assistência material não prestada (alimentação, hospedagem, comunicação)",
        "Reembolso de despesas comprovadas por causa do atraso",
        "Eventual dano moral, dependendo da gravidade do caso",
      ];
    case "voo_cancelado":
      return [
        "Reembolso integral do bilhete ou reacomodação em outro voo",
        "Assistência material não prestada",
        "Eventual dano moral, dependendo da gravidade do caso",
      ];
    case "bagagem":
      return [
        "Reembolso pelos itens danificados, extraviados ou faltantes",
        "Eventual dano moral, dependendo da gravidade do caso",
      ];
    case "cobranca_indevida":
      return [
        "Devolução do valor cobrado indevidamente",
        "Eventual dano moral, especialmente em caso de negativação indevida",
      ];
    case "produto_defeito":
      // "nao_entregue" é descumprimento de oferta (art. 35) — abatimento
      // proporcional não cabe aqui (não houve entrega parcial a abater).
      if (prodProblema === "nao_entregue") {
        return [
          "Entrega do produto, nos termos da oferta",
          "Produto equivalente, em substituição",
          "Cancelamento da compra com devolução integral do valor pago",
          "Eventual dano moral, dependendo do caso",
        ];
      }
      return [
        "Substituição do produto",
        "Devolução do valor pago",
        "Abatimento proporcional do preço",
        "Eventual dano moral, dependendo do caso",
      ];
    case "servico_nao_entregue":
      return [
        "Devolução do valor pago pelo serviço",
        "Eventual dano moral, dependendo do caso",
      ];
    default:
      return [
        "Reparação dos danos materiais comprovados",
        "Eventual dano moral, dependendo do caso",
      ];
  }
}
