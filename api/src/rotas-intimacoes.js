// Rotas das OABs monitoradas e das intimações do DJEN. Conteúdo jurídico: a secretaria não acessa.
import { linha, linhas, query, transacao } from './db.js';
import { falha, texto, inteiro, booleano, data, opcao } from './http.js';
import { exigirJuridico, exigirAdvogado, exigirMembro } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { soDigitos, lerNumeroCnj } from './cnj.js';
import { sugerirPrazo } from './movimentos.js';
import { calcularPrazoCompleto } from './calculadora-prazos.js';
import { hoje as hojeLocal } from './datas.js';
import { lerAjustes } from './ajustes.js';
import { consultarOab, emSegundoPlano, consultandoDjen, estadoDjen, certidaoDaIntimacao } from './intimacoes.js';

const UFS = new Set(['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SE', 'SP', 'TO']);

// Prazo sugerido para uma intimação: pelo tipo do documento (Decisão, Sentença, Despacho...) e, se não der, pelo tipo
// da comunicação (Intimação, Citação). Juizado especial: pelo nome do órgão.
// colunas de intimacoes menos o PDF da certidão, lidas do catálogo uma vez (coluna nova entra sozinha)
let colunasCache = null;
async function colunasSemCertidao() {
  if (!colunasCache) {
    const r = await linha(`SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) AS c
      FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'intimacoes' AND column_name <> 'certidao'`);
    colunasCache = r.c;
  }
  return colunasCache;
}

export function sugerirPrazoIntimacao(i) {
  const cnj = lerNumeroCnj(i.numero_limpo);
  const ctx = { segmento: cnj.segmento, grau: /juizado/i.test(i.nome_orgao || '') ? 'JE' : null };
  return sugerirPrazo({ nome: i.tipo_documento || '' }, ctx)
    || sugerirPrazo({ nome: i.tipo_comunicacao || '' }, ctx)
    || { dias: cnj.segmento === 5 ? 8 : 15, dias_uteis: true, descricao: `Manifestação (${i.tipo_documento || i.tipo_comunicacao || 'intimação'})`, base: 'Prazo comum; confira o ato' };
}

const AVISO_REPUBLICACAO = 'Publicação anterior localizada neste processo — confira nos autos se o prazo fatal já começou a correr desde a 1ª disponibilização.';
const AVISO_REPUBLICACAO_SQL = AVISO_REPUBLICACAO.replace(/'/g, "''");
const RESUMO = `i.id, i.numero_cnj, i.sigla_tribunal, i.tipo_comunicacao, i.tipo_documento, i.nome_orgao, i.nome_classe,
  i.data_disponibilizacao, i.data_publicacao, i.processo_id, i.oab_id, i.cancelada, i.lida_em IS NULL AS nova, i.link,
  i.tratada_em, i.tratamento_tipo,
  left(regexp_replace(coalesce(i.texto, ''), '\\s+', ' ', 'g'), 300) AS resumo,
  EXISTS (SELECT 1 FROM prazos z WHERE z.intimacao_id = i.id) AS tem_prazo,
  (EXISTS (SELECT 1 FROM prazos z WHERE z.intimacao_id = i.id)
    OR EXISTS (SELECT 1 FROM tarefas t WHERE t.intimacao_id = i.id)
    OR EXISTS (SELECT 1 FROM compromissos cp WHERE cp.intimacao_id = i.id)) AS tem_atividades,
  i.certidao IS NOT NULL AS tem_certidao, i.principal_id,
  (SELECT count(*) FROM intimacoes c WHERE c.principal_id = i.id)::int AS copias,
  EXISTS (SELECT 1 FROM intimacoes c WHERE c.principal_id = i.id AND c.data_disponibilizacao < i.data_disponibilizacao) AS republicada,
  LEAST(i.data_disponibilizacao, COALESCE((SELECT min(c.data_disponibilizacao) FROM intimacoes c WHERE c.principal_id = i.id), i.data_disponibilizacao)) AS primeira_disponibilizacao,
  CASE
    WHEN EXISTS (SELECT 1 FROM intimacoes c WHERE c.principal_id = i.id AND c.data_disponibilizacao < i.data_disponibilizacao)
    THEN '${AVISO_REPUBLICACAO_SQL}'
    ELSE NULL
  END AS aviso_republicacao`;

// Republicação (o mesmo texto saiu antes; migracoes/005 junta as cópias sob a mais recente): o detalhe e o prazo
// precisam saber, porque é deles que o prazo nasce. Na dúvida, o prazo sugerido conta da 1ª publicação (a mais cedo).
export async function republicacaoDa(i) {
  const raiz = i.principal_id || i.id;
  const p = await linha(`SELECT data_disponibilizacao, data_publicacao FROM intimacoes
    WHERE (id = $1 OR principal_id = $1) AND NOT cancelada ORDER BY data_disponibilizacao, id LIMIT 1`, [raiz]);
  const republicada = !!p && String(p.data_disponibilizacao) < String(i.data_disponibilizacao);
  return {
    republicada,
    primeira_disponibilizacao: republicada ? p.data_disponibilizacao : i.data_disponibilizacao,
    primeira_publicacao: republicada ? p.data_publicacao : i.data_publicacao,
    aviso_republicacao: republicada ? AVISO_REPUBLICACAO : null,
  };
}

export async function rotasIntimacoes(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;
  if (!caminho.startsWith('/api/oabs') && !caminho.startsWith('/api/intimacoes')) return null;
  exigirJuridico(u);

  // ---------- OABs monitoradas ----------
  if (caminho === '/api/oabs' && m === 'GET') {
    const oabs = await linhas(`SELECT o.*, us.nome AS usuario_nome,
        (SELECT count(*) FROM intimacoes i WHERE i.oab_id = o.id AND i.lida_em IS NULL AND i.principal_id IS NULL) AS novas
      FROM oabs_monitoradas o LEFT JOIN usuarios us ON us.id = o.usuario_id WHERE o.ativo ORDER BY o.uf, o.numero`);
    return [200, { oabs: oabs.map((o) => ({ ...o, consultando: consultandoDjen(`oab:${u.conta_id}:${o.id}`) })) }];
  }
  // OABs: atos de advogado (estagiário só lê as intimações dos processos liberados)
  if (caminho.startsWith('/api/oabs') && m !== 'GET') exigirAdvogado(u);
  if (caminho === '/api/oabs' && m === 'POST') {
    // aceita "123456/SP", "SP123456" ou { numero, uf }
    const bruto = String(corpo.oab || '').toUpperCase();
    const numero = soDigitos(corpo.numero ?? bruto).replace(/^0+/, '');
    const uf = String(corpo.uf || bruto.replace(/[^A-Z]/g, '')).toUpperCase();
    if (!numero || numero.length > 7 || !UFS.has(uf)) falha(400, 'Informe a OAB como número e UF (ex.: 123456/SP).');
    let usuarioId = inteiro(corpo.usuario_id, { campo: 'advogado(a)' }) ?? u.id;
    if (u.papel !== 'dono' && usuarioId !== u.id) falha(403, 'Você só pode cadastrar a sua própria OAB.');
    usuarioId = await exigirMembro(usuarioId, u.conta_id);
    const o = await linha(`INSERT INTO oabs_monitoradas (numero, uf, usuario_id) VALUES ($1, $2, $3)
      ON CONFLICT (conta_id, numero, uf) DO UPDATE SET ativo = true, usuario_id = EXCLUDED.usuario_id, proxima_consulta = now()
      RETURNING *`, [numero, uf, usuarioId]);
    // 1ª consulta em segundo plano (últimos 30 dias; as dos últimos 5 dias entram como novas)
    const consultando = emSegundoPlano(`oab:${u.conta_id}:${o.id}`, () => consultarOab(u.conta_id, o.id, { manual: true }));
    return [201, { oab: o, consultando }];
  }
  if ((r = caminho.match(/^\/api\/oabs\/(\d+)$/)) && m === 'DELETE') {
    // só o responsável pelo escritório ou o titular da OAB desliga o monitoramento
    const o = await linha('UPDATE oabs_monitoradas SET ativo = false WHERE id = $1 AND ($2::boolean OR usuario_id = $3) RETURNING id', [Number(r[1]), u.papel === 'dono', u.id]);
    if (!o) falha(404, 'OAB não encontrada.');
    return [200, { ok: true }];
  }
  if ((r = caminho.match(/^\/api\/oabs\/(\d+)\/consultar$/)) && m === 'POST') {
    const o = await linha(`SELECT id, consultado_em > now() - interval '5 minutes' AS recente FROM oabs_monitoradas WHERE id = $1 AND ativo`, [Number(r[1])]);
    if (!o) falha(404, 'OAB não encontrada.');
    if (consultandoDjen(`oab:${u.conta_id}:${o.id}`)) return [202, { em_andamento: true, mensagem: 'Consulta em andamento.' }];
    if (o.recente) falha(429, 'Esta OAB acabou de ser consultada. Tente de novo em 5 minutos (limite do DJEN).');
    emSegundoPlano(`oab:${u.conta_id}:${o.id}`, () => consultarOab(u.conta_id, o.id, { manual: true }));
    return [202, { em_andamento: true }];
  }

  // ---------- intimações ----------
  if (caminho === '/api/intimacoes' && m === 'GET') {
    const f = ['NOT i.cancelada'];
    if (!booleano(params.get('copias'), false)) f.push('i.principal_id IS NULL'); // ?copias=1 mostra as repetidas também
    const vals = [];
    if (booleano(params.get('novas'), false)) f.push('i.lida_em IS NULL');
    const trat = params.get('tratamento');
    if (trat === 'nao_tratadas') f.push('i.lida_em IS NULL AND i.tratada_em IS NULL');
    else if (trat === 'tratadas') f.push('(i.lida_em IS NOT NULL OR i.tratada_em IS NOT NULL)');
    else if (trat === 'ciencia_simples') f.push("i.tratamento_tipo = 'ciencia_simples'");
    const proc = inteiro(params.get('processo'), { campo: 'processo' });
    if (proc) { vals.push(proc); f.push(`i.processo_id = $${vals.length}`); }
    const oab = inteiro(params.get('oab'), { campo: 'oab' });
    if (oab) { vals.push(oab); f.push(`i.oab_id = $${vals.length}`); }
    if (booleano(params.get('sem_processo'), false)) f.push('i.processo_id IS NULL');
    const desde = data(params.get('desde'), { campo: 'desde' });
    if (desde) { vals.push(desde); f.push(`i.data_disponibilizacao >= $${vals.length}`); }
    const limite = inteiro(params.get('limite'), { campo: 'limite', max: 500 }) || 100;
    return [200, { intimacoes: await linhas(`SELECT ${RESUMO} FROM intimacoes i WHERE ${f.join(' AND ')}
      ORDER BY i.data_disponibilizacao DESC, i.id DESC LIMIT ${limite}`, vals) }];
  }

  if (caminho === '/api/intimacoes/lidas' && m === 'POST') {
    // marcar como lida tira do Radar: só advogado, e sempre dizendo quais (nunca "todas" por engano)
    exigirAdvogado(u);
    if (!Array.isArray(corpo.ids) || !corpo.ids.length || corpo.ids.length > 500) falha(400, 'ids: lista com as intimações a marcar (até 500).');
    const ids = corpo.ids.map((x) => inteiro(x, { campo: 'id', obrigatorio: true }));
    const n = (await query('UPDATE intimacoes SET lida_em = now(), lida_por = $1 WHERE lida_em IS NULL AND id = ANY($2)', [u.id, ids])).rowCount;
    return [200, { marcadas: n, saiu_do_radar: true }];
  }

  if ((r = caminho.match(/^\/api\/intimacoes\/(\d+)(?:\/(lida|tratar|reabrir-tratamento|prazo|tarefa|compromisso|cadastrar-processo|certidao))?$/))) {
    const id = Number(r[1]);
    // não lê o PDF da certidão (bytea pesado) no detalhe: só diz se já foi arquivada (tem_certidao)
    const i = await linha(`SELECT ${await colunasSemCertidao()}, certidao IS NOT NULL AS tem_certidao FROM intimacoes WHERE id = $1`, [id]);
    if (!i) falha(404, 'Intimação não encontrada.');

    // certidão (comprovante oficial em PDF): baixa do DJEN na 1ª vez e arquiva; depois serve o arquivo
    if (r[2] === 'certidao' && m === 'GET') {
      const c = await certidaoDaIntimacao(u.conta_id, id);
      if (!c.ok) falha(c.status || 502, c.erro);
      const bytes = Buffer.isBuffer(c.bytes) ? c.bytes : Buffer.from(c.bytes);
      const nome = `certidao-${String(c.numero_cnj || id).replace(/[^\w.-]/g, '-')}.pdf`;
      return [200, { __binario: bytes, contentType: c.mime || 'application/pdf', filename: nome, inline: false }];
    }

    if (!r[2] && m === 'GET') {
      const prazos = await linhas(`SELECT z.id, z.descricao, z.vencimento, z.prazo_interno, z.prioridade, z.situacao, z.etapa, z.conferido_em, r.nome AS responsavel_nome
        FROM prazos z LEFT JOIN usuarios r ON r.id = z.responsavel_id WHERE z.intimacao_id = $1 ORDER BY z.vencimento, z.id`, [id]);
      const tarefas = await linhas(`SELECT t.id, t.titulo, t.vencimento, t.prazo_interno, t.prioridade, t.situacao, r.nome AS responsavel_nome
        FROM tarefas t LEFT JOIN usuarios r ON r.id = t.responsavel_id WHERE t.intimacao_id = $1 ORDER BY t.vencimento NULLS LAST, t.id`, [id]);
      const compromissos = await linhas(`SELECT c.id, c.tipo, c.titulo, c.inicio, c.modalidade, c.local, c.situacao, c.prioridade, r.nome AS responsavel_nome
        FROM compromissos c LEFT JOIN usuarios r ON r.id = c.responsavel_id WHERE c.intimacao_id = $1 ORDER BY c.inicio, c.id`, [id]);
      const clienteSugerido = i.processo_id
        ? await linha(`SELECT c.id, c.nome FROM processo_clientes pc JOIN clientes c ON c.id = pc.cliente_id
            WHERE pc.processo_id = $1 ORDER BY pc.cliente_id LIMIT 1`, [i.processo_id])
        : null;
      const rep = await republicacaoDa(i);
      const sugBase = sugerirPrazoIntimacao(i);
      const tribunal = (i.processo_id ? (await linha('SELECT tribunal FROM processos WHERE id = $1', [i.processo_id]))?.tribunal : null)
        || String(i.sigla_tribunal || '').toLowerCase() || null;
      const inicioSug = rep.primeira_publicacao || i.data_disponibilizacao;
      const calcSug = inicioSug
        ? await calcularPrazoCompleto({
            inicio: inicioSug,
            dias: sugBase.dias,
            diasUteis: sugBase.dias_uteis,
            tribunal,
            processoId: i.processo_id || null,
          })
        : null;
      const vencSug = calcSug ? calcSug.vencimento : null;
      const sugerido = {
        ...sugBase,
        inicio: rep.primeira_publicacao,
        vencimento_previa: vencSug,
        tribunal,
        ...(rep.republicada ? { republicada: true, aviso: `${AVISO_REPUBLICACAO} Início sugerido pela 1ª publicação (${rep.primeira_publicacao}); a desta é ${i.data_publicacao}.` } : {}),
      };
      return [200, { intimacao: { ...i, ...rep }, cliente_sugerido: clienteSugerido, prazos, tarefas, compromissos, prazo_sugerido: sugerido }];
    }
    if ((r[2] === 'lida' || r[2] === 'tratar') && m === 'POST') {
      const tipoTrat = r[2] === 'tratar'
        ? opcao(corpo.tipo, ['ciencia_simples', 'atividades'], { campo: 'tipo', padrao: 'ciencia_simples' })
        : 'ciencia_simples';
      await query(
        `UPDATE intimacoes SET lida_em = COALESCE(lida_em, now()), lida_por = COALESCE(lida_por, $2),
          tratada_em = COALESCE(tratada_em, now()), tratada_por = COALESCE(tratada_por, $2),
          tratamento_tipo = COALESCE(tratamento_tipo, $3) WHERE id = $1`,
        [id, u.id, tipoTrat],
      );
      return [200, { id, tratamento_tipo: tipoTrat, saiu_do_radar: true }];
    }
    if (r[2] === 'reabrir-tratamento' && m === 'POST') {
      exigirAdvogado(u);
      const motivo = texto(corpo.motivo, { campo: 'motivo', max: 500 }) || 'Reabertura manual do tratamento da publicação';
      await query('UPDATE intimacoes SET lida_em = NULL, lida_por = NULL, tratada_em = NULL, tratada_por = NULL, tratamento_tipo = NULL WHERE id = $1', [id]);
      await registrarAuditoria({ usuario: u, acao: 'intimacao.reabrir_tratamento', entidade: 'intimacao', entidadeId: id, motivo, req });
      return [200, { id, reaberta: true }];
    }
    if (r[2] === 'prazo' && m === 'POST') {
      exigirAdvogado(u);
      const sug = sugerirPrazoIntimacao(i);
      const dias = inteiro(corpo.dias, { campo: 'dias', max: 3650 }) ?? sug.dias;
      const uteis = booleano(corpo.dias_uteis, sug.dias_uteis);
      const rep = await republicacaoDa(i);
      const inicioInformado = data(corpo.inicio, { campo: 'início' });
      const inicio = inicioInformado ?? rep.primeira_publicacao;
      let justificativaTermo = texto(corpo.justificativa_termo_inicial, { campo: 'justificativa do termo inicial', max: 1000 });
      if (rep.republicada && inicioInformado && String(inicioInformado) !== String(rep.primeira_publicacao)) {
        if (!justificativaTermo || justificativaTermo.trim().length < 5) {
          falha(400, 'Em republicações, informe uma justificativa (mínimo 5 caracteres) ao alterar manualmente o termo inicial.');
        }
      }
      const tribunal = (i.processo_id ? (await linha('SELECT tribunal FROM processos WHERE id = $1', [i.processo_id]))?.tribunal : null)
        || String(i.sigla_tribunal || '').toLowerCase() || null;
      const comarca = texto(corpo.comarca, { campo: 'comarca', max: 120 }) || null;
      const calc = await calcularPrazoCompleto({ inicio, dias, diasUteis: uteis, tribunal, comarca, processoId: i.processo_id });
      const vencimento = data(corpo.vencimento, { campo: 'data fatal' }) ?? calc.vencimento;
      const prazoInterno = data(corpo.prazo_interno, { campo: 'prazo interno' });
      const prioridade = opcao(corpo.prioridade, ['normal', 'alta', 'urgente'], { campo: 'prioridade', padrao: 'normal' });
      const observacoes = texto(corpo.observacoes, { campo: 'observações', max: 2000 });
      const alertas = Array.isArray(corpo.alertas_dias)
        ? [...new Set(corpo.alertas_dias.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 90))]
        : [3, 1, 0];
      const clienteAuto = i.processo_id
        ? (await linha('SELECT cliente_id FROM processo_clientes WHERE processo_id = $1 ORDER BY cliente_id LIMIT 1', [i.processo_id]))?.cliente_id ?? null
        : null;
      const clienteId = inteiro(corpo.cliente_id, { campo: 'cliente' }) ?? clienteAuto;
      const descricao = texto(corpo.descricao, { campo: 'descrição', max: 300 }) || sug.descricao;
      const ajInt = await lerAjustes();
      const resp = i.processo_id ? (await linha('SELECT responsavel_id FROM processos WHERE id = $1', [i.processo_id]))?.responsavel_id : null;
      const responsavel = ajInt.modo_operacao === 'individual'
        ? u.id
        : await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }) ?? resp ?? u.id, u.conta_id);
      const etapaInicial = ajInt.modo_operacao === 'individual' ? 'em_elaboracao' : (responsavel ? 'distribuido' : 'cadastrado');
      const prazo = await transacao(async () => {
        const z = await linha(
          `INSERT INTO prazos (processo_id, cliente_id, intimacao_id, descricao, inicio, dias, dias_uteis, vencimento, prazo_interno, prioridade, observacoes, alertas_dias, etapa, responsavel_id, criado_por, justificativa_termo_inicial, comarca, regra_versao, calendario_origem, memoria_calculo, parametros_calculo)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19::jsonb, $20::jsonb, $21::jsonb) RETURNING *`,
          [
            i.processo_id, clienteId, id, descricao, inicio, dias, uteis, vencimento, prazoInterno, prioridade,
            observacoes, alertas, etapaInicial, responsavel, u.id, justificativaTermo || null,
            comarca, calc.regra_versao, JSON.stringify(calc.calendario_origem), JSON.stringify(calc.memoria_calculo), JSON.stringify(calc.parametros_calculo),
          ],
        );
        await query(
          `UPDATE intimacoes SET lida_em = COALESCE(lida_em, now()), lida_por = COALESCE(lida_por, $2),
            tratada_em = COALESCE(tratada_em, now()), tratada_por = COALESCE(tratada_por, $2),
            tratamento_tipo = 'atividades' WHERE id = $1`,
          [id, u.id],
        );
        return z;
      });
      if (justificativaTermo) {
        await registrarAuditoria({ contaId: u.conta_id, usuarioId: u.id, acao: 'prazo.termo_inicial.republicacao', entidade: 'prazo', entidadeId: prazo.id, detalhes: { intimacao_id: id, termo_sugerido: rep.primeira_publicacao, termo_escolhido: inicio, justificativa: justificativaTermo } });
      }
      const obsRep = rep.republicada ? ` Republicação: a 1ª disponibilização foi em ${rep.primeira_disponibilizacao} (publicada em ${rep.primeira_publicacao}).` : '';
      return [201, { prazo, base_sugerida: sug.base, aviso_republicacao: rep.aviso_republicacao, avisos: calc.avisos, observacao: `Disponibilizada em ${i.data_disponibilizacao}, publicada em ${i.data_publicacao}; o prazo começa no 1º dia útil seguinte ao início (${inicio}).${obsRep} Vencimento estimado: confira no tribunal.` }];
    }
    if (r[2] === 'tarefa' && m === 'POST') {
      exigirJuridico(u);
      const titulo = texto(corpo.titulo, { campo: 'título', max: 200, obrigatorio: true });
      const descricao = texto(corpo.descricao, { campo: 'descrição', max: 5000 });
      const vencimento = data(corpo.vencimento, { campo: 'vencimento' });
      const prazoInterno = data(corpo.prazo_interno, { campo: 'prazo interno' });
      const prioridade = opcao(corpo.prioridade, ['normal', 'alta', 'urgente'], { campo: 'prioridade', padrao: 'normal' });
      const observacoes = texto(corpo.observacoes, { campo: 'observações', max: 2000 });
      const alertas = Array.isArray(corpo.alertas_dias)
        ? [...new Set(corpo.alertas_dias.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 90))]
        : [3, 1, 0];
      const clienteAuto = i.processo_id
        ? (await linha('SELECT cliente_id FROM processo_clientes WHERE processo_id = $1 ORDER BY cliente_id LIMIT 1', [i.processo_id]))?.cliente_id ?? null
        : null;
      const clienteId = inteiro(corpo.cliente_id, { campo: 'cliente' }) ?? clienteAuto;
      const resp = i.processo_id ? (await linha('SELECT responsavel_id FROM processos WHERE id = $1', [i.processo_id]))?.responsavel_id : null;
      const responsavel = await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }) ?? resp ?? u.id, u.conta_id);
      const tarefa = await transacao(async () => {
        const t = await linha(
          `INSERT INTO tarefas (titulo, descricao, vencimento, prazo_interno, prioridade, observacoes, alertas_dias, responsavel_id, cliente_id, processo_id, intimacao_id, criado_por)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
          [titulo, descricao, vencimento, prazoInterno, prioridade, observacoes, alertas, responsavel, clienteId, i.processo_id, id, u.id],
        );
        await query(
          `UPDATE intimacoes SET lida_em = COALESCE(lida_em, now()), lida_por = COALESCE(lida_por, $2),
            tratada_em = COALESCE(tratada_em, now()), tratada_por = COALESCE(tratada_por, $2),
            tratamento_tipo = 'atividades' WHERE id = $1`,
          [id, u.id],
        );
        return t;
      });
      return [201, { tarefa }];
    }
    if (r[2] === 'compromisso' && m === 'POST') {
      exigirJuridico(u);
      const tipo = opcao(corpo.tipo, ['audiencia', 'pericia', 'atendimento', 'outro'], { campo: 'tipo', padrao: 'audiencia' });
      const titulo = texto(corpo.titulo, { campo: 'título', max: 200, obrigatorio: true });
      const d = new Date(corpo.inicio);
      if (!corpo.inicio || Number.isNaN(d.getTime())) falha(400, 'Informe data e horário válidos.');
      const modalidade = opcao(corpo.modalidade, ['presencial', 'online', 'telefone'], { campo: 'modalidade', padrao: 'presencial' });
      const local = texto(corpo.local, { campo: 'local ou link', max: 500 });
      const observacoes = texto(corpo.observacoes, { campo: 'observações', max: 5000 });
      const instrucoes = texto(corpo.instrucoes, { campo: 'instruções ao cliente', max: 1000 });
      const prioridade = opcao(corpo.prioridade, ['normal', 'alta', 'urgente'], { campo: 'prioridade', padrao: 'normal' });
      const alertas = Array.isArray(corpo.alertas_dias)
        ? [...new Set(corpo.alertas_dias.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 90))]
        : [3, 1, 0];
      const clienteAuto = i.processo_id
        ? (await linha('SELECT cliente_id FROM processo_clientes WHERE processo_id = $1 ORDER BY cliente_id LIMIT 1', [i.processo_id]))?.cliente_id ?? null
        : null;
      const clienteId = inteiro(corpo.cliente_id, { campo: 'cliente' }) ?? clienteAuto;
      const resp = i.processo_id ? (await linha('SELECT responsavel_id FROM processos WHERE id = $1', [i.processo_id]))?.responsavel_id : null;
      const responsavel = await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }) ?? resp ?? u.id, u.conta_id);
      const compromisso = await transacao(async () => {
        const c = await linha(
          `INSERT INTO compromissos (tipo, titulo, cliente_id, processo_id, intimacao_id, responsavel_id, inicio, modalidade, local, observacoes, instrucoes, prioridade, alertas_dias, criado_por)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
          [tipo, titulo, clienteId, i.processo_id, id, responsavel, d.toISOString(), modalidade, local, observacoes, instrucoes, prioridade, alertas, u.id],
        );
        await query(
          `UPDATE intimacoes SET lida_em = COALESCE(lida_em, now()), lida_por = COALESCE(lida_por, $2),
            tratada_em = COALESCE(tratada_em, now()), tratada_por = COALESCE(tratada_por, $2),
            tratamento_tipo = 'atividades' WHERE id = $1`,
          [id, u.id],
        );
        return c;
      });
      return [201, { compromisso }];
    }
    if (r[2] === 'cadastrar-processo' && m === 'POST') {
      exigirAdvogado(u);
      return null; // tratado em rotas-processos (precisa do cadastro de processo)
    }
  }
  if (caminho === '/api/intimacoes/situacao' && m === 'GET') {
    const { fuso } = await lerAjustes();
    const hojeStr = hojeLocal(new Date(), fuso);
    const oabs = await linhas(
      `SELECT o.id, o.numero, o.uf, o.ultima_data, o.consultado_em, o.falhas_seguidas, o.ultimo_erro,
              us.nome AS usuario_nome,
              CASE WHEN o.ultima_data IS NULL THEN NULL ELSE ($1::date - o.ultima_data::date) END AS lacuna_dias
       FROM oabs_monitoradas o
       LEFT JOIN usuarios us ON us.id = o.usuario_id
       WHERE o.ativo
       ORDER BY o.falhas_seguidas DESC, o.ultima_data NULLS FIRST`,
      [hojeStr],
    );
    const procStats = await linha(
      `SELECT count(*) FILTER (WHERE monitorar AND arquivado_em IS NULL)::int AS monitorados,
              count(*) FILTER (WHERE monitorar AND arquivado_em IS NULL AND falhas_seguidas > 0)::int AS com_falha,
              max(sincronizado_em) AS ultima_sincronizacao
       FROM processos`,
    );
    const mniStats = await linha(
      `SELECT count(*)::int AS credenciais,
              count(*) FILTER (WHERE ultimo_erro IS NOT NULL)::int AS com_falha,
              max(ultimo_uso) AS ultimo_uso
       FROM credenciais_mni`,
    );
    const ultimaCapturaOk = oabs
      .filter((o) => o.consultado_em && (!o.falhas_seguidas || o.falhas_seguidas === 0))
      .map((o) => o.consultado_em)
      .sort()
      .pop() || null;
    const periodosNaoConsultados = oabs.filter((o) => o.ultima_data === null || Number(o.lacuna_dias) > 2 || Number(o.falhas_seguidas) > 0);
    const rotina = estadoDjen();
    return [200, {
      rotina,
      integridade: {
        data_referencia: hojeStr,
        ultima_captura_bem_sucedida: ultimaCapturaOk,
        oabs_monitoradas: oabs.map((o) => ({ ...o, consultando: consultandoDjen(`oab:${u.conta_id}:${o.id}`) })),
        periodos_nao_consultados: periodosNaoConsultados.length,
        fontes: [
          {
            chave: 'djen',
            nome: 'DJEN (Diário de Justiça Eletrônico Nacional)',
            monitoramento_automatico: true,
            status: oabs.some((o) => o.falhas_seguidas > 0) ? 'atencao' : 'operacional',
            ultima_captura: ultimaCapturaOk || rotina?.ultima_rodada || null,
            detalhe: `${oabs.length} OAB(s) ativa(s); ${oabs.filter((o) => o.falhas_seguidas > 0).length} com falha recente.`,
          },
          {
            chave: 'datajud',
            nome: 'DataJud (Andamentos Processuais CNJ)',
            monitoramento_automatico: true,
            status: (procStats?.com_falha || 0) > 0 ? 'atencao' : 'operacional',
            ultima_captura: procStats?.ultima_sincronizacao || null,
            detalhe: `${procStats?.monitorados || 0} processo(s) monitorado(s); ${procStats?.com_falha || 0} com falha.`,
          },
          {
            chave: 'mni',
            nome: 'MNI / PJe (Consulta e Peticionamento)',
            monitoramento_automatico: (mniStats?.credenciais || 0) > 0,
            status: (mniStats?.credenciais || 0) === 0 ? 'nao_configurado' : ((mniStats?.com_falha || 0) > 0 ? 'atencao' : 'operacional'),
            ultima_captura: mniStats?.ultimo_uso || null,
            detalhe: `${mniStats?.credenciais || 0} credencial(is) ativa(s); ${mniStats?.com_falha || 0} com erro.`,
          },
          {
            chave: 'domicilio_eletronico',
            nome: 'Domicílio Judicial Eletrônico (CNJ) e DJe estaduais fora do DJEN',
            monitoramento_automatico: false,
            status: 'consulta_manual',
            ultima_captura: null,
            detalhe: 'Consulta manual: não há captura automática integrada para o Domicílio Judicial Eletrônico nesta versão. Registre eventuais ocorrências manualmente no processo.',
          },
        ],
      },
    }];
  }
  if (caminho === '/api/intimacoes/reprocessar' && m === 'POST') {
    exigirAdvogado(u);
    const oabId = inteiro(corpo.oab_id, { campo: 'OAB' });
    const alvos = oabId
      ? await linhas('SELECT id, numero, uf FROM oabs_monitoradas WHERE id = $1 AND ativo', [oabId])
      : await linhas(`SELECT id, numero, uf FROM oabs_monitoradas WHERE ativo AND (falhas_seguidas > 0 OR ultima_data IS NULL OR ultima_data < CURRENT_DATE - 2)`);
    if (oabId && !alvos.length) falha(404, 'OAB não encontrada ou inativa.');
    const disparadas = [];
    for (const o of alvos) {
      const ok = emSegundoPlano(`oab:${u.conta_id}:${o.id}`, () => consultarOab(u.conta_id, o.id, { manual: true }));
      disparadas.push({ id: o.id, oab: `${o.numero}/${o.uf}`, iniciada: ok });
    }
    await registrarAuditoria({ usuario: u, acao: 'intimacao.reprocessar_captura', entidade: 'oab', detalhes: { disparadas } });
    return [202, { disparadas, mensagem: disparadas.length ? 'Reprocessamento iniciado em segundo plano.' : 'Nenhuma OAB com falha ou lacuna pendente.' }];
  }
  return null;
}

