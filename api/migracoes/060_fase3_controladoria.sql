-- Fase 3 (Controladoria Jurídica - Agenda Inteligente e Integração Externa):
--   • Conexões opcionais com Google Agenda e Outlook (OAuth ou feed iCal assinado);
--   • Mapeamento de eventos externos para prevenir duplicidades e respeitar fuso/sigilo.

CREATE TABLE IF NOT EXISTS agenda_conexoes (
  id                    serial PRIMARY KEY,
  conta_id              integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id            integer NOT NULL,
  provedor              text NOT NULL CHECK (provedor IN ('google', 'outlook')),
  modo_autenticacao     text NOT NULL DEFAULT 'ical' CHECK (modo_autenticacao IN ('oauth', 'ical')),
  email_externo         text,
  calendario_id         text NOT NULL DEFAULT 'primary',
  fuso                  text NOT NULL DEFAULT 'America/Sao_Paulo',
  ocultar_sigilo        boolean NOT NULL DEFAULT true,
  incluir_prazos        boolean NOT NULL DEFAULT true,
  incluir_audiencias    boolean NOT NULL DEFAULT true,
  incluir_tarefas       boolean NOT NULL DEFAULT false,
  token_cifrado         text,
  refresh_token_cifrado text,
  expira_em             timestamptz,
  ical_token            text NOT NULL,
  ultima_sincronizacao  timestamptz,
  ultimo_erro           text,
  ativo                 boolean NOT NULL DEFAULT true,
  criado_em             timestamptz NOT NULL DEFAULT now(),
  atualizado_em         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS agenda_conexoes_ical_token_idx ON agenda_conexoes (ical_token);
CREATE INDEX IF NOT EXISTS agenda_conexoes_conta_usuario_idx ON agenda_conexoes (conta_id, usuario_id, ativo);

ALTER TABLE agenda_conexoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE agenda_conexoes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON agenda_conexoes;
CREATE POLICY isolamento ON agenda_conexoes
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());

CREATE TABLE IF NOT EXISTS agenda_eventos_externos (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conexao_id      integer NOT NULL REFERENCES agenda_conexoes(id) ON DELETE CASCADE,
  entidade_tipo   text NOT NULL CHECK (entidade_tipo IN ('compromisso', 'prazo', 'prazo_interno', 'tarefa')),
  entidade_id     integer NOT NULL,
  uid_externo     text NOT NULL,
  hash_conteudo   text NOT NULL,
  sincronizado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conexao_id, entidade_tipo, entidade_id)
);
CREATE INDEX IF NOT EXISTS agenda_eventos_externos_uid_idx ON agenda_eventos_externos (conexao_id, uid_externo);

ALTER TABLE agenda_eventos_externos ENABLE ROW LEVEL SECURITY;
ALTER TABLE agenda_eventos_externos FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON agenda_eventos_externos;
CREATE POLICY isolamento ON agenda_eventos_externos
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());
