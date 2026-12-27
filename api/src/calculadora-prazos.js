// Motor único de cálculo de prazos processuais (Fase 5 — Blindagem Jurídica).
// Usado na prévia, no cadastramento, na edição, no recálculo por ocorrência e na auditoria retroativa.
import { linha } from './db.js';
import { lerAjustes } from './ajustes.js';
import { anosDoPrazo, avisosDoCalendario, calendarioDoTribunal } from './calendarios.js';
import { calcularVencimento, dataValida, motivoNaoUtil, somarDias, temExpediente } from './datas.js';

export const REGRA_VERSAO_ATUAL = 'CPC-2015-v1';

const DIAS_SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

function diaSemanaDe(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  return DIAS_SEMANA[new Date(Date.UTC(a, m - 1, d)).getUTCDay()];
}

function classificarMotivoExclusao(motivo) {
  if (!motivo) return 'dia_util';
  if (motivo === 'sábado' || motivo === 'domingo') return 'fim_de_semana';
  if (motivo.includes('(comarca:')) return 'feriado_comarca';
  if (motivo.includes('(calendário do tribunal)')) return 'calendario_tribunal';
  if (motivo.includes('escritório')) return 'feriado_escritorio';
  if (motivo.includes('CPC, art. 220')) return 'recesso_cpc_220';
  return 'feriado_nacional';
}

export function gerarMemoriaCalculo(inicio, vencimento, dias, { diasUteis = true, feriados = [], calendario = null } = {}) {
  const extras = new Set(feriados);
  const memoria = [{
    data: inicio,
    dia_semana: diaSemanaDe(inicio),
    status: 'excluido',
    ordem_dia: null,
    categoria: 'termo_inicial',
    motivo: 'Termo inicial (dia do começo excluído — CPC, art. 224)',
  }];

  let ordem = 0;
  for (let d = somarDias(inicio, 1); d <= vencimento && memoria.length < 4000; d = somarDias(d, 1)) {
    if (diasUteis) {
      const mot = motivoNaoUtil(d, extras, calendario);
      if (mot) {
        memoria.push({
          data: d,
          dia_semana: diaSemanaDe(d),
          status: 'excluido',
          ordem_dia: null,
          categoria: classificarMotivoExclusao(mot),
          motivo: mot,
        });
      } else {
        ordem += 1;
        memoria.push({
          data: d,
          dia_semana: diaSemanaDe(d),
          status: 'computado',
          ordem_dia: ordem,
          categoria: 'dia_util',
          motivo: `Dia útil ${ordem} de ${dias}`,
        });
      }
    } else {
      ordem += 1;
      const semExp = d === vencimento ? false : !temExpediente(d, extras, calendario);
      const motNaoUtil = motivoNaoUtil(d, extras, calendario);
      if (ordem <= dias) {
        memoria.push({
          data: d,
          dia_semana: diaSemanaDe(d),
          status: 'computado',
          ordem_dia: ordem,
          categoria: 'dia_corrido',
          motivo: `Dia corrido ${ordem} de ${dias}${semExp && motNaoUtil ? ` (${motNaoUtil})` : ''}`,
        });
      } else {
        memoria.push({
          data: d,
          dia_semana: diaSemanaDe(d),
          status: 'excluido',
          ordem_dia: null,
          categoria: 'prorrogacao_vencimento',
          motivo: motNaoUtil ? `Prorrogado por ${motNaoUtil} (CPC, art. 224, § 1º)` : 'Prorrogação para próximo dia com expediente',
        });
      }
    }
  }
  return memoria;
}

export async function calcularPrazoCompleto({
  inicio,
  dias,
  diasUteis = true,
  tribunal = null,
  comarca = null,
  processoId = null,
  feriados: feriadosInformados = null,
  suspenderRecesso = false,
} = {}) {
  if (!dataValida(inicio)) throw new Error('Data de início inválida.');
  const nDias = Number(dias);
  if (!Number.isInteger(nDias) || nDias < 1 || nDias > 3650) throw new Error('Quantidade de dias inválida.');

  let trib = tribunal ? String(tribunal).toLowerCase().trim() : null;
  let com = comarca ? String(comarca).trim() : null;
  if (processoId && (!trib || !com)) {
    const proc = await linha('SELECT tribunal FROM processos WHERE id = $1', [processoId]);
    if (proc && !trib) trib = proc.tribunal ? String(proc.tribunal).toLowerCase().trim() : null;
  }

  const aj = feriadosInformados === null ? await lerAjustes() : { feriados: feriadosInformados };
  const feriados = Array.isArray(aj.feriados) ? aj.feriados : [];
  const calendario = trib ? await calendarioDoTribunal(trib, anosDoPrazo(inicio, nDias), com) : null;
  const vencimento = calcularVencimento(inicio, nDias, { diasUteis, feriados, calendario, suspenderRecesso });
  const memoria_calculo = gerarMemoriaCalculo(inicio, vencimento, nDias, { diasUteis, feriados, calendario });

  const nao_contados = memoria_calculo
    .filter((m) => m.status === 'excluido' && m.categoria !== 'termo_inicial' && m.categoria !== 'fim_de_semana')
    .slice(0, 120)
    .map((m) => ({ data: m.data, motivo: m.motivo }));

  const calendario_origem = calendario
    ? {
        tipo: 'tribunal_oficial',
        tribunal: calendario.tribunal,
        comarca: com || null,
        comarca_aplicada: Boolean(calendario.comarca_aplicada),
        fonte: calendario.fonte_url,
        fontes: calendario.fontes,
        conferido_em: calendario.conferido_em,
      }
    : {
        tipo: 'feriados_nacionais_e_escritorio',
        tribunal: trib || null,
        comarca: com || null,
        comarca_aplicada: false,
        fonte: null,
        fontes: [],
        conferido_em: null,
      };

  const parametros_calculo = {
    inicio,
    dias: nDias,
    dias_uteis: Boolean(diasUteis),
    tribunal: trib || null,
    comarca: com || null,
    suspender_recesso: Boolean(suspenderRecesso),
    regra_versao: REGRA_VERSAO_ATUAL,
    feriados_escritorio_qtd: feriados.length,
  };

  return {
    regra_versao: REGRA_VERSAO_ATUAL,
    inicio,
    dias: nDias,
    dias_uteis: Boolean(diasUteis),
    tribunal: trib || null,
    comarca: com || null,
    vencimento,
    calendario_origem,
    calendario: calendario ? { fonte: calendario.fonte_url, fontes: calendario.fontes, conferido_em: calendario.conferido_em } : null,
    memoria_calculo,
    nao_contados,
    parametros_calculo,
    avisos: avisosDoCalendario(calendario, trib, inicio, vencimento, com),
    observacao: 'Vencimento calculado conforme regra versionada e calendário aplicável. Valide sempre feriados locais ou suspensões supervenientes no tribunal.',
  };
}
