-- Clara Law — escada de resolução (dia 3 / dia 10), parte 1: não-destrutiva.
-- Rodar AGORA no SQL Editor do Supabase.
--
-- O Supabase é compartilhado entre Preview e Produção. Até o enviar-v2 ser
-- mergeado em main (previsto 11/12), a main continua rodando o cron antigo
-- de dia 10, que só conhece leads.lembrete_enviado_em — por isso este script
-- NUNCA renomeia ou remove essa coluna, só adiciona o que falta ao lado dela.
-- Idempotente: pode rodar de novo sem quebrar.
--
-- Depois que o enviar-v2 estiver de fato em produção, rode
-- leads-escada-cleanup.sql pra aposentar lembrete_enviado_em.

ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS dia10_enviado_em      TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS descricao_caso        TEXT,
  ADD COLUMN IF NOT EXISTS status                TEXT,
  ADD COLUMN IF NOT EXISTS status_atualizado_em  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dia3_enviado_em        TIMESTAMPTZ;

-- Copia o que o cron antigo (main) já gravou em lembrete_enviado_em pra
-- dentro da coluna nova — sem isso, o cron do enviar-v2 (rodando no Preview,
-- no mesmo banco) mandaria o lembrete de novo pra quem já recebeu. O WHERE
-- dia10_enviado_em IS NULL evita sobrescrever algo que o próprio enviar-v2
-- já tenha gravado depois desta cópia.
UPDATE leads
SET dia10_enviado_em = lembrete_enviado_em
WHERE lembrete_enviado_em IS NOT NULL
  AND dia10_enviado_em IS NULL;

-- ADD CONSTRAINT não tem IF NOT EXISTS — o DO $$ abaixo faz o mesmo papel,
-- pra o script poder rodar de novo sem dar "constraint already exists".
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'leads_status_valido'
  ) THEN
    ALTER TABLE leads
      ADD CONSTRAINT leads_status_valido CHECK (status IS NULL OR status IN ('resolvido', 'nao_resolvido'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_leads_dia10_pendente
  ON leads (created_at)
  WHERE quer_lembrete = TRUE AND dia10_enviado_em IS NULL AND descadastrado_em IS NULL;

CREATE INDEX IF NOT EXISTS idx_leads_dia3_pendente
  ON leads (created_at)
  WHERE quer_lembrete = TRUE AND dia3_enviado_em IS NULL AND descadastrado_em IS NULL;
