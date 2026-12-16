// Área logada (login, histórico de casos, chat, reanálise vinculada, magic
// link no e-mail) depende do Supabase, que foi pausado por decisão de custo
// — não tinha retorno financeiro suficiente pra justificar.
//
// Desligado até decidirmos reativar (ex: quando o volume de clientes
// justificar). O pipeline de pagamento (Stripe/Pix) e o envio do kit por
// e-mail não dependem disso e continuam funcionando normalmente.
export const AREA_LOGADA_ATIVA = false;

// Decisão jurídica de 2026-12-09: o Kit Juizado (R$49,90) não pode ser
// vendido nem anunciado até definirmos o modelo (risco OAB/TRF-2). Controlado
// por env var (não hardcoded) pra poder ligar/desligar sem novo deploy —
// default desligado em todo ambiente que não setar a variável como "true".
// Enquanto desligado: todo CTA de compra do Kit (cards de /enviar e
// /meu-caso, e-mail de lembrete do dia 10) deve mostrar os próximos passos
// grátis da escada no lugar (notificação, Consumidor.gov.br, Procon/Reclame
// Aqui), e /api/checkout e /api/pix/create recusam produto "pacote" mesmo
// que alguém chame a API direto. Nunca apagar o código do Kit — só escondê-lo.
// A Análise de Contrato (R$9,90) não é afetada por essa flag.
export const KIT_ENABLED = process.env.NEXT_PUBLIC_KIT_ENABLED === "true";
