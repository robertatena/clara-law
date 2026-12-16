-- Clara Law — escada de resolução (dia 3 / dia 10), parte 2: limpeza.
--
-- Rodar SÓ DEPOIS que o enviar-v2 estiver de fato mergeado e em produção
-- (main) — ou seja, só depois que main parar de escrever em
-- leads.lembrete_enviado_em (o cron antigo já não existe mais no código).
--
-- Até esse momento, main continua escrevendo só na coluna antiga enquanto
-- o enviar-v2 (Preview) já escreve na nova — por isso este script repete a
-- cópia abaixo antes de descartar lembrete_enviado_em, pra não perder o que
-- foi gravado nesse meio-tempo.

UPDATE leads
SET dia10_enviado_em = lembrete_enviado_em
WHERE lembrete_enviado_em IS NOT NULL
  AND dia10_enviado_em IS NULL;

DROP INDEX IF EXISTS idx_leads_lembrete_pendente;

ALTER TABLE leads DROP COLUMN IF EXISTS lembrete_enviado_em;
