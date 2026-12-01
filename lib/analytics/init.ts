// Inicialização do PostHog — roda no escopo do módulo (não num useEffect).
//
// Bug real encontrado: app/page.tsx disparava landing_view num useEffect no
// mount do Home, que é FILHO de AnalyticsProvider na árvore. Effects de
// componente filho rodam antes dos do pai no React, então landing_view
// tentava capturar ANTES do PostHog ter sido inicializado/ter restaurado o
// opt-in — sempre descartado, mesmo pra quem já tinha consentido numa visita
// anterior. Rodar a inicialização aqui, no carregamento do módulo (que
// acontece antes de qualquer commit/efeito do React), elimina essa corrida.
import posthog from "posthog-js";
import { capturarUtmDaUrl } from "./utm";

let inicializado = false;

export function initAnalytics(): void {
  if (inicializado) return;
  if (typeof window === "undefined") return;
  inicializado = true;

  capturarUtmDaUrl();

  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;
  if (!key || !host) return;

  posthog.init(key, {
    api_host: host,
    // Antes do consentimento (ou se a pessoa recusar), cookieless_mode:
    // "on_reject" faz o PostHog capturar mesmo assim, só que sem gravar
    // nada identificável no navegador (sem cookie/localStorage de
    // identidade — o id anônimo é gerado no servidor). Isso é o que resolve
    // o problema de medição: antes, a gente mesmo bloqueava a captura
    // inteira até o aceite (só 13 de 57 cliques do Ads apareciam no
    // PostHog). Depois do opt_in_capturing(), sai do modo cookieless e usa
    // a persistência normal (localStorage+cookie) com identidade estável.
    // Exige "Cookieless Server Hash Mode" habilitado no projeto do PostHog
    // (o hash do id anônimo é computado no servidor, não no cliente).
    cookieless_mode: "on_reject",
    persistence: "localStorage+cookie",
    autocapture: false,
    capture_pageview: false,
    opt_out_capturing_by_default: true,
  });

  // Nosso próprio flag de UI (clara_consent_analytics) é a fonte da verdade
  // pra decidir se mostra o banner de novo; replica a escolha no estado
  // interno do PostHog pra nunca divergir entre os dois.
  try {
    const escolha = localStorage.getItem("clara_consent_analytics");
    if (escolha === "granted") posthog.opt_in_capturing();
    else if (escolha === "denied") posthog.opt_out_capturing();
  } catch {
    // localStorage indisponível — segue no estado padrão (cookieless)
  }
}

initAnalytics();
