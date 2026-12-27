// Ajustes do escritório: limites do Radar e feriados locais (usados na contagem de prazos).
import { linha, query, FUSO } from './db.js';
import { falha } from './http.js';
import { LIMITES_PADRAO } from './urgencia.js';
import { dataValida } from './datas.js';
import { ufValida, fusoDaUF, fusoValido } from './fusos.js';

const MODOS_VALIDOS = new Set(['escritorio', 'individual']);
const FAIXAS_PARADO = new Set([30, 60, 90, 180]);
export const REGRAS_ETAPAS_PADRAO = {
  bloquear_saltos: true,
  exigir_conferencia_para_aprovar: true,
  permitir_excecao_autorizada: true,
  dupla_conferencia_obrigatoria: true,
};

function normalizarRegrasEtapas(raw, modoOperacao) {
  const base = modoOperacao === 'individual'
    ? { bloquear_saltos: false, exigir_conferencia_para_aprovar: false, permitir_excecao_autorizada: true, dupla_conferencia_obrigatoria: false }
    : REGRAS_ETAPAS_PADRAO;
  if (!raw || typeof raw !== 'object') return { ...base };
  return {
    bloquear_saltos: typeof raw.bloquear_saltos === 'boolean' ? raw.bloquear_saltos : base.bloquear_saltos,
    exigir_conferencia_para_aprovar: typeof raw.exigir_conferencia_para_aprovar === 'boolean' ? raw.exigir_conferencia_para_aprovar : base.exigir_conferencia_para_aprovar,
    permitir_excecao_autorizada: typeof raw.permitir_excecao_autorizada === 'boolean' ? raw.permitir_excecao_autorizada : base.permitir_excecao_autorizada,
    dupla_conferencia_obrigatoria: modoOperacao === 'individual'
      ? false
      : (typeof raw.dupla_conferencia_obrigatoria === 'boolean' ? raw.dupla_conferencia_obrigatoria : base.dupla_conferencia_obrigatoria),
  };
}

// uf: estado do escritório (opcional). fuso: o escolhido; sem ele, o da UF; sem UF, o do servidor (APP_TIMEZONE).
export async function lerAjustes() {
  const r = await linha('SELECT dados FROM ajustes');
  const d = r?.dados || {};
  const uf = ufValida(d.uf) ? d.uf : null;
  const fuso = fusoValido(d.fuso) ? d.fuso : (uf ? fusoDaUF(uf) : FUSO);
  const modo_operacao = MODOS_VALIDOS.has(d.modo_operacao) ? d.modo_operacao : 'escritorio';
  const dias_sem_movimentacao = FAIXAS_PARADO.has(Number(d.dias_sem_movimentacao)) ? Number(d.dias_sem_movimentacao) : 90;
  const regras_etapas = normalizarRegrasEtapas(d.regras_etapas, modo_operacao);
  return { limites: { ...LIMITES_PADRAO, ...(d.limites || {}) }, feriados: Array.isArray(d.feriados) ? d.feriados : [], uf, fuso, modo_operacao, dias_sem_movimentacao, regras_etapas };
}

export async function rotasAjustes(req, caminho, corpo, u) {
  if (caminho !== '/api/ajustes') return null;
  if (req.method === 'GET') return [200, { ...(await lerAjustes()), padrao: { limites: LIMITES_PADRAO, regras_etapas: REGRAS_ETAPAS_PADRAO } }];
  if (req.method === 'PUT') {
    if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório muda os ajustes.');
    const atual = await lerAjustes();
    const limites = { ...atual.limites };
    for (const [k, v] of Object.entries(corpo.limites || {})) {
      if (!(k in LIMITES_PADRAO)) falha(400, `Ajuste desconhecido: ${k}.`);
      if (!Number.isInteger(v) || v < 0 || v > 720) falha(400, `${k} precisa ser um número inteiro entre 0 e 720.`);
      limites[k] = v;
    }
    let feriados = atual.feriados;
    if (corpo.feriados !== undefined) {
      if (!Array.isArray(corpo.feriados) || corpo.feriados.length > 200 || !corpo.feriados.every(dataValida)) {
        falha(400, 'feriados precisa ser uma lista de datas AAAA-MM-DD (até 200).');
      }
      feriados = [...new Set(corpo.feriados)].sort();
    }
    // uf: null apaga. fuso: null volta ao fuso da UF (ou do servidor).
    let uf = atual.uf;
    let fusoEscolhido = (await linha('SELECT dados FROM ajustes'))?.dados?.fuso ?? null;
    if (corpo.uf !== undefined) {
      if (corpo.uf !== null && !ufValida(corpo.uf)) falha(400, 'uf precisa ser a sigla do estado, como SP ou AC.');
      uf = corpo.uf;
    }
    if (corpo.fuso !== undefined) {
      if (corpo.fuso !== null && !fusoValido(corpo.fuso)) falha(400, 'fuso precisa ser um nome válido, como America/Rio_Branco.');
      fusoEscolhido = corpo.fuso;
    }
    let modo_operacao = atual.modo_operacao;
    if (corpo.modo_operacao !== undefined) {
      if (!MODOS_VALIDOS.has(corpo.modo_operacao)) falha(400, 'modo_operacao precisa ser escritorio ou individual.');
      modo_operacao = corpo.modo_operacao;
    }
    let dias_sem_movimentacao = atual.dias_sem_movimentacao;
    if (corpo.dias_sem_movimentacao !== undefined) {
      const n = Number(corpo.dias_sem_movimentacao);
      if (!FAIXAS_PARADO.has(n)) falha(400, 'dias_sem_movimentacao precisa ser 30, 60, 90 ou 180.');
      dias_sem_movimentacao = n;
    }
    let regras_etapas = normalizarRegrasEtapas(atual.regras_etapas, modo_operacao);
    if (corpo.regras_etapas !== undefined) {
      if (!corpo.regras_etapas || typeof corpo.regras_etapas !== 'object') falha(400, 'regras_etapas inválido.');
      regras_etapas = normalizarRegrasEtapas({ ...regras_etapas, ...corpo.regras_etapas }, modo_operacao);
    } else if (corpo.modo_operacao !== undefined && corpo.modo_operacao !== atual.modo_operacao) {
      regras_etapas = normalizarRegrasEtapas(null, modo_operacao);
    }
    await query(`INSERT INTO ajustes (dados) VALUES ($1)
      ON CONFLICT (conta_id) DO UPDATE SET dados = EXCLUDED.dados, atualizado_em = LOCALTIMESTAMP(0)`,
    [JSON.stringify({ limites, feriados, uf, fuso: fusoEscolhido, modo_operacao, dias_sem_movimentacao, regras_etapas })]);
    return [200, await lerAjustes()];
  }
  return null;
}
