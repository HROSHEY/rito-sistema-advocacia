// Cliente da agenda (compromissos com lembrete pelo WhatsApp) e das tarefas da equipe.
// Rotas: api/src/secretaria.js (compromissos) e api/src/rotas-escritorio.js (tarefas).
import { api } from './api';

// ---------------------------------------------------------------- compromissos
export type TipoCompromisso = 'atendimento' | 'audiencia' | 'pericia' | 'outro';
export type ModalidadeCompromisso = 'presencial' | 'online' | 'telefone';
export type SituacaoCompromisso = 'agendado' | 'confirmado' | 'remarcar' | 'cancelado' | 'realizado';
export type AcaoCompromisso = 'confirmar' | 'cancelar' | 'realizado' | 'reabrir';

export interface Compromisso {
  id: number;
  tipo: TipoCompromisso;
  titulo: string | null;
  cliente_id: number;
  processo_id: number | null;
  intimacao_id?: number | null;
  responsavel_id: number | null;
  prioridade?: 'normal' | 'alta' | 'urgente';
  intimacao_tipo_documento?: string | null;
  intimacao_tipo_comunicacao?: string | null;
  intimacao_tribunal?: string | null;
  intimacao_data_publicacao?: string | null;
  /** ISO 8601 (UTC) */
  inicio: string;
  modalidade: ModalidadeCompromisso;
  /** endereço (presencial) ou link (on-line) */
  local: string | null;
  /** interno: não vai para o cliente */
  observacoes: string | null;
  /** orientação extra que entra no lembrete do cliente */
  instrucoes: string | null;
  situacao: SituacaoCompromisso;
  confirmado_em: string | null;
  remarcar_em: string | null;
  criado_por: number | null;
  criado_em: string;
  atualizado_em: string;
  /** texto pronto do servidor, ex.: "amanhã (terça, 08/12) às 14h30" */
  quando: string;
  // só na listagem / no detalhe (as respostas de escrita não trazem os joins)
  cliente_nome?: string;
  whatsapp_autorizado?: boolean;
  numero_cnj?: string | null;
  /** situação do último lembrete na fila (listagem) */
  lembrete?: string | null;
  telefone?: string | null;
  cliente_ativo?: boolean;
}

export interface ItemFilaLembrete {
  id: number;
  tipo: string;
  situacao: string;
  erro: string | null;
  criado_em: string;
  enviada_em: string | null;
}

export interface DetalheCompromisso {
  compromisso: Compromisso;
  previa_lembrete: string;
  fila: ItemFilaLembrete[];
}

export interface DadosCompromisso {
  tipo?: TipoCompromisso;
  cliente_id?: number;
  /** ISO 8601 */
  inicio?: string;
  processo_id?: number | null;
  responsavel_id?: number | null;
  titulo?: string | null;
  /** nunca mandar null: a coluna é NOT NULL e a API devolve 500 */
  modalidade?: ModalidadeCompromisso;
  local?: string | null;
  instrucoes?: string | null;
  observacoes?: string | null;
}

export const compromissosApi = {
  listar: (filtro: { de?: string; ate?: string; cliente?: number } = {}) => {
    const p = new URLSearchParams();
    if (filtro.de) p.set('de', filtro.de);
    if (filtro.ate) p.set('ate', filtro.ate);
    if (filtro.cliente) p.set('cliente', String(filtro.cliente));
    const qs = p.toString();
    return api<{ compromissos: Compromisso[] }>(`/api/compromissos${qs ? `?${qs}` : ''}`);
  },
  criar: (dados: DadosCompromisso & { tipo: TipoCompromisso; cliente_id: number; inicio: string }) =>
    api<{ compromisso: Compromisso }>('/api/compromissos', { method: 'POST', body: dados }),
  detalhe: (id: number) => api<DetalheCompromisso>(`/api/compromissos/${id}`),
  /** mudar `inicio` cancela o lembrete antigo e volta a situação para "agendado" */
  atualizar: (id: number, dados: DadosCompromisso) =>
    api<{ compromisso: Compromisso }>(`/api/compromissos/${id}`, { method: 'PATCH', body: dados }),
  acao: (id: number, acao: AcaoCompromisso) =>
    api<{ compromisso: Compromisso; saiu_do_radar: boolean }>(`/api/compromissos/${id}/${acao}`, {
      method: 'POST',
      body: {},
    }),
  enviarLembrete: (id: number) =>
    api<{ fila: ItemFilaLembrete & { texto: string }; aviso: string }>(`/api/compromissos/${id}/lembrete`, {
      method: 'POST',
      body: {},
    }),
};

// ---------------------------------------------------------------- tarefas
export type SituacaoTarefa = 'aberta' | 'concluida' | 'cancelada';
export type AcaoTarefa = 'concluir' | 'cancelar' | 'reabrir';

export interface Tarefa {
  id: number;
  titulo: string;
  descricao: string | null;
  /** AAAA-MM-DD */
  vencimento: string | null;
  responsavel_id: number | null;
  cliente_id: number | null;
  processo_id: number | null;
  intimacao_id?: number | null;
  prazo_interno?: string | null;
  prioridade?: 'normal' | 'alta' | 'urgente';
  observacoes?: string | null;
  intimacao_tipo_documento?: string | null;
  intimacao_tipo_comunicacao?: string | null;
  intimacao_tribunal?: string | null;
  intimacao_data_publicacao?: string | null;
  situacao: SituacaoTarefa;
  concluida_em: string | null;
  criado_por: number | null;
  criado_em: string;
  // só na listagem
  responsavel_nome?: string | null;
  cliente_nome?: string | null;
  numero_cnj?: string | null;
}

export interface DadosTarefa {
  titulo?: string;
  descricao?: string | null;
  vencimento?: string | null;
  responsavel_id?: number | null;
  cliente_id?: number | null;
  processo_id?: number | null;
}

export const tarefasApi = {
  /** quem não é do jurídico (secretaria) só recebe as suas e as sem responsável */
  listar: (situacao: SituacaoTarefa | 'todas' = 'aberta', soMinhas = false) =>
    api<{ tarefas: Tarefa[] }>(`/api/tarefas?situacao=${situacao}${soMinhas ? '&responsavel=eu' : ''}`),
  /** sem `responsavel_id`, a tarefa fica com quem criou */
  criar: (dados: DadosTarefa & { titulo: string }) =>
    api<{ tarefa: Tarefa }>('/api/tarefas', { method: 'POST', body: dados }),
  atualizar: (id: number, dados: DadosTarefa) =>
    api<{ tarefa: Tarefa }>(`/api/tarefas/${id}`, { method: 'PATCH', body: dados }),
  acao: (id: number, acao: AcaoTarefa) =>
    api<{ tarefa: Tarefa; saiu_do_radar: boolean }>(`/api/tarefas/${id}/${acao}`, { method: 'POST', body: {} }),
};

// ---------------------------------------------------------------- agenda unificada & integrações externas
export type CategoriaAgendaUnificada = 'audiencia' | 'compromisso' | 'prazo_fatal' | 'prazo_interno' | 'tarefa';

export interface ItemAgendaUnificada {
  uid: string;
  entidade_tipo: 'compromisso' | 'prazo' | 'prazo_interno' | 'tarefa';
  entidade_id: number;
  categoria: CategoriaAgendaUnificada;
  subtipo: string;
  titulo: string;
  data: string;
  inicio: string;
  dia_inteiro: boolean;
  situacao: string;
  prioridade: 'normal' | 'alta' | 'urgente';
  atrasado?: boolean;
  conferido?: boolean;
  responsavel_id: number | null;
  responsavel_nome: string | null;
  cliente_id: number | null;
  cliente_nome: string | null;
  processo_id: number | null;
  numero_cnj: string | null;
  sigiloso?: boolean;
  intimacao_id?: number | null;
  local?: string | null;
  modalidade?: ModalidadeCompromisso;
}

export interface AgendaConexao {
  id: number;
  provedor: 'google' | 'outlook';
  modo_autenticacao: 'oauth' | 'ical';
  email_externo: string | null;
  calendario_id: string;
  fuso: string;
  ocultar_sigilo: boolean;
  incluir_prazos: boolean;
  incluir_audiencias: boolean;
  incluir_tarefas: boolean;
  ical_url: string;
  tem_oauth: boolean;
  ultima_sincronizacao: string | null;
  ultimo_erro: string | null;
  ativo: boolean;
}

export const agendaInteligenteApi = {
  unificada: (filtro: { de: string; ate: string; responsavel_id?: number; cliente_id?: number; incluir_concluidos?: boolean }) => {
    const p = new URLSearchParams({ de: filtro.de, ate: filtro.ate });
    if (filtro.responsavel_id) p.set('responsavel_id', String(filtro.responsavel_id));
    if (filtro.cliente_id) p.set('cliente_id', String(filtro.cliente_id));
    if (filtro.incluir_concluidos) p.set('incluir_concluidos', 'true');
    return api<{ periodo: { de: string; ate: string }; itens: ItemAgendaUnificada[] }>(`/api/agenda/unificada?${p.toString()}`);
  },
  conexoes: () =>
    api<{ conexoes: AgendaConexao[]; oauth_disponivel: { google: boolean; outlook: boolean } }>('/api/agenda/conexoes'),
  conectar: (dados: {
    provedor: 'google' | 'outlook';
    email_externo?: string;
    fuso?: string;
    ocultar_sigilo?: boolean;
    incluir_prazos?: boolean;
    incluir_audiencias?: boolean;
    incluir_tarefas?: boolean;
    access_token?: string;
  }) => api<{ conexao: AgendaConexao }>('/api/agenda/conexoes', { method: 'POST', body: dados }),
  atualizarConexao: (id: number, dados: Partial<Pick<AgendaConexao, 'fuso' | 'ocultar_sigilo' | 'incluir_prazos' | 'incluir_audiencias' | 'incluir_tarefas' | 'ativo'>>) =>
    api<{ conexao: AgendaConexao }>(`/api/agenda/conexoes/${id}`, { method: 'PATCH', body: dados }),
  removerConexao: (id: number) =>
    api<{ ok: boolean }>(`/api/agenda/conexoes/${id}`, { method: 'DELETE' }),
  sincronizar: (id: number) =>
    api<{ modo: string; sincronizados: number; criados: number; atualizados: number; ignorados: number }>(`/api/agenda/conexoes/${id}/sincronizar`, { method: 'POST', body: {} }),
};
