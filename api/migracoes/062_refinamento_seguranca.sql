-- Migração 062: Refinamento e Segurança Operacional
-- 1. Justificativa de termo inicial em republicações na tabela prazos
-- 2. Fluxo de aprovação prévia para recálculo de prazos em ocorrências processuais

ALTER TABLE prazos
  ADD COLUMN IF NOT EXISTS justificativa_termo_inicial text;

ALTER TABLE processo_ocorrencias
  ADD COLUMN IF NOT EXISTS recalculo_status text NOT NULL DEFAULT 'nao_aplicavel'
    CHECK (recalculo_status IN ('nao_aplicavel', 'pendente_aprovacao', 'aprovado', 'rejeitado')),
  ADD COLUMN IF NOT EXISTS vencimento_anterior date,
  ADD COLUMN IF NOT EXISTS vencimento_sugerido date,
  ADD COLUMN IF NOT EXISTS validado_por integer REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS validado_em timestamptz,
  ADD COLUMN IF NOT EXISTS validacao_motivo text;

CREATE INDEX IF NOT EXISTS idx_ocorrencias_recalculo_pendente
  ON processo_ocorrencias (conta_id, recalculo_status)
  WHERE recalculo_status = 'pendente_aprovacao';
