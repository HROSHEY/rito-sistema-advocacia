-- Fase 5: Blindagem jurídica da calculadora, memória de cálculo, versionamento de regras,
-- locking otimista, auditoria retroativa e invalidação de conferência por alteração de parâmetros.

CREATE TABLE IF NOT EXISTS prazos_regras_versoes (
  versao     text PRIMARY KEY,
  titulo     text NOT NULL,
  descricao  text,
  vigente    boolean NOT NULL DEFAULT true,
  criado_em  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO prazos_regras_versoes (versao, titulo, descricao, vigente)
VALUES (
  'CPC-2015-v1',
  'CPC/2015 (arts. 219, 220 e 224) + Res. CNJ 244/2016',
  'Contagem em dias úteis (exclui início, inclui vencimento), suspensão de 20/12 a 20/01 (art. 220 CPC), calendário forense do tribunal e comarca quando cadastrados.',
  true
)
ON CONFLICT (versao) DO NOTHING;

ALTER TABLE prazos
  ADD COLUMN IF NOT EXISTS comarca text,
  ADD COLUMN IF NOT EXISTS regra_versao text NOT NULL DEFAULT 'CPC-2015-v1',
  ADD COLUMN IF NOT EXISTS calendario_origem jsonb,
  ADD COLUMN IF NOT EXISTS memoria_calculo jsonb,
  ADD COLUMN IF NOT EXISTS parametros_calculo jsonb,
  ADD COLUMN IF NOT EXISTS versao integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS auditoria_retroativa_status text,
  ADD COLUMN IF NOT EXISTS auditoria_retroativa_vencimento date,
  ADD COLUMN IF NOT EXISTS auditoria_retroativa_em timestamptz,
  ADD COLUMN IF NOT EXISTS auditoria_retroativa_por integer;

ALTER TABLE prazos DROP CONSTRAINT IF EXISTS prazos_auditoria_retroativa_status_check;
ALTER TABLE prazos ADD CONSTRAINT prazos_auditoria_retroativa_status_check
  CHECK (auditoria_retroativa_status IS NULL OR auditoria_retroativa_status IN ('pendente', 'confirmado', 'ajustado', 'ignorado'));

ALTER TABLE prazos_historico
  ADD COLUMN IF NOT EXISTS parametros_antes jsonb,
  ADD COLUMN IF NOT EXISTS parametros_depois jsonb;

ALTER TABLE prazos_conferencias DROP CONSTRAINT IF EXISTS prazos_conferencias_acao_check;
ALTER TABLE prazos_conferencias ADD CONSTRAINT prazos_conferencias_acao_check
  CHECK (acao IN ('conferido', 'alterado', 'rejeitado', 'excecao_etapa', 'invalidacao_parametros'));
