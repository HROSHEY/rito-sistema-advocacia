-- Fase 1 (Controladoria Jurídica):
--   • Prazos: prazo interno de segurança, prioridade, observações, alertas, etapa de cumprimento,
--     dupla conferência, protocolo/comprovante manual e baixa justificada;
--   • Tarefas e Compromissos: vínculo com intimação de origem, prioridade, prazo interno e alertas;
--   • Intimações: marcação de tratamento (ciência simples ou atividades) e reabertura auditável;
--   • Auditoria: campo motivo;
--   • Usuários: autenticação em dois fatores (TOTP).

-- ---------- 1. Prazos ----------
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS prazo_interno date;
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS prioridade text NOT NULL DEFAULT 'normal';
ALTER TABLE prazos DROP CONSTRAINT IF EXISTS prazos_prioridade_check;
ALTER TABLE prazos ADD CONSTRAINT prazos_prioridade_check CHECK (prioridade IN ('normal', 'alta', 'urgente'));
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS observacoes text;
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS alertas_dias integer[] NOT NULL DEFAULT '{3,1,0}';

ALTER TABLE prazos ADD COLUMN IF NOT EXISTS etapa text NOT NULL DEFAULT 'cadastrado';
ALTER TABLE prazos DROP CONSTRAINT IF EXISTS prazos_etapa_check;
ALTER TABLE prazos ADD CONSTRAINT prazos_etapa_check
  CHECK (etapa IN ('cadastrado', 'distribuido', 'em_elaboracao', 'aguardando_revisao', 'aprovado', 'protocolado', 'cumprido'));

ALTER TABLE prazos ADD COLUMN IF NOT EXISTS conferido_por integer;
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS conferido_em timestamptz;
ALTER TABLE prazos DROP CONSTRAINT IF EXISTS prazos_conferido_por_fk;
ALTER TABLE prazos ADD CONSTRAINT prazos_conferido_por_fk
  FOREIGN KEY (conta_id, conferido_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (conferido_por);

ALTER TABLE prazos ADD COLUMN IF NOT EXISTS protocolo_numero text;
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS protocolado_em timestamptz;
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS protocolado_por integer;
ALTER TABLE prazos DROP CONSTRAINT IF EXISTS prazos_protocolado_por_fk;
ALTER TABLE prazos ADD CONSTRAINT prazos_protocolado_por_fk
  FOREIGN KEY (conta_id, protocolado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (protocolado_por);
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS comprovante_nome text;
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS comprovante_mime text;
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS comprovante_bytes bytea;

ALTER TABLE prazos ADD COLUMN IF NOT EXISTS tipo_baixa text;
ALTER TABLE prazos DROP CONSTRAINT IF EXISTS prazos_tipo_baixa_check;
ALTER TABLE prazos ADD CONSTRAINT prazos_tipo_baixa_check
  CHECK (tipo_baixa IS NULL OR tipo_baixa IN ('protocolo', 'dispensa', 'cancelado', 'perda_objeto', 'outro'));
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS motivo_baixa text;

ALTER TABLE prazos DROP CONSTRAINT IF EXISTS prazos_situacao_check;
ALTER TABLE prazos ADD CONSTRAINT prazos_situacao_check
  CHECK (situacao IN ('aberto', 'cumprido', 'perdido', 'dispensado', 'cancelado'));

CREATE INDEX IF NOT EXISTS prazos_conferencia_idx ON prazos (conta_id, situacao, conferido_em)
  WHERE situacao = 'aberto' AND conferido_em IS NULL;

-- Histórico da dupla conferência
CREATE TABLE IF NOT EXISTS prazos_conferencias (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  prazo_id    integer NOT NULL,
  usuario_id  integer,
  acao        text NOT NULL CHECK (acao IN ('conferido', 'alterado', 'rejeitado')),
  antes       jsonb,
  depois      jsonb,
  motivo      text,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, prazo_id) REFERENCES prazos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
CREATE INDEX IF NOT EXISTS prazos_conferencias_prazo_idx ON prazos_conferencias (conta_id, prazo_id, criado_em DESC);

ALTER TABLE prazos_conferencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE prazos_conferencias FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON prazos_conferencias;
CREATE POLICY isolamento ON prazos_conferencias
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());

-- ---------- 2. Tarefas ----------
ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS intimacao_id integer;
ALTER TABLE tarefas DROP CONSTRAINT IF EXISTS tarefas_intimacao_fk;
ALTER TABLE tarefas ADD CONSTRAINT tarefas_intimacao_fk
  FOREIGN KEY (conta_id, intimacao_id) REFERENCES intimacoes (conta_id, id) ON DELETE SET NULL (intimacao_id);
ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS prazo_interno date;
ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS prioridade text NOT NULL DEFAULT 'normal';
ALTER TABLE tarefas DROP CONSTRAINT IF EXISTS tarefas_prioridade_check;
ALTER TABLE tarefas ADD CONSTRAINT tarefas_prioridade_check CHECK (prioridade IN ('normal', 'alta', 'urgente'));
ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS alertas_dias integer[] NOT NULL DEFAULT '{3,1,0}';
ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS observacoes text;
CREATE INDEX IF NOT EXISTS tarefas_intimacao_idx ON tarefas (conta_id, intimacao_id) WHERE intimacao_id IS NOT NULL;

-- ---------- 3. Compromissos ----------
ALTER TABLE compromissos ADD COLUMN IF NOT EXISTS intimacao_id integer;
ALTER TABLE compromissos DROP CONSTRAINT IF EXISTS compromissos_intimacao_fk;
ALTER TABLE compromissos ADD CONSTRAINT compromissos_intimacao_fk
  FOREIGN KEY (conta_id, intimacao_id) REFERENCES intimacoes (conta_id, id) ON DELETE SET NULL (intimacao_id);
ALTER TABLE compromissos ADD COLUMN IF NOT EXISTS prioridade text NOT NULL DEFAULT 'normal';
ALTER TABLE compromissos DROP CONSTRAINT IF EXISTS compromissos_prioridade_check;
ALTER TABLE compromissos ADD CONSTRAINT compromissos_prioridade_check CHECK (prioridade IN ('normal', 'alta', 'urgente'));
ALTER TABLE compromissos ADD COLUMN IF NOT EXISTS alertas_dias integer[] NOT NULL DEFAULT '{3,1,0}';
CREATE INDEX IF NOT EXISTS compromissos_intimacao_idx ON compromissos (conta_id, intimacao_id) WHERE intimacao_id IS NOT NULL;

-- ---------- 4. Intimações (tratamento e ciência) ----------
ALTER TABLE intimacoes ADD COLUMN IF NOT EXISTS tratada_em timestamptz;
ALTER TABLE intimacoes ADD COLUMN IF NOT EXISTS tratada_por integer;
ALTER TABLE intimacoes ADD COLUMN IF NOT EXISTS tratamento_tipo text;
ALTER TABLE intimacoes DROP CONSTRAINT IF EXISTS intimacoes_tratamento_tipo_check;
ALTER TABLE intimacoes ADD CONSTRAINT intimacoes_tratamento_tipo_check
  CHECK (tratamento_tipo IS NULL OR tratamento_tipo IN ('ciencia_simples', 'atividades'));
ALTER TABLE intimacoes DROP CONSTRAINT IF EXISTS intimacoes_tratada_por_fk;
ALTER TABLE intimacoes ADD CONSTRAINT intimacoes_tratada_por_fk
  FOREIGN KEY (conta_id, tratada_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (tratada_por);

-- ---------- 5. Auditoria e 2FA ----------
ALTER TABLE auditoria ADD COLUMN IF NOT EXISTS motivo text;

ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS totp_segredo text;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS totp_ativo boolean NOT NULL DEFAULT false;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS totp_ativado_em timestamptz;
