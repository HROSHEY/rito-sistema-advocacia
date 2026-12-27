import { api } from './api';

export interface MembroCarga {
  id: number;
  nome: string;
  email: string;
  papel: string;
  prazos_abertos: number;
  prazos_fatais_hoje: number;
  prazos_7d: number;
  tarefas_pendentes: number;
  compromissos_7d: number;
  carga_total: number;
  ausencia_ativa: {
    id: number;
    tipo: string;
    inicio: string;
    fim: string;
    substituto_id: number | null;
    substituto_nome: string | null;
  } | null;
}

export interface Ausencia {
  id: number;
  usuario_id: number;
  usuario_nome: string;
  substituto_id: number | null;
  substituto_nome: string | null;
  tipo: 'ferias' | 'licenca' | 'folga' | 'afastamento';
  inicio: string;
  fim: string;
  motivo: string | null;
}

export interface ModeloAto {
  id: number;
  nome: string;
  ato_chave: string;
  descricao: string | null;
  ativo: boolean;
  itens: Array<{ titulo: string; dias_relativos: number; prioridade: 'normal' | 'alta' | 'urgente' }>;
}

export interface OcorrenciaProcesso {
  id: number;
  processo_id: number;
  prazo_id: number | null;
  tipo: 'suspensao' | 'indisponibilidade_sistema' | 'republicacao' | 'domicilio_eletronico' | 'devolucao_prazo' | 'outro';
  data_ocorrencia: string;
  novo_termo_inicial: string | null;
  motivo: string;
  documento_nome: string | null;
  tem_documento: boolean;
  recalculo_status?: 'nao_aplicavel' | 'pendente_aprovacao' | 'aprovado' | 'rejeitado';
  vencimento_anterior?: string | null;
  vencimento_sugerido?: string | null;
  data_mais_proxima?: string | null;
  validado_por_nome?: string | null;
  validado_em?: string | null;
  validacao_motivo?: string | null;
  criado_em: string;
  criado_por_nome: string | null;
}

export interface ProcessoParado {
  id: number;
  numero_cnj: string;
  titulo: string | null;
  tribunal: string | null;
  fase: string | null;
  responsavel_id: number | null;
  responsavel_nome: string | null;
  ultima_data: string;
  dias_parado: number;
}

export const cargaEquipe = () =>
  api<{ membros: MembroCarga[]; sugerido_id: number | null }>('/api/controladoria/carga');

export const reatribuirLote = (body: {
  de_usuario_id: number;
  para_usuario_id: number;
  incluir_prazos?: boolean;
  incluir_tarefas?: boolean;
  incluir_compromissos?: boolean;
  motivo?: string;
}) => api<{ ok: boolean; transferido: { prazos: number[]; tarefas: number[]; compromissos: number[] } }>('/api/controladoria/reatribuir-lote', {
  method: 'POST',
  body,
});

export const listarAusencias = () => api<{ ausencias: Ausencia[] }>('/api/controladoria/ausencias');

export const criarAusencia = (body: {
  usuario_id: number;
  substituto_id?: number | null;
  tipo: 'ferias' | 'licenca' | 'folga' | 'afastamento';
  inicio: string;
  fim: string;
  motivo?: string;
  transferir_pendentes?: boolean;
}) => api<{ ausencia: Ausencia; transferido: unknown }>('/api/controladoria/ausencias', {
  method: 'POST',
  body,
});

export const removerAusencia = (id: number) =>
  api<{ removido: number }>(`/api/controladoria/ausencias/${id}`, { method: 'DELETE' });

export const listarModelosAtos = () => api<{ modelos: ModeloAto[] }>('/api/controladoria/modelos-atos');

export const aplicarModeloAto = (id: number, body: {
  processo_id?: number | null;
  intimacao_id?: number | null;
  data_base?: string;
  responsavel_id?: number;
}) => api<{ aplicacao: { id: number }; tarefas: unknown[] }>(`/api/controladoria/modelos-atos/${id}/aplicar`, {
  method: 'POST',
  body,
});

export const listarOcorrenciasProcesso = (procId: number) =>
  api<{ ocorrencias: OcorrenciaProcesso[] }>(`/api/processos/${procId}/ocorrencias`);

export const criarOcorrenciaProcesso = (procId: number, body: {
  prazo_id?: number | null;
  tipo: OcorrenciaProcesso['tipo'];
  data_ocorrencia: string;
  novo_termo_inicial?: string;
  motivo: string;
  documento_nome?: string;
  documento_mime?: string;
  documento_base64?: string;
}) => api<{ ocorrencia: OcorrenciaProcesso; prazo_atualizado: unknown; aguardando_aprovacao?: boolean; alerta_preventivo?: string | null }>(`/api/processos/${procId}/ocorrencias`, {
  method: 'POST',
  body,
});

export const validarRecalculoOcorrencia = (ocorrenciaId: number, body: { acao: 'aprovar' | 'rejeitar'; motivo?: string }) =>
  api<{ ocorrencia: OcorrenciaProcesso; prazo_atualizado: unknown }>(`/api/ocorrencias/${ocorrenciaId}/validar-recalculo`, {
    method: 'POST',
    body,
  });

export const listarProcessosParados = (dias?: number) =>
  api<{ dias: number; processos: ProcessoParado[] }>(`/api/controladoria/processos-parados${dias ? `?dias=${dias}` : ''}`);

export const cobrarProcessoParado = (procId: number, observacoes?: string) =>
  api<{ tarefa: { id: number } }>(`/api/controladoria/processos-parados/${procId}/cobrar`, {
    method: 'POST',
    body: { observacoes },
  });
