import "./globals.css";
import type { Metadata } from "next";
import Script from "next/script";
import { AnalyticsProvider } from "@/app/components/AnalyticsProvider";
import { GOOGLE_ADS_ID } from "@/lib/analytics/gtag";

// Consent Mode v2 — o default (tudo "denied") precisa executar ANTES do
// gtag.js carregar, pra nenhuma página nunca disparar uma tag do Google
// sem esse sinal já setado. Por isso é um <script> simples no <head> (roda
// na ordem do documento), não um Script do Next com carregamento adiado —
// só o arquivo externo do gtag.js é que pode (e deve) carregar depois.
const GTAG_CONSENT_BOOTSTRAP = `
  window.dataLayer = window.dataLayer || [];
  function gtag(){ window.dataLayer.push(arguments); }
  gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'denied'
  });
  gtag('js', new Date());
  gtag('config', '${GOOGLE_ADS_ID}');
`;

export const metadata: Metadata = {
  title: "Clara Law — Inteligência para um mundo mais claro.",
  description:
    "Descubra seus direitos como consumidor e saiba o que fazer — sem advogado, sem juridiquês. A Clara te guia do início ao fim.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Raleway:wght@300;400;600;700&family=Montserrat:wght@300;400;500&display=swap"
          rel="stylesheet"
        />
        <script dangerouslySetInnerHTML={{ __html: GTAG_CONSENT_BOOTSTRAP }} />
        <Script src={`https://www.googletagmanager.com/gtag/js?id=${GOOGLE_ADS_ID}`} strategy="afterInteractive" />
      </head>
      <body>
        <AnalyticsProvider>{children}</AnalyticsProvider>
      </body>
    </html>
  );
}
