import { api } from './api';

export type RiscoContingencia = 'remota' | 'possivel' | 'provavel';
export type CicloReavaliacao = 'nenhum' | 'mensal' | 'trimestral' | 'semestral';
export type GatilhoReavaliacao = 'manual' | 'sentenca' | 'recurso' | 'pericia' | 'instrucao' | 'ciclo';

export interface ContingenciaProcesso {
  id: number;
  processo_id: number;
  risco: RiscoContingencia;
  valor_atualizado_centavos: number;
  exposicao_centavos: number;
  provisao_centavos: number;
  condenacao_centavos: number;
  depositos_centavos: number;
  tipo_garantia: string | null;
  estimativa_acordo_centavos: number;
  carteira: string | null;
  objeto: string | null;
  perspectiva_encerramento: string | null;
  data_base: string;
  ciclo_reavaliacao: CicloReavaliacao;
  proxima_reavaliacao: string | null;
  justificativa: string | null;
  avaliado_por: number | null;
  avaliado_por_nome?: string | null;
  avaliado_em: string;
  numero_cnj?: string;
  tribunal?: string | null;
  area?: string | null;
  fase?: string | null;
  cliente_id?: number | null;
  cliente_nome?: string | null;
  responsavel_nome?: string | null;
  precisa_reavaliacao?: boolean;
}

export interface ContingenciaHistorico {
  id: number;
  risco_anterior: string | null;
  risco_novo: string;
  exposicao_anterior_centavos: number | null;
  exposicao_nova_centavos: number;
  provisao_anterior_centavos: number | null;
  provisao_nova_centavos: number;
  motivo: string;
  gatilho: string;
  usuario_nome: string | null;
  criado_em: string;
}

export interface PainelContingencias {
  resumo: {
    total_processos: number;
    exposicao_provavel_centavos: number;
    exposicao_possivel_centavos: number;
    exposicao_remota_centavos: number;
    exposicao_total_centavos: number;
    provisao_contabil_centavos: number;
    depositos_garantias_centavos: number;
    exposicao_liquida_provavel_centavos: number;
    estimativa_acordo_centavos: number;
    pendentes_reavaliacao: number;
  };
  por_risco: Record<RiscoContingencia, { quantidade: number; exposicao_centavos: number; provisao_centavos: number; depositos_centavos: number }>;
  por_cliente: Array<{ chave: string; nome: string; processos: number; exposicao_centavos: number; provisao_centavos: number; depositos_centavos: number }>;
  por_carteira: Array<{ chave: string; nome: string; processos: number; exposicao_centavos: number; provisao_centavos: number; depositos_centavos: number }>;
  por_area: Array<{ chave: string; nome: string; processos: number; exposicao_centavos: number; provisao_centavos: number; depositos_centavos: number }>;
  itens: ContingenciaProcesso[];
  filtros_opcoes: {
    clientes: Array<{ id: number; nome: string }>;
    carteiras: string[];
    areas: string[];
    fases: string[];
    responsaveis: Array<{ id: number; nome: string }>;
  };
}

export type StatusAcordo = 'em_negociacao' | 'aguardando_aprovacao' | 'aprovado' | 'em_cumprimento' | 'cumprido' | 'descumprido' | 'cancelado';

export interface AcordoResumo {
  id: number;
  processo_id: number;
  processo_cnj?: string;
  cliente_id: number | null;
  cliente_nome?: string | null;
  responsavel_nome?: string | null;
  aprovado_por_nome?: string | null;
  titulo: string;
  parte_contraria: string | null;
  status: StatusAcordo;
  valor_proposto_centavos: number;
  valor_final_centavos: number;
  alcada_aprovacao_centavos: number | null;
  observacoes: string | null;
  encerrar_processo_ao_cumprir: boolean;
  parcelas_total?: number;
  parcelas_pagas?: number;
  parcelas_atrasadas?: number;
  parcelas_proximas?: number;
  valor_pago_centavos?: number;
  valor_pendente_centavos?: number;
  obrigacoes_pendentes?: number;
  atualizado_em: string;
}

export interface AcordoProposta {
  id: number;
  tipo: 'proposta' | 'contraproposta' | 'aprovacao' | 'rejeicao';
  origem: 'escritorio' | 'cliente' | 'parte_contraria';
  valor_centavos: number;
  condicoes: string | null;
  autor_nome: string | null;
  criado_em: string;
}

export interface AcordoParcela {
  id: number;
  numero: number;
  vencimento: string;
  valor_centavos: number;
  status: 'pendente' | 'pago' | 'atrasado' | 'cancelado';
  pago_em: string | null;
  comprovante_nome: string | null;
  comprovante_url: string | null;
  observacoes: string | null;
}

export interface AcordoObrigacao {
  id: number;
  descricao: string;
  prazo: string | null;
  responsavel_nome: string | null;
  status: 'pendente' | 'cumprida' | 'descumprida';
  cumprida_em: string | null;
  observacoes: string | null;
}

export interface ColunaRelatorioExterno {
  id: string;
  rotulo: string;
  grupo: string;
  valor: boolean;
}

export interface EmissaoRelatorioExterno {
  id: number;
  titulo: string;
  formato: 'xlsx' | 'pdf';
  cliente_nome: string | null;
  carteira: string | null;
  data_base: string;
  ocultar_sigilo: boolean;
  total_processos: number;
  emitido_por_nome: string | null;
  criado_em: string;
}

function qs(obj?: Record<string, string | number | boolean | undefined>) {
  const p = new URLSearchParams();
  if (obj) {
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined && v !== '') p.set(k, String(v));
    }
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const contingenciasApi = {
  painel: (filtros?: { cliente_id?: string; carteira?: string; area?: string; risco?: string; data_base?: string }) =>
    api<PainelContingencias>(`/api/contingencias${qs(filtros)}`),
  doProcesso: (processoId: number) =>
    api<{ processo: { id: number; numero_cnj: string; valor_causa_centavos: number | null }; contingencia: ContingenciaProcesso | null; historico: ContingenciaHistorico[] }>(
      `/api/processos/${processoId}/contingencia`,
    ),
  salvar: (processoId: number, dados: Record<string, unknown>) =>
    api<{ contingencia: ContingenciaProcesso }>(`/api/processos/${processoId}/contingencia`, {
      method: 'PUT',
      body: JSON.stringify(dados),
    }),
  solicitarReavaliacao: (processoId: number, dados: { gatilho: GatilhoReavaliacao; observacoes?: string }) =>
    api<{ tarefa: { id: number; titulo: string } }>(`/api/processos/${processoId}/contingencia/reavaliar`, {
      method: 'POST',
      body: JSON.stringify(dados),
    }),
};

export const acordosApi = {
  listar: (filtros?: { processo_id?: number; status?: string }) =>
    api<{ acordos: AcordoResumo[]; alertas_parcelas: Array<{ id: number; acordo_id: number; numero: number; vencimento: string; valor_centavos: number; acordo_titulo: string; processo_cnj: string; atrasada: boolean }> }>(
      `/api/acordos${qs(filtros)}`,
    ),
  obter: (id: number) =>
    api<{ acordo: AcordoResumo; propostas: AcordoProposta[]; parcelas: AcordoParcela[]; obrigacoes: AcordoObrigacao[] }>(`/api/acordos/${id}`),
  criar: (dados: Record<string, unknown>) =>
    api<{ acordo: AcordoResumo }>('/api/acordos', { method: 'POST', body: JSON.stringify(dados) }),
  novaProposta: (acordoId: number, dados: { tipo: 'proposta' | 'contraproposta'; origem: 'escritorio' | 'cliente' | 'parte_contraria'; valor_centavos: number; condicoes?: string }) =>
    api<{ proposta: AcordoProposta }>(`/api/acordos/${acordoId}/propostas`, { method: 'POST', body: JSON.stringify(dados) }),
  aprovar: (acordoId: number, dados: { aprovar: boolean; valor_final_centavos?: number; observacoes?: string }) =>
    api<{ acordo: AcordoResumo }>(`/api/acordos/${acordoId}/aprovar`, { method: 'POST', body: JSON.stringify(dados) }),
  adicionarParcelas: (acordoId: number, parcelas: Array<{ numero: number; vencimento: string; valor_centavos: number }>) =>
    api<{ parcelas: AcordoParcela[] }>(`/api/acordos/${acordoId}/parcelas`, { method: 'POST', body: JSON.stringify({ parcelas }) }),
  pagarParcela: (parcelaId: number, dados: { pago_em?: string; comprovante_nome?: string; comprovante_url?: string; observacoes?: string }) =>
    api<{ parcela: AcordoParcela; acordo: AcordoResumo }>(`/api/acordos/parcelas/${parcelaId}/pagar`, { method: 'POST', body: JSON.stringify(dados) }),
  adicionarObrigacao: (acordoId: number, dados: { descricao: string; prazo?: string }) =>
    api<{ obrigacao: AcordoObrigacao }>(`/api/acordos/${acordoId}/obrigacoes`, { method: 'POST', body: JSON.stringify(dados) }),
  cumprirObrigacao: (obrigacaoId: number) =>
    api<{ obrigacao: AcordoObrigacao; acordo: AcordoResumo }>(`/api/acordos/obrigacoes/${obrigacaoId}/cumprir`, { method: 'POST', body: JSON.stringify({}) }),
  atualizar: (acordoId: number, dados: { status?: StatusAcordo; encerrar_processo_ao_cumprir?: boolean }) =>
    api<{ acordo: AcordoResumo }>(`/api/acordos/${acordoId}`, { method: 'PATCH', body: JSON.stringify(dados) }),
};

export const relatoriosExternosApi = {
  config: () =>
    api<{ pode_ver_valores: boolean; colunas_disponiveis: ColunaRelatorioExterno[]; colunas_padrao: string[]; clientes?: Array<{ id: number; nome: string }>; emissoes: EmissaoRelatorioExterno[] }>(
      '/api/relatorios/externos',
    ),
  exportarUrl: (filtros: {
    formato: 'xlsx' | 'pdf';
    titulo?: string;
    cliente_id?: string;
    carteira?: string;
    area?: string;
    risco?: string;
    data_base?: string;
    colunas?: string[];
    ocultar_sigilo?: boolean;
  }) => {
    const p = new URLSearchParams({ formato: filtros.formato });
    if (filtros.titulo) p.set('titulo', filtros.titulo);
    if (filtros.cliente_id) p.set('cliente_id', filtros.cliente_id);
    if (filtros.carteira) p.set('carteira', filtros.carteira);
    if (filtros.area) p.set('area', filtros.area);
    if (filtros.risco) p.set('risco', filtros.risco);
    if (filtros.data_base) p.set('data_base', filtros.data_base);
    if (filtros.colunas?.length) p.set('colunas', filtros.colunas.join(','));
    if (filtros.ocultar_sigilo !== undefined) p.set('ocultar_sigilo', String(filtros.ocultar_sigilo));
    return `/api/relatorios/externos/exportar?${p.toString()}`;
  },
};
