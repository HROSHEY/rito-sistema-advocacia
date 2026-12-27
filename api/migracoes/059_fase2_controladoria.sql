-- Fase 2 (Controladoria Jurídica - Operação de Equipe e Automação):
--   • Férias, ausências e substituições com transferência de atividades;
--   • Modelos de tarefas por ato processual (workflows) com trava anti-duplicação;
--   • Ocorrências processuais formais (suspensão, indisponibilidade, republicação, Domicílio Judicial, devolução).

-- ---------- 1. Férias, ausências e substituições ----------
CREATE TABLE IF NOT EXISTS equipe_ausencias (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id    integer NOT NULL,
  substituto_id integer,
  tipo          text NOT NULL DEFAULT 'ferias' CHECK (tipo IN ('ferias', 'licenca', 'folga', 'afastamento')),
  inicio        date NOT NULL,
  fim           date NOT NULL,
  motivo        text,
  criado_por    integer,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  CHECK (fim >= inicio),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, substituto_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (substituto_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX IF NOT EXISTS equipe_ausencias_periodo_idx ON equipe_ausencias (conta_id, usuario_id, inicio, fim);

ALTER TABLE equipe_ausencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE equipe_ausencias FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON equipe_ausencias;
CREATE POLICY isolamento ON equipe_ausencias
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());

-- ---------- 2. Modelos de tarefas por ato processual ----------
CREATE TABLE IF NOT EXISTS modelos_atos (
  id         serial PRIMARY KEY,
  conta_id   integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome       text NOT NULL,
  ato_chave  text NOT NULL,
  descricao  text,
  ativo      boolean NOT NULL DEFAULT true,
  itens      jsonb NOT NULL DEFAULT '[]'::jsonb,
  criado_por integer,
  criado_em  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX IF NOT EXISTS modelos_atos_conta_idx ON modelos_atos (conta_id, ativo, ato_chave);

ALTER TABLE modelos_atos ENABLE ROW LEVEL SECURITY;
ALTER TABLE modelos_atos FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON modelos_atos;
CREATE POLICY isolamento ON modelos_atos
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());

CREATE TABLE IF NOT EXISTS modelos_atos_aplicacoes (
  id                 serial PRIMARY KEY,
  conta_id           integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  modelo_id          integer NOT NULL REFERENCES modelos_atos(id) ON DELETE CASCADE,
  processo_id        integer,
  intimacao_id       integer,
  chave_idempotencia text NOT NULL,
  aplicado_por       integer,
  criado_em          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, chave_idempotencia),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, intimacao_id) REFERENCES intimacoes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, aplicado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (aplicado_por)
);

ALTER TABLE modelos_atos_aplicacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE modelos_atos_aplicacoes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON modelos_atos_aplicacoes;
CREATE POLICY isolamento ON modelos_atos_aplicacoes
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());

ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS modelo_aplicacao_id integer REFERENCES modelos_atos_aplicacoes(id) ON DELETE SET NULL;

-- ---------- 3. Ocorrências processuais ----------
CREATE TABLE IF NOT EXISTS processo_ocorrencias (
  id                 serial PRIMARY KEY,
  conta_id           integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id        integer NOT NULL,
  prazo_id           integer,
  tipo               text NOT NULL CHECK (tipo IN ('suspensao', 'indisponibilidade_sistema', 'republicacao', 'domicilio_eletronico', 'devolucao_prazo', 'outro')),
  data_ocorrencia    date NOT NULL,
  novo_termo_inicial date,
  motivo             text NOT NULL,
  documento_nome     text,
  documento_mime     text,
  documento_bytes    bytea,
  criado_por         integer,
  criado_em          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, prazo_id) REFERENCES prazos (conta_id, id) ON DELETE SET NULL (prazo_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX IF NOT EXISTS processo_ocorrencias_proc_idx ON processo_ocorrencias (conta_id, processo_id, data_ocorrencia DESC);

ALTER TABLE processo_ocorrencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE processo_ocorrencias FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON processo_ocorrencias;
CREATE POLICY isolamento ON processo_ocorrencias
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());
