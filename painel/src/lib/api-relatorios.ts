// Financeiro único, relatórios e busca global (api/src/rotas-relatorios.js)
import { api } from './api';

export interface LancamentoFinanceiro {
  tipo: 'entrada' | 'saida' | 'fatura';
  id: number;
  data: string;
  valor: number;
  descricao: string;
  cliente_nome: string | null;
  cliente_id: number | null;
  detalhe: string | null;
  situacao: string;
}

export interface ResumoFinanceiro {
  periodo: { de: string; ate: string };
  totais: {
    combinado_centavos: number;
    recebido_centavos: number;
    a_receber_centavos: number;
    atrasado_centavos: number;
    contratos: number;
    contratos_atrasados: number;
    recebido_mes_centavos: number;
    despesas_mes_centavos: number;
    faturado_mes_centavos: number;
    horas_a_revisar_min: number;
    horas_a_faturar_min: number;
    valor_a_faturar_centavos: number;
    despesas_abertas: number;
    despesas_abertas_centavos: number;
  };
  serie: Array<{ mes: string; entradas_centavos: number; saidas_centavos: number; faturado_centavos: number }>;
  lancamentos: LancamentoFinanceiro[];
  a_receber: Array<{ id: number; descricao: string; vencimento: string | null; modalidade: string; cliente_nome: string | null; cliente_id: number; saldo: number; atrasado: boolean }>;
}

type Serie = Array<{ mes: string; valor: number }>;
export interface Relatorios {
  periodo: { de: string; ate: string };
  meses: string[];
  filtros?: { cliente_id: number | null; responsavel_id: number | null; area: string | null };
  filtros_opcoes?: {
    responsaveis: Array<{ id: number; nome: string }>;
    areas: string[];
    clientes: Array<{ id: number; nome: string }>;
  };
  clientes: { ativos: number; todos: number; novos_por_mes: Serie; leads_por_origem: Array<{ origem: string; total: number; convertidos: number }> };
  prazos?: {
    cumpridos: number; no_prazo: number; perdidos: number; abertos: number; atrasados: number; taxa_no_prazo: number | null;
    total_com_prazo_interno?: number; no_prazo_interno?: number; taxa_prazo_interno?: number | null;
    aguardando_revisao?: number; sem_conferencia?: number;
    por_mes: Array<{ mes: string; cumpridos: number; perdidos: number }>;
    por_pessoa: Array<{ nome: string; cumpridos: number; abertos: number; atrasados: number; perdidos: number; aguardando_revisao?: number }>;
  };
  publicacoes?: {
    nao_tratadas: number;
    tratadas: number;
    ciencia_simples: number;
    no_periodo: number;
    por_semana: Array<{ semana: string; recebidas: number; tratadas: number }>;
  };
  processos?: { por_tribunal: Array<{ tribunal: string; total: number; ativos: number }>; total: number; ativos: number };
  produtividade?: { por_pessoa: Array<{ nome: string; minutos: number; faturaveis: number; aprovados: number }>; por_mes: Serie };
  financeiro?: { entradas_por_mes: Serie; saidas_por_mes: Serie; receita_por_cliente: Array<{ nome: string; total: number }> };
}

export type TipoBusca = 'clientes' | 'processos' | 'prazos' | 'pecas' | 'documentos';
export interface ResultadoBusca { q: string; grupos: Array<{ tipo: TipoBusca; itens: Array<{ id: number; titulo: string; sub: string }> }> }

const qs = (p: Record<string, string | undefined>) => {
  const q = new URLSearchParams();
  Object.entries(p).forEach(([k, v]) => { if (v) q.set(k, v); });
  const s = q.toString();
  return s ? `?${s}` : '';
};

export interface FiltrosRelatorio {
  de?: string;
  ate?: string;
  cliente_id?: string;
  responsavel_id?: string;
  area?: string;
}

export const relatoriosApi = {
  financeiro: (de?: string, ate?: string) => api<ResumoFinanceiro>(`/api/financeiro/resumo${qs({ de, ate })}`),
  relatorios: (de?: string, ate?: string, filtros: Omit<FiltrosRelatorio, 'de' | 'ate'> = {}) =>
    api<Relatorios>(`/api/relatorios${qs({ de, ate, ...filtros })}`),
  exportarUrl: (formato: 'xlsx' | 'pdf', filtros: FiltrosRelatorio) =>
    `/api/relatorios/exportar${qs({ formato, ...filtros })}`,
  buscar: (q: string) => api<ResultadoBusca>(`/api/busca${qs({ q })}`),
};
