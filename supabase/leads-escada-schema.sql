ALTER TABLE leads RENAME COLUMN lembrete_enviado_em TO dia10_enviado_em;
ALTER INDEX IF EXISTS idx_leads_lembrete_pendente RENAME TO idx_leads_dia10_pendente;

ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS descricao_caso       TEXT,
  ADD COLUMN IF NOT EXISTS status               TEXT,
  ADD COLUMN IF NOT EXISTS status_atualizado_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dia3_enviado_em       TIMESTAMPTZ;

ALTER TABLE leads
  ADD CONSTRAINT leads_status_valido CHECK (status IS NULL OR status IN ('resolvido', 'nao_resolvido'));

CREATE INDEX IF NOT EXISTS idx_leads_dia3_pendente
  ON leads (created_at)
  WHERE quer_lembrete = TRUE AND dia3_enviado_em IS NULL AND descadastrado_em IS NULL;
