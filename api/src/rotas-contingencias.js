// Rotas da Fase 4 — Contingências (CPC 25), Painel Consolidado e Gatilhos de Reavaliação de Risco.
import { linha, linhas, query, transacao } from './db.js';
import { data, falha, inteiro, opcao, texto } from './http.js';
import { exigirAdvogado, exigirJuridico } from './auth.js';
import { registrarAuditoria } from './auditoria.js';

const RISCOS = ['remota', 'possivel', 'provavel'];
const CICLOS = ['nenhum', 'mensal', 'trimestral', 'semestral'];
const GATILHOS = ['manual', 'sentenca', 'recurso', 'pericia', 'instrucao', 'ciclo'];
const ROTULO_GATILHO = {
  manual: 'Revisão manual de risco',
  sentenca: 'Reavaliação pós-sentença',
  recurso: 'Reavaliação pós-julgamento de recurso',
  pericia: 'Reavaliação pós-perícia',
  instrucao: 'Reavaliação após encerramento da instrução',
  ciclo: 'Revisão periódica de contingência',
};

function centavosNaoNegativos(v, campo) {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) falha(400, `${campo} inválido.`);
  return n;
}

function calcularProximaReavaliacao(dataBaseIso, ciclo) {
  if (!ciclo || ciclo === 'nenhum') return null;
  const d = new Date(`${dataBaseIso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const meses = ciclo === 'mensal' ? 1 : ciclo === 'trimestral' ? 3 : 6;
  d.setUTCMonth(d.getUTCMonth() + meses);
  return d.toISOString().slice(0, 10);
}

async function painelContingencias(u, params) {
  exigirJuridico(u);
  const clienteId = params.get('cliente_id') ? inteiro(params.get('cliente_id'), 'cliente_id') : null;
  const responsavelId = params.get('responsavel_id') ? inteiro(params.get('responsavel_id'), 'responsavel_id') : null;
  const carteira = params.get('carteira')?.trim() || null;
  const area = params.get('area')?.trim() || null;
  const fase = params.get('fase')?.trim() || null;
  const risco = params.get('risco') ? opcao(params.get('risco'), RISCOS, 'risco') : null;
  const dataBase = params.get('data_base') ? data(params.get('data_base'), 'data_base') : null;

  const conds = ['p.arquivado_em IS NULL'];
  const vals = [];
  const add = (sql, v) => { vals.push(v); conds.push(sql.replace('$?', `$${vals.length}`)); };

  if (clienteId) add('EXISTS (SELECT 1 FROM processo_clientes pc WHERE pc.processo_id = p.id AND pc.cliente_id = $? )', clienteId);
  if (responsavelId) add('p.responsavel_id = $?', responsavelId);
  if (carteira) add('c.carteira = $?', carteira);
  if (area) add('COALESCE(c.area, p.tribunal) = $?', area);
  if (fase) add('COALESCE(c.fase, p.classe) = $?', fase);
  if (risco) add('c.risco = $?', risco);
  if (dataBase) add('c.data_base <= $?::date', dataBase);

  const itens = await linhas(
    `SELECT c.*,
            p.numero_cnj, p.tribunal, COALESCE(c.area, p.tribunal) AS area, COALESCE(c.fase, p.classe) AS fase, p.classe, p.responsavel_id, ROUND(COALESCE(p.valor_causa, 0) * 100)::bigint AS valor_causa_centavos, p.nivel_sigilo,
            u.nome AS responsavel_nome,
            (SELECT cl.id FROM processo_clientes pc JOIN clientes cl ON cl.id = pc.cliente_id WHERE pc.processo_id = p.id ORDER BY cl.id LIMIT 1) AS cliente_id,
            (SELECT cl.nome FROM processo_clientes pc JOIN clientes cl ON cl.id = pc.cliente_id WHERE pc.processo_id = p.id ORDER BY cl.id LIMIT 1) AS cliente_nome,
            (c.proxima_reavaliacao IS NOT NULL AND c.proxima_reavaliacao <= CURRENT_DATE) AS precisa_reavaliacao
     FROM processo_contingencias c
     JOIN processos p ON p.id = c.processo_id
     LEFT JOIN usuarios u ON u.id = p.responsavel_id
     WHERE ${conds.join(' AND ')}
     ORDER BY CASE c.risco WHEN 'provavel' THEN 1 WHEN 'possivel' THEN 2 ELSE 3 END, c.exposicao_centavos DESC, p.id DESC`,
    vals,
  );

  // Consolidação CPC 25: provisão contábil é independente da exposição bruta, e garantias/depósitos nunca são somados duas vezes.
  const resumo = {
    total_processos: itens.length,
    exposicao_provavel_centavos: 0,
    exposicao_possivel_centavos: 0,
    exposicao_remota_centavos: 0,
    exposicao_total_centavos: 0,
    provisao_contabil_centavos: 0,
    depositos_garantias_centavos: 0,
    exposicao_liquida_provavel_centavos: 0,
    estimativa_acordo_centavos: 0,
    pendentes_reavaliacao: 0,
  };

  const mapClientes = new Map();
  const mapCarteiras = new Map();
  const mapAreas = new Map();
  const porRisco = {
    provavel: { quantidade: 0, exposicao_centavos: 0, provisao_centavos: 0, depositos_centavos: 0 },
    possivel: { quantidade: 0, exposicao_centavos: 0, provisao_centavos: 0, depositos_centavos: 0 },
    remota: { quantidade: 0, exposicao_centavos: 0, provisao_centavos: 0, depositos_centavos: 0 },
  };

  const acumular = (mapa, chave, rotulo, item) => {
    const k = chave || 'sem_vinculo';
    const cur = mapa.get(k) || { chave: k, nome: rotulo || 'Não informado', processos: 0, exposicao_centavos: 0, provisao_centavos: 0, depositos_centavos: 0 };
    cur.processos += 1;
    cur.exposicao_centavos += Number(item.exposicao_centavos || 0);
    cur.provisao_centavos += Number(item.provisao_centavos || 0);
    cur.depositos_centavos += Number(item.depositos_centavos || 0);
    mapa.set(k, cur);
  };

  for (const it of itens) {
    const exp = Number(it.exposicao_centavos || 0);
    const prov = Number(it.provisao_centavos || 0);
    const dep = Number(it.depositos_centavos || 0);
    const est = Number(it.estimativa_acordo_centavos || 0);

    resumo.exposicao_total_centavos += exp;
    resumo.provisao_contabil_centavos += prov;
    resumo.depositos_garantias_centavos += dep;
    resumo.estimativa_acordo_centavos += est;
    if (it.precisa_reavaliacao) resumo.pendentes_reavaliacao += 1;

    if (it.risco === 'provavel') resumo.exposicao_provavel_centavos += exp;
    else if (it.risco === 'possivel') resumo.exposicao_possivel_centavos += exp;
    else resumo.exposicao_remota_centavos += exp;

    const rBucket = porRisco[it.risco];
    if (rBucket) {
      rBucket.quantidade += 1;
      rBucket.exposicao_centavos += exp;
      rBucket.provisao_centavos += prov;
      rBucket.depositos_centavos += dep;
    }

    acumular(mapClientes, it.cliente_id ? String(it.cliente_id) : 'sem_cliente', it.cliente_nome || 'Sem cliente vinculado', it);
    acumular(mapCarteiras, it.carteira || 'sem_carteira', it.carteira || 'Sem carteira', it);
    acumular(mapAreas, it.area || 'sem_area', it.area || 'Sem área', it);
  }
  resumo.exposicao_liquida_provavel_centavos = Math.max(0, resumo.exposicao_provavel_centavos - resumo.depositos_garantias_centavos);

  const [clientesOp, carteirasOp, areasOp, fasesOp, respOp] = await Promise.all([
    linhas('SELECT id, nome FROM clientes ORDER BY nome LIMIT 200'),
    linhas('SELECT DISTINCT carteira FROM processo_contingencias WHERE carteira IS NOT NULL AND carteira <> \'\' ORDER BY carteira'),
    linhas('SELECT DISTINCT area FROM (SELECT area FROM processo_contingencias WHERE area IS NOT NULL AND area <> \'\' UNION SELECT tribunal AS area FROM processos WHERE tribunal IS NOT NULL AND tribunal <> \'\') t ORDER BY area'),
    linhas('SELECT DISTINCT fase FROM (SELECT fase FROM processo_contingencias WHERE fase IS NOT NULL AND fase <> \'\' UNION SELECT classe AS fase FROM processos WHERE classe IS NOT NULL AND classe <> \'\') t ORDER BY fase'),
    linhas('SELECT id, nome FROM usuarios WHERE ativo = true ORDER BY nome'),
  ]);

  return {
    resumo,
    por_risco: porRisco,
    por_cliente: [...mapClientes.values()].sort((a, b) => b.exposicao_centavos - a.exposicao_centavos),
    por_carteira: [...mapCarteiras.values()].sort((a, b) => b.exposicao_centavos - a.exposicao_centavos),
    por_area: [...mapAreas.values()].sort((a, b) => b.exposicao_centavos - a.exposicao_centavos),
    itens: itens.map((i) => ({
      ...i,
      valor_atualizado_centavos: Number(i.valor_atualizado_centavos || 0),
      exposicao_centavos: Number(i.exposicao_centavos || 0),
      provisao_centavos: Number(i.provisao_centavos || 0),
      condenacao_centavos: Number(i.condenacao_centavos || 0),
      depositos_centavos: Number(i.depositos_centavos || 0),
      estimativa_acordo_centavos: Number(i.estimativa_acordo_centavos || 0),
      valor_causa_centavos: Number(i.valor_causa_centavos || 0),
    })),
    filtros_opcoes: {
      clientes: clientesOp,
      carteiras: carteirasOp.map((x) => x.carteira),
      areas: areasOp.map((x) => x.area),
      fases: fasesOp.map((x) => x.fase),
      responsaveis: respOp,
    },
  };
}

export async function rotasContingencias(req, caminho, corpo, u, params) {
  if (caminho === '/api/contingencias' && req.method === 'GET') {
    return [200, await painelContingencias(u, params)];
  }

  let m = caminho.match(/^\/api\/processos\/(\d+)\/contingencia$/);
  if (m && req.method === 'GET') {
    exigirJuridico(u);
    const processoId = inteiro(m[1], 'processo');
    const proc = await linha('SELECT id, numero_cnj, ROUND(COALESCE(valor_causa, 0) * 100)::bigint AS valor_causa_centavos, tribunal AS area, classe AS fase, responsavel_id FROM processos WHERE id = $1', [processoId]);
    if (!proc) falha(404, 'Processo não encontrado.');
    const cont = await linha(
      `SELECT c.*, u.nome AS avaliado_por_nome
       FROM processo_contingencias c
       LEFT JOIN usuarios u ON u.id = c.avaliado_por
       WHERE c.processo_id = $1`,
      [processoId],
    );
    const historico = await linhas(
      `SELECT h.*, u.nome AS usuario_nome
       FROM processo_contingencia_historico h
       LEFT JOIN usuarios u ON u.id = h.usuario_id
       WHERE h.processo_id = $1
       ORDER BY h.criado_em DESC, h.id DESC`,
      [processoId],
    );
    return [200, { processo: proc, contingencia: cont, historico }];
  }

  if (m && req.method === 'PUT') {
    exigirAdvogado(u);
    const processoId = inteiro(m[1], 'processo');
    const proc = await linha('SELECT id, numero_cnj FROM processos WHERE id = $1', [processoId]);
    if (!proc) falha(404, 'Processo não encontrado.');

    const risco = opcao(corpo?.risco, RISCOS, 'risco');
    const valorAtualizado = centavosNaoNegativos(corpo?.valor_atualizado_centavos, 'valor_atualizado_centavos');
    const exposicao = centavosNaoNegativos(corpo?.exposicao_centavos, 'exposicao_centavos');
    const provisao = centavosNaoNegativos(corpo?.provisao_centavos, 'provisao_centavos');
    const condenacao = centavosNaoNegativos(corpo?.condenacao_centavos, 'condenacao_centavos');
    const depositos = centavosNaoNegativos(corpo?.depositos_centavos, 'depositos_centavos');
    const estimativaAcordo = centavosNaoNegativos(corpo?.estimativa_acordo_centavos, 'estimativa_acordo_centavos');
    const tipoGarantia = texto(corpo?.tipo_garantia, 'tipo_garantia', 120);
    const carteira = texto(corpo?.carteira, 'carteira', 120);
    const area = texto(corpo?.area, 'area', 120);
    const fase = texto(corpo?.fase, 'fase', 120);
    const objeto = texto(corpo?.objeto, 'objeto', 500);
    const perspectiva = texto(corpo?.perspectiva_encerramento, 'perspectiva_encerramento', 120);
    const dataBase = corpo?.data_base ? data(corpo.data_base, 'data_base') : new Date().toISOString().slice(0, 10);
    const ciclo = corpo?.ciclo_reavaliacao ? opcao(corpo.ciclo_reavaliacao, CICLOS, 'ciclo_reavaliacao') : 'trimestral';
    const proximaReav = corpo?.proxima_reavaliacao
      ? data(corpo.proxima_reavaliacao, 'proxima_reavaliacao')
      : calcularProximaReavaliacao(dataBase, ciclo);
    const justificativa = texto(corpo?.justificativa, 'justificativa', 2000);
    const gatilho = corpo?.gatilho ? opcao(corpo.gatilho, GATILHOS, 'gatilho') : 'manual';
    const motivo = texto(corpo?.motivo, 'motivo', 500);

    const resultado = await transacao(async () => {
      const anterior = await linha('SELECT * FROM processo_contingencias WHERE processo_id = $1 FOR UPDATE', [processoId]);
      if (anterior && !motivo) falha(400, 'Informe o motivo da alteração de risco ou provisão.');

      const cont = anterior
        ? await linha(
            `UPDATE processo_contingencias
             SET risco = $2, valor_atualizado_centavos = $3, exposicao_centavos = $4, provisao_centavos = $5,
                 condenacao_centavos = $6, depositos_centavos = $7, tipo_garantia = $8, estimativa_acordo_centavos = $9,
                 carteira = $10, area = $11, fase = $12, objeto = $13, perspectiva_encerramento = $14, data_base = $15::date,
                 ciclo_reavaliacao = $16, proxima_reavaliacao = $17::date, justificativa = $18,
                 avaliado_por = $19, avaliado_em = now(), atualizado_em = now()
             WHERE id = $1
             RETURNING *`,
            [
              anterior.id, risco, valorAtualizado, exposicao, provisao, condenacao, depositos, tipoGarantia,
              estimativaAcordo, carteira, area, fase, objeto, perspectiva, dataBase, ciclo, proximaReav, justificativa, u.id,
            ],
          )
        : await linha(
            `INSERT INTO processo_contingencias (
               processo_id, risco, valor_atualizado_centavos, exposicao_centavos, provisao_centavos,
               condenacao_centavos, depositos_centavos, tipo_garantia, estimativa_acordo_centavos,
               carteira, area, fase, objeto, perspectiva_encerramento, data_base, ciclo_reavaliacao,
               proxima_reavaliacao, justificativa, avaliado_por
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::date,$16,$17::date,$18,$19)
             RETURNING *`,
            [
              processoId, risco, valorAtualizado, exposicao, provisao, condenacao, depositos, tipoGarantia,
              estimativaAcordo, carteira, area, fase, objeto, perspectiva, dataBase, ciclo, proximaReav, justificativa, u.id,
            ],
          );

      await query(
        `INSERT INTO processo_contingencia_historico (
           contingencia_id, processo_id, risco_anterior, risco_novo,
           exposicao_anterior_centavos, exposicao_nova_centavos,
           provisao_anterior_centavos, provisao_nova_centavos,
           motivo, gatilho, usuario_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          cont.id,
          processoId,
          anterior ? anterior.risco : null,
          risco,
          anterior ? Number(anterior.exposicao_centavos) : null,
          exposicao,
          anterior ? Number(anterior.provisao_centavos) : null,
          provisao,
          motivo || 'Avaliação inicial de contingência (CPC 25)',
          gatilho,
          u.id,
        ],
      );

      await registrarAuditoria(req, u, {
        acao: anterior ? 'contingencia.atualizar' : 'contingencia.criar',
        entidade: 'processo_contingencia',
        entidade_id: cont.id,
        motivo: motivo || 'Avaliação inicial de contingência',
        depois: { processo_id: processoId, risco, exposicao_centavos: exposicao, provisao_centavos: provisao },
      });

      return cont;
    });

    return [200, { contingencia: resultado }];
  }

  m = caminho.match(/^\/api\/processos\/(\d+)\/contingencia\/reavaliar$/);
  if (m && req.method === 'POST') {
    exigirJuridico(u);
    const processoId = inteiro(m[1], 'processo');
    const proc = await linha('SELECT id, numero_cnj, responsavel_id FROM processos WHERE id = $1', [processoId]);
    if (!proc) falha(404, 'Processo não encontrado.');

    const gatilho = corpo?.gatilho ? opcao(corpo.gatilho, GATILHOS, 'gatilho') : 'manual';
    const respId = corpo?.responsavel_id ? inteiro(corpo.responsavel_id, 'responsavel_id') : (proc.responsavel_id || u.id);
    const vencimento = corpo?.vencimento
      ? data(corpo.vencimento, 'vencimento')
      : new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
    const observacoes = texto(corpo?.observacoes, 'observacoes', 500);
    const titulo = `${ROTULO_GATILHO[gatilho]} · ${proc.numero_cnj}`;
    const descricao = observacoes || 'Revisar classificação de risco (remota/possível/provável), exposição e provisão CPC 25. Decisão final exclusiva do advogado.';

    const tarefa = await linha(
      `INSERT INTO tarefas (titulo, descricao, vencimento, prioridade, responsavel_id, processo_id, criado_por)
       VALUES ($1, $2, $3::date, 'alta', $4, $5, $6)
       RETURNING *`,
      [titulo, descricao, vencimento, respId, processoId, u.id],
    );

    await registrarAuditoria(req, u, {
      acao: 'contingencia.solicitar_reavaliacao',
      entidade: 'tarefa',
      entidade_id: tarefa.id,
      motivo: `Gatilho: ${gatilho}`,
      depois: { processo_id: processoId, gatilho, responsavel_id: respId },
    });

    return [201, { tarefa }];
  }

  return null;
}
