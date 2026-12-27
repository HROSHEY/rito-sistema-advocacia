-- Fase 4 (Controladoria Jurídica - Contingências CPC 25, Acordos e Relatórios Externos):
--   • Ficha financeira e de risco (CPC 25) separada do cadastro processual, com histórico imutável;
--   • Gestão de acordos, propostas/contrapropostas, alçadas, parcelas e obrigações não financeiras;
--   • Histórico de emissões de relatórios externos para clientes e auditorias.

CREATE TABLE IF NOT EXISTS processo_contingencias (
  id                          serial PRIMARY KEY,
  conta_id                    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id                 integer NOT NULL REFERENCES processos(id) ON DELETE CASCADE,
  risco                       text NOT NULL DEFAULT 'possivel' CHECK (risco IN ('remota', 'possivel', 'provavel')),
  valor_atualizado_centavos   bigint NOT NULL DEFAULT 0,
  exposicao_centavos          bigint NOT NULL DEFAULT 0,
  provisao_centavos           bigint NOT NULL DEFAULT 0,
  condenacao_centavos         bigint NOT NULL DEFAULT 0,
  depositos_centavos          bigint NOT NULL DEFAULT 0,
  tipo_garantia               text,
  estimativa_acordo_centavos  bigint NOT NULL DEFAULT 0,
  carteira                    text,
  area                        text,
  fase                        text,
  objeto                      text,
  perspectiva_encerramento    text,
  data_base                   date NOT NULL DEFAULT CURRENT_DATE,
  ciclo_reavaliacao           text NOT NULL DEFAULT 'trimestral' CHECK (ciclo_reavaliacao IN ('nenhum', 'mensal', 'trimestral', 'semestral')),
  proxima_reavaliacao         date,
  justificativa               text,
  avaliado_por                integer,
  avaliado_em                 timestamptz NOT NULL DEFAULT now(),
  criado_em                   timestamptz NOT NULL DEFAULT now(),
  atualizado_em               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, processo_id)
);
CREATE INDEX IF NOT EXISTS processo_contingencias_conta_risco_idx ON processo_contingencias (conta_id, risco, data_base);

ALTER TABLE processo_contingencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE processo_contingencias FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON processo_contingencias;
CREATE POLICY isolamento ON processo_contingencias
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());

CREATE TABLE IF NOT EXISTS processo_contingencia_historico (
  id                            serial PRIMARY KEY,
  conta_id                      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  contingencia_id               integer NOT NULL REFERENCES processo_contingencias(id) ON DELETE CASCADE,
  processo_id                   integer NOT NULL REFERENCES processos(id) ON DELETE CASCADE,
  risco_anterior                text,
  risco_novo                    text NOT NULL,
  exposicao_anterior_centavos   bigint,
  exposicao_nova_centavos       bigint NOT NULL,
  provisao_anterior_centavos    bigint,
  provisao_nova_centavos        bigint NOT NULL,
  motivo                        text NOT NULL,
  gatilho                       text NOT NULL DEFAULT 'manual',
  usuario_id                    integer,
  criado_em                     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS processo_contingencia_hist_proc_idx ON processo_contingencia_historico (conta_id, processo_id, criado_em DESC);

ALTER TABLE processo_contingencia_historico ENABLE ROW LEVEL SECURITY;
ALTER TABLE processo_contingencia_historico FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON processo_contingencia_historico;
CREATE POLICY isolamento ON processo_contingencia_historico
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());

CREATE TABLE IF NOT EXISTS acordos (
  id                            serial PRIMARY KEY,
  conta_id                      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id                   integer NOT NULL REFERENCES processos(id) ON DELETE CASCADE,
  cliente_id                    integer REFERENCES clientes(id) ON DELETE SET NULL,
  titulo                        text NOT NULL,
  parte_contraria               text,
  status                        text NOT NULL DEFAULT 'em_negociacao' CHECK (status IN ('em_negociacao', 'aguardando_aprovacao', 'aprovado', 'em_cumprimento', 'cumprido', 'descumprido', 'cancelado')),
  valor_proposto_centavos       bigint NOT NULL DEFAULT 0,
  valor_final_centavos          bigint NOT NULL DEFAULT 0,
  alcada_aprovacao_centavos     bigint,
  aprovado_por                  integer,
  aprovado_em                   timestamptz,
  observacoes                   text,
  encerrar_processo_ao_cumprir  boolean NOT NULL DEFAULT false,
  responsavel_id                integer,
  criado_por                    integer,
  criado_em                     timestamptz NOT NULL DEFAULT now(),
  atualizado_em                 timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS acordos_conta_status_idx ON acordos (conta_id, status, processo_id);

ALTER TABLE acordos ENABLE ROW LEVEL SECURITY;
ALTER TABLE acordos FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON acordos;
CREATE POLICY isolamento ON acordos
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());

CREATE TABLE IF NOT EXISTS acordo_propostas (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  acordo_id      integer NOT NULL REFERENCES acordos(id) ON DELETE CASCADE,
  tipo           text NOT NULL CHECK (tipo IN ('proposta', 'contraproposta', 'aprovacao', 'rejeicao')),
  origem         text NOT NULL DEFAULT 'escritorio' CHECK (origem IN ('escritorio', 'cliente', 'parte_contraria')),
  valor_centavos bigint NOT NULL DEFAULT 0,
  condicoes      text,
  autor_id       integer,
  criado_em      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS acordo_propostas_acordo_idx ON acordo_propostas (conta_id, acordo_id, criado_em DESC);

ALTER TABLE acordo_propostas ENABLE ROW LEVEL SECURITY;
ALTER TABLE acordo_propostas FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON acordo_propostas;
CREATE POLICY isolamento ON acordo_propostas
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());

CREATE TABLE IF NOT EXISTS acordo_parcelas (
  id               serial PRIMARY KEY,
  conta_id         integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  acordo_id        integer NOT NULL REFERENCES acordos(id) ON DELETE CASCADE,
  numero           integer NOT NULL,
  vencimento       date NOT NULL,
  valor_centavos   bigint NOT NULL DEFAULT 0,
  status           text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'pago', 'atrasado', 'cancelado')),
  pago_em          date,
  comprovante_nome text,
  comprovante_url  text,
  observacoes      text,
  criado_em        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS acordo_parcelas_venc_idx ON acordo_parcelas (conta_id, status, vencimento);

ALTER TABLE acordo_parcelas ENABLE ROW LEVEL SECURITY;
ALTER TABLE acordo_parcelas FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON acordo_parcelas;
CREATE POLICY isolamento ON acordo_parcelas
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());

CREATE TABLE IF NOT EXISTS acordo_obrigacoes (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  acordo_id      integer NOT NULL REFERENCES acordos(id) ON DELETE CASCADE,
  descricao      text NOT NULL,
  prazo          date,
  responsavel_id integer,
  status         text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'cumprida', 'descumprida')),
  cumprida_em    timestamptz,
  observacoes    text,
  criado_em      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS acordo_obrigacoes_acordo_idx ON acordo_obrigacoes (conta_id, acordo_id, status);

ALTER TABLE acordo_obrigacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE acordo_obrigacoes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON acordo_obrigacoes;
CREATE POLICY isolamento ON acordo_obrigacoes
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());

CREATE TABLE IF NOT EXISTS relatorios_externos_emissoes (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  titulo          text NOT NULL,
  formato         text NOT NULL CHECK (formato IN ('xlsx', 'pdf')),
  cliente_id      integer REFERENCES clientes(id) ON DELETE SET NULL,
  carteira        text,
  data_base       date NOT NULL DEFAULT CURRENT_DATE,
  colunas         jsonb NOT NULL DEFAULT '[]'::jsonb,
  filtros         jsonb NOT NULL DEFAULT '{}'::jsonb,
  ocultar_sigilo  boolean NOT NULL DEFAULT true,
  total_processos integer NOT NULL DEFAULT 0,
  emitido_por     integer,
  criado_em       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS relatorios_ext_conta_idx ON relatorios_externos_emissoes (conta_id, criado_em DESC);

ALTER TABLE relatorios_externos_emissoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE relatorios_externos_emissoes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON relatorios_externos_emissoes;
CREATE POLICY isolamento ON relatorios_externos_emissoes
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());
