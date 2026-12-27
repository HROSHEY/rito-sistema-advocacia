// Visões só de leitura do painel: financeiro único, relatórios e busca global.
// Só lê o que as rotas existentes já mostram, dentro da RLS do escritório (comConta) e com as mesmas
// exigências de papel: financeiro = quem fatura; jurídico (processos, prazos, peças, documentos) = papel jurídico.
import { linha, linhas } from './db.js';
import { data, falha, inteiro, opcao, texto } from './http.js';
import { ehJuridico } from './auth.js';
import { exigirFaturar } from './rotas-cobranca.js';
import { hoje } from './datas.js';
import { gerarPdfRelatorio, gerarXlsx } from './exportacao.js';

const escLike = (s) => s.replace(/[%_\\]/g, '\\$&');
const n = (v) => Number(v || 0);

function periodo(params, mesesPadrao = 6) {
  const hojeIso = hoje();
  const ate = data(params.get('ate'), { campo: 'até' }) || hojeIso;
  let de = data(params.get('de'), { campo: 'de' });
  if (!de) {
    const d = new Date(`${ate.slice(0, 7)}-01T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - (mesesPadrao - 1));
    de = d.toISOString().slice(0, 10);
  }
  if (de > ate) falha(400, 'O início do período vem depois do fim.');
  return { de, ate, hojeIso };
}

// meses entre de e ate, no formato AAAA-MM (para os gráficos não pularem mês sem movimento)
function mesesEntre(de, ate) {
  const out = [];
  const d = new Date(`${de.slice(0, 7)}-01T12:00:00Z`);
  const fim = ate.slice(0, 7);
  while (d.toISOString().slice(0, 7) <= fim && out.length < 37) {
    out.push(d.toISOString().slice(0, 7));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}
const porMes = (meses, rows, campo = 'total') => {
  const m = new Map(rows.map((r) => [r.mes, n(r[campo])]));
  return meses.map((mes) => ({ mes, valor: m.get(mes) || 0 }));
};

async function financeiro(u, params) {
  await exigirFaturar(u);
  const { de, ate, hojeIso } = periodo(params);
  const meses = mesesEntre(de, ate);

  const contratos = await linha(`
    WITH h AS (
      SELECT h.id, h.situacao, h.valor_total_centavos::bigint AS total, h.vencimento,
        COALESCE((SELECT sum(pg.valor_centavos) FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id), 0)::bigint AS recebido
      FROM honorarios h WHERE h.situacao <> 'cancelado')
    SELECT count(*)::int AS contratos,
      COALESCE(sum(total), 0)::bigint AS combinado,
      COALESCE(sum(recebido), 0)::bigint AS recebido,
      COALESCE(sum(GREATEST(total - recebido, 0)) FILTER (WHERE situacao = 'aberto'), 0)::bigint AS a_receber,
      COALESCE(sum(GREATEST(total - recebido, 0)) FILTER (WHERE situacao = 'aberto' AND vencimento < $1::date), 0)::bigint AS atrasado,
      count(*) FILTER (WHERE situacao = 'aberto' AND vencimento < $1::date AND total > recebido)::int AS contratos_atrasados
    FROM h`, [hojeIso]);

  const entradasMes = await linhas(`SELECT to_char(data_pagamento, 'YYYY-MM') AS mes, sum(valor_centavos)::bigint AS total
    FROM honorarios_pagamentos WHERE data_pagamento BETWEEN $1 AND $2 GROUP BY 1`, [de, ate]);
  const saidasMes = await linhas(`SELECT to_char(data, 'YYYY-MM') AS mes, sum(valor_centavos)::bigint AS total
    FROM despesas WHERE data BETWEEN $1 AND $2 AND situacao <> 'glosado' GROUP BY 1`, [de, ate]);
  const faturadoMes = await linhas(`SELECT to_char(emitida_em, 'YYYY-MM') AS mes, sum(valor_total_centavos)::bigint AS total
    FROM faturas WHERE situacao = 'emitida' AND emitida_em::date BETWEEN $1 AND $2 GROUP BY 1`, [de, ate]);

  const mesAtual = hojeIso.slice(0, 7);
  const doMes = (rows) => n(rows.find((r) => r.mes === mesAtual)?.total);

  const horas = await linha(`SELECT
      COALESCE(sum(minutos) FILTER (WHERE situacao = 'aberto'), 0)::int AS minutos_a_revisar,
      COALESCE(sum(minutos) FILTER (WHERE situacao = 'aprovado' AND faturavel), 0)::int AS minutos_a_faturar,
      COALESCE(sum((minutos::numeric / 60) * COALESCE(valor_hora_centavos, 0)) FILTER (WHERE situacao = 'aprovado' AND faturavel), 0)::bigint AS valor_a_faturar
    FROM apontamentos`);
  const despesasAbertas = await linha(`SELECT count(*)::int AS qtd, COALESCE(sum(valor_centavos), 0)::bigint AS total
    FROM despesas WHERE situacao = 'aberto'`);

  // lançamentos: entradas (pagamentos), saídas (despesas) e faturas emitidas, do mais novo para o mais velho
  const lancamentos = await linhas(`
    SELECT * FROM (
      SELECT 'entrada' AS tipo, pg.id, pg.data_pagamento AS data, pg.valor_centavos::bigint AS valor,
        h.descricao, c.nome AS cliente_nome, h.cliente_id, pg.forma AS detalhe, 'recebido' AS situacao
      FROM honorarios_pagamentos pg JOIN honorarios h ON h.id = pg.honorario_id LEFT JOIN clientes c ON c.id = h.cliente_id
      WHERE pg.data_pagamento BETWEEN $1 AND $2
      UNION ALL
      SELECT 'saida', d.id, d.data, d.valor_centavos::bigint, d.descricao, c.nome, cs.cliente_id,
        COALESCE(td.nome, 'Despesa'), d.situacao
      FROM despesas d JOIN casos cs ON cs.id = d.caso_id LEFT JOIN clientes c ON c.id = cs.cliente_id
      LEFT JOIN tipos_despesa td ON td.id = d.tipo_despesa_id
      WHERE d.data BETWEEN $1 AND $2 AND d.situacao <> 'glosado'
      UNION ALL
      SELECT 'fatura', f.id, f.emitida_em::date, f.valor_total_centavos::bigint, 'Fatura nº ' || f.numero, c.nome, f.cliente_id,
        cs.titulo, f.situacao
      FROM faturas f JOIN casos cs ON cs.id = f.caso_id LEFT JOIN clientes c ON c.id = f.cliente_id
      WHERE f.emitida_em::date BETWEEN $1 AND $2
    ) x ORDER BY data DESC, id DESC LIMIT 500`, [de, ate]);

  const aReceber = await linhas(`
    SELECT h.id, h.descricao, h.vencimento, h.modalidade, c.nome AS cliente_nome, h.cliente_id,
      GREATEST(h.valor_total_centavos - COALESCE((SELECT sum(pg.valor_centavos) FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id), 0), 0)::bigint AS saldo
    FROM honorarios h LEFT JOIN clientes c ON c.id = h.cliente_id
    WHERE h.situacao = 'aberto'
    ORDER BY h.vencimento NULLS LAST, h.id LIMIT 200`);

  return {
    periodo: { de, ate },
    totais: {
      combinado_centavos: n(contratos.combinado),
      recebido_centavos: n(contratos.recebido),
      a_receber_centavos: n(contratos.a_receber),
      atrasado_centavos: n(contratos.atrasado),
      contratos: contratos.contratos,
      contratos_atrasados: contratos.contratos_atrasados,
      recebido_mes_centavos: doMes(entradasMes),
      despesas_mes_centavos: doMes(saidasMes),
      faturado_mes_centavos: doMes(faturadoMes),
      horas_a_revisar_min: horas.minutos_a_revisar,
      horas_a_faturar_min: horas.minutos_a_faturar,
      valor_a_faturar_centavos: n(horas.valor_a_faturar),
      despesas_abertas: despesasAbertas.qtd,
      despesas_abertas_centavos: n(despesasAbertas.total),
    },
    serie: meses.map((mes, i) => ({
      mes,
      entradas_centavos: porMes(meses, entradasMes)[i].valor,
      saidas_centavos: porMes(meses, saidasMes)[i].valor,
      faturado_centavos: porMes(meses, faturadoMes)[i].valor,
    })),
    lancamentos: lancamentos.map((l) => ({ ...l, valor: n(l.valor), data: String(l.data instanceof Date ? l.data.toISOString() : l.data).slice(0, 10) })),
    a_receber: aReceber.map((r) => ({
      ...r, saldo: n(r.saldo), vencimento: r.vencimento ? String(r.vencimento instanceof Date ? r.vencimento.toISOString() : r.vencimento).slice(0, 10) : null,
      atrasado: !!r.vencimento && String(r.vencimento instanceof Date ? r.vencimento.toISOString() : r.vencimento).slice(0, 10) < hojeIso,
    })).filter((r) => r.saldo > 0),
  };
}

async function relatorios(u, params) {
  const { de, ate, hojeIso } = periodo(params);
  const meses = mesesEntre(de, ate);
  const clienteId = inteiro(params.get('cliente_id'), { campo: 'cliente' }) || null;
  const responsavelId = inteiro(params.get('responsavel_id'), { campo: 'responsável' }) || null;
  const area = texto(params.get('area'), { campo: 'área', max: 80 }) || null;
  const out = { periodo: { de, ate }, meses, filtros: { cliente_id: clienteId, responsavel_id: responsavelId, area } };

  // opções de filtros para a tela
  const responsaveis = await linhas(`SELECT id, nome FROM usuarios WHERE ativo = true ORDER BY lower(nome)`);
  const areasRows = await linhas(`SELECT DISTINCT area FROM casos WHERE area IS NOT NULL AND btrim(area) <> '' ORDER BY area`).catch(() => []);
  const tribsRows = await linhas(`SELECT DISTINCT upper(tribunal) AS area FROM processos WHERE tribunal IS NOT NULL AND btrim(tribunal) <> '' ORDER BY 1`).catch(() => []);
  const clientesOpt = await linhas(`SELECT id, nome FROM clientes WHERE ativo = true ORDER BY lower(nome) LIMIT 200`);
  out.filtros_opcoes = {
    responsaveis,
    areas: [...new Set([...areasRows.map((a) => a.area), ...tribsRows.map((t) => t.area)])],
    clientes: clientesOpt,
  };

  // clientes e contatos (todo mundo da equipe vê)
  const novosClientes = await linhas(`SELECT to_char(criado_em, 'YYYY-MM') AS mes, count(*)::int AS total
    FROM clientes WHERE criado_em::date BETWEEN $1 AND $2 GROUP BY 1`, [de, ate]);
  const leads = await linhas(`SELECT origem, situacao, count(*)::int AS total FROM leads
    WHERE criado_em::date BETWEEN $1 AND $2 GROUP BY 1, 2`, [de, ate]).catch(() => []);
  const totClientes = await linha(`SELECT count(*) FILTER (WHERE ativo)::int AS ativos, count(*)::int AS todos FROM clientes`);
  out.clientes = {
    ativos: totClientes.ativos, todos: totClientes.todos,
    novos_por_mes: porMes(meses, novosClientes),
    leads_por_origem: Object.values(leads.reduce((acc, l) => {
      const a = acc[l.origem] || (acc[l.origem] = { origem: l.origem, total: 0, convertidos: 0 });
      a.total += l.total; if (l.situacao === 'virou_cliente') a.convertidos += l.total;
      return acc;
    }, {})),
  };

  if (ehJuridico(u)) {
    const filtroPrazo = `($4::int IS NULL OR z.cliente_id = $4)
      AND ($5::int IS NULL OR z.responsavel_id = $5)
      AND ($6::text IS NULL OR EXISTS (
        SELECT 1 FROM processos p LEFT JOIN casos cs ON cs.id = p.caso_id
        WHERE p.id = z.processo_id AND (cs.area = $6 OR upper(p.tribunal) = upper($6))
      ))`;
    const prazos = await linha(`SELECT
        count(*) FILTER (WHERE z.situacao = 'cumprido' AND COALESCE(z.cumprido_em::date, z.vencimento) BETWEEN $1 AND $2)::int AS cumpridos,
        count(*) FILTER (WHERE z.situacao = 'cumprido' AND COALESCE(z.cumprido_em::date, z.vencimento) BETWEEN $1 AND $2 AND z.cumprido_em::date <= z.vencimento)::int AS no_prazo,
        count(*) FILTER (WHERE z.situacao = 'cumprido' AND z.prazo_interno IS NOT NULL AND COALESCE(z.cumprido_em::date, z.vencimento) BETWEEN $1 AND $2)::int AS total_com_prazo_interno,
        count(*) FILTER (WHERE z.situacao = 'cumprido' AND z.prazo_interno IS NOT NULL AND COALESCE(z.cumprido_em::date, z.vencimento) BETWEEN $1 AND $2 AND COALESCE(z.cumprido_em::date, z.vencimento) <= z.prazo_interno)::int AS no_prazo_interno,
        count(*) FILTER (WHERE z.situacao = 'perdido' AND z.vencimento BETWEEN $1 AND $2)::int AS perdidos,
        count(*) FILTER (WHERE z.situacao = 'aberto')::int AS abertos,
        count(*) FILTER (WHERE z.situacao = 'aberto' AND z.vencimento < $3::date)::int AS atrasados,
        count(*) FILTER (WHERE z.situacao = 'aberto' AND z.etapa = 'aguardando_revisao')::int AS aguardando_revisao,
        count(*) FILTER (WHERE z.situacao = 'aberto' AND z.conferido_em IS NULL)::int AS sem_conferencia
      FROM prazos z WHERE ${filtroPrazo}`, [de, ate, hojeIso, clienteId, responsavelId, area]);
    const prazosMes = await linhas(`SELECT to_char(z.vencimento, 'YYYY-MM') AS mes,
        count(*) FILTER (WHERE z.situacao = 'cumprido')::int AS cumpridos,
        count(*) FILTER (WHERE z.situacao = 'perdido' OR (z.situacao = 'aberto' AND z.vencimento < $3::date))::int AS perdidos
      FROM prazos z WHERE z.vencimento BETWEEN $1 AND $2 AND ${filtroPrazo} GROUP BY 1`, [de, ate, hojeIso, clienteId, responsavelId, area]);
    const porPessoa = await linhas(`SELECT COALESCE(us.nome, 'Sem responsável') AS nome,
        count(*) FILTER (WHERE z.situacao = 'cumprido')::int AS cumpridos,
        count(*) FILTER (WHERE z.situacao = 'aberto')::int AS abertos,
        count(*) FILTER (WHERE z.situacao = 'aberto' AND z.vencimento < $3::date)::int AS atrasados,
        count(*) FILTER (WHERE z.situacao = 'perdido')::int AS perdidos,
        count(*) FILTER (WHERE z.situacao = 'aberto' AND z.etapa = 'aguardando_revisao')::int AS aguardando_revisao
      FROM prazos z LEFT JOIN usuarios us ON us.id = z.responsavel_id
      WHERE (z.situacao = 'aberto' OR z.vencimento BETWEEN $1 AND $2) AND ${filtroPrazo}
      GROUP BY 1 ORDER BY 3 DESC, 2 DESC`, [de, ate, hojeIso, clienteId, responsavelId, area]);
    const processos = await linhas(`SELECT COALESCE(upper(p.tribunal), '—') AS tribunal, count(*)::int AS total,
        count(*) FILTER (WHERE p.arquivado_em IS NULL)::int AS ativos
      FROM processos p LEFT JOIN casos cs ON cs.id = p.caso_id
      WHERE ($1::text IS NULL OR cs.area = $1 OR upper(p.tribunal) = upper($1))
        AND ($2::int IS NULL OR EXISTS (SELECT 1 FROM processo_clientes pc WHERE pc.processo_id = p.id AND pc.cliente_id = $2))
      GROUP BY 1 ORDER BY 2 DESC`, [area, clienteId]);
    out.prazos = {
      ...prazos,
      taxa_no_prazo: prazos.cumpridos ? Math.round((prazos.no_prazo / prazos.cumpridos) * 1000) / 10 : null,
      taxa_prazo_interno: prazos.total_com_prazo_interno ? Math.round((prazos.no_prazo_interno / prazos.total_com_prazo_interno) * 1000) / 10 : null,
      por_mes: meses.map((mes) => {
        const r = prazosMes.find((x) => x.mes === mes);
        return { mes, cumpridos: r?.cumpridos || 0, perdidos: r?.perdidos || 0 };
      }),
      por_pessoa: porPessoa,
    };
    out.processos = { por_tribunal: processos, total: processos.reduce((s, p) => s + p.total, 0), ativos: processos.reduce((s, p) => s + p.ativos, 0) };

    const pubResumo = await linha(`SELECT
        count(*) FILTER (WHERE i.tratada_em IS NULL)::int AS nao_tratadas,
        count(*) FILTER (WHERE i.tratada_em IS NOT NULL AND COALESCE(i.tratamento_tipo, 'atividades') = 'atividades')::int AS tratadas,
        count(*) FILTER (WHERE i.tratada_em IS NOT NULL AND i.tratamento_tipo = 'ciencia_simples')::int AS ciencia_simples,
        count(*) FILTER (WHERE COALESCE(i.data_publicacao, i.criado_em::date) BETWEEN $1 AND $2)::int AS no_periodo
      FROM intimacoes i
      WHERE ($3::text IS NULL OR EXISTS (
        SELECT 1 FROM processos p LEFT JOIN casos cs ON cs.id = p.caso_id
        WHERE p.id = i.processo_id AND (cs.area = $3 OR upper(p.tribunal) = upper($3))
      ))`, [de, ate, area]);
    const pubSemana = await linhas(`SELECT
        to_char(date_trunc('week', COALESCE(i.data_publicacao, i.criado_em::date)::timestamp), 'YYYY-MM-DD') AS semana,
        count(*)::int AS recebidas,
        count(*) FILTER (WHERE i.tratada_em IS NOT NULL)::int AS tratadas
      FROM intimacoes i
      WHERE COALESCE(i.data_publicacao, i.criado_em::date) BETWEEN $1 AND $2
        AND ($3::text IS NULL OR EXISTS (
          SELECT 1 FROM processos p LEFT JOIN casos cs ON cs.id = p.caso_id
          WHERE p.id = i.processo_id AND (cs.area = $3 OR upper(p.tribunal) = upper($3))
        ))
      GROUP BY 1 ORDER BY 1 ASC`, [de, ate, area]);
    out.publicacoes = { ...pubResumo, por_semana: pubSemana };
  }

  // produtividade (horas) e financeiro: só para quem fatura
  let fatura = true;
  try { await exigirFaturar(u); } catch { fatura = false; }
  if (fatura) {
    const horasPessoa = await linhas(`SELECT us.nome, sum(a.minutos)::int AS minutos,
        sum(a.minutos) FILTER (WHERE a.faturavel)::int AS faturaveis,
        sum(a.minutos) FILTER (WHERE a.situacao IN ('aprovado', 'faturado'))::int AS aprovados
      FROM apontamentos a JOIN usuarios us ON us.id = a.usuario_id
      WHERE a.data BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC`, [de, ate]);
    const horasMes = await linhas(`SELECT to_char(data, 'YYYY-MM') AS mes, sum(minutos)::int AS total
      FROM apontamentos WHERE data BETWEEN $1 AND $2 GROUP BY 1`, [de, ate]);
    const receitaCliente = await linhas(`SELECT c.nome, sum(pg.valor_centavos)::bigint AS total
      FROM honorarios_pagamentos pg JOIN honorarios h ON h.id = pg.honorario_id JOIN clientes c ON c.id = h.cliente_id
      WHERE pg.data_pagamento BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, [de, ate]);
    const entradasMes = await linhas(`SELECT to_char(data_pagamento, 'YYYY-MM') AS mes, sum(valor_centavos)::bigint AS total
      FROM honorarios_pagamentos WHERE data_pagamento BETWEEN $1 AND $2 GROUP BY 1`, [de, ate]);
    const saidasMes = await linhas(`SELECT to_char(data, 'YYYY-MM') AS mes, sum(valor_centavos)::bigint AS total
      FROM despesas WHERE data BETWEEN $1 AND $2 AND situacao <> 'glosado' GROUP BY 1`, [de, ate]);
    out.produtividade = { por_pessoa: horasPessoa.map((h) => ({ ...h, faturaveis: h.faturaveis || 0, aprovados: h.aprovados || 0 })), por_mes: porMes(meses, horasMes) };
    out.financeiro = {
      entradas_por_mes: porMes(meses, entradasMes),
      saidas_por_mes: porMes(meses, saidasMes),
      receita_por_cliente: receitaCliente.map((r) => ({ nome: r.nome, total: n(r.total) })),
    };
  }
  return out;
}

async function buscaGlobal(u, params) {
  const q = texto(params.get('q'), { campo: 'busca', max: 100 }) || '';
  const limite = inteiro(params.get('limite'), { campo: 'limite', min: 1, max: 20 }) || 6;
  if (q.trim().length < 2) return { q, grupos: [] };
  const like = `%${escLike(q.trim())}%`;
  const dig = q.replace(/\D/g, '');
  const likeDig = dig.length >= 3 ? `%${dig}%` : null;
  const grupos = [];

  const clientes = await linhas(`SELECT id, nome, tipo_pessoa, cpf_cnpj, telefone, ativo FROM clientes
    WHERE nome ILIKE $1 OR email ILIKE $1 OR ($2::text IS NOT NULL AND (regexp_replace(COALESCE(cpf_cnpj, ''), '\\D', '', 'g') LIKE $2 OR regexp_replace(COALESCE(telefone, ''), '\\D', '', 'g') LIKE $2))
    ORDER BY ativo DESC, lower(nome) LIMIT $3`, [like, likeDig, limite]);
  if (clientes.length) grupos.push({ tipo: 'clientes', itens: clientes.map((c) => ({ id: c.id, titulo: c.nome, sub: [c.tipo_pessoa, c.cpf_cnpj, c.ativo ? null : 'inativo'].filter(Boolean).join(' · ') })) });

  if (ehJuridico(u)) {
    const processos = await linhas(`SELECT p.id, p.numero_cnj, p.classe, upper(p.tribunal) AS tribunal,
        (SELECT string_agg(c.nome, ', ') FROM processo_clientes pc JOIN clientes c ON c.id = pc.cliente_id WHERE pc.processo_id = p.id) AS clientes
      FROM processos p
      WHERE p.numero_cnj ILIKE $1 OR ($2::text IS NOT NULL AND p.numero_limpo LIKE $2) OR p.classe ILIKE $1
        OR EXISTS (SELECT 1 FROM processo_clientes pc JOIN clientes c ON c.id = pc.cliente_id WHERE pc.processo_id = p.id AND c.nome ILIKE $1)
      ORDER BY p.id DESC LIMIT $3`, [like, likeDig, limite]);
    if (processos.length) grupos.push({ tipo: 'processos', itens: processos.map((p) => ({ id: p.id, titulo: p.numero_cnj, sub: [p.tribunal, p.classe, p.clientes].filter(Boolean).join(' · ') })) });

    const prazos = await linhas(`SELECT z.id, z.descricao, z.vencimento, z.situacao, c.nome AS cliente_nome FROM prazos z
      LEFT JOIN clientes c ON c.id = z.cliente_id
      WHERE z.descricao ILIKE $1 OR c.nome ILIKE $1
      ORDER BY z.situacao = 'aberto' DESC, z.vencimento DESC LIMIT $2`, [like, limite]);
    if (prazos.length) grupos.push({ tipo: 'prazos', itens: prazos.map((z) => ({ id: z.id, titulo: z.descricao, sub: [String(z.vencimento instanceof Date ? z.vencimento.toISOString() : z.vencimento).slice(0, 10).split('-').reverse().join('/'), z.situacao, z.cliente_nome].filter(Boolean).join(' · ') })) });

    const pecas = await linhas(`SELECT id, titulo, situacao FROM pecas WHERE titulo ILIKE $1 ORDER BY atualizado_em DESC NULLS LAST, id DESC LIMIT $2`, [like, limite]).catch(() => []);
    if (pecas.length) grupos.push({ tipo: 'pecas', itens: pecas.map((p) => ({ id: p.id, titulo: p.titulo, sub: p.situacao })) });

    const docs = await linhas(`SELECT d.id, d.titulo, d.nome_arquivo, c.nome AS cliente_nome FROM documentos_arquivos d
      LEFT JOIN clientes c ON c.id = d.cliente_id
      WHERE d.titulo ILIKE $1 OR d.nome_arquivo ILIKE $1 ORDER BY d.id DESC LIMIT $2`, [like, limite]).catch(() => []);
    if (docs.length) grupos.push({ tipo: 'documentos', itens: docs.map((d) => ({ id: d.id, titulo: d.titulo, sub: [d.nome_arquivo, d.cliente_nome].filter(Boolean).join(' · ') })) });
  }
  return { q, grupos };
}

async function exportarRelatorios(u, params) {
  const formato = opcao(params.get('formato'), ['xlsx', 'pdf'], { campo: 'formato', padrao: 'xlsx' });
  const r = await relatorios(u, params);
  const sufixo = `${r.periodo.de}_a_${r.periodo.ate}`;
  const fmtPct = (v) => (v == null ? '—' : `${v}%`);
  const fmtReais = (c) => `R$ ${(Number(c || 0) / 100).toFixed(2).replace('.', ',')}`;

  if (formato === 'xlsx') {
    const abas = [
      {
        nome: 'Resumo',
        colunas: ['Indicador', 'Valor'],
        linhas: [
          ['Período', `${r.periodo.de} a ${r.periodo.ate}`],
          ['Clientes ativos', r.clientes.ativos],
          ['Clientes no total', r.clientes.todos],
          ...(r.prazos ? [
            ['Prazos cumpridos', r.prazos.cumpridos],
            ['Taxa no prazo fatal', fmtPct(r.prazos.taxa_no_prazo)],
            ['Taxa no prazo interno', fmtPct(r.prazos.taxa_prazo_interno)],
            ['Prazos em aberto', r.prazos.abertos],
            ['Prazos atrasados', r.prazos.atrasados],
            ['Fila aguardando revisão', r.prazos.aguardando_revisao],
            ['Abertos sem dupla conferência', r.prazos.sem_conferencia],
          ] : []),
          ...(r.publicacoes ? [
            ['Publicações não tratadas', r.publicacoes.nao_tratadas],
            ['Publicações tratadas', r.publicacoes.tratadas],
            ['Publicações ciência simples', r.publicacoes.ciencia_simples],
          ] : []),
        ],
      },
    ];
    if (r.prazos) {
      abas.push({
        nome: 'Prazos por Responsável',
        colunas: ['Responsável', 'Cumpridos', 'Em aberto', 'Atrasados', 'Perdidos', 'Aguardando revisão'],
        linhas: r.prazos.por_pessoa.map((p) => [p.nome, p.cumpridos, p.abertos, p.atrasados, p.perdidos, p.aguardando_revisao || 0]),
      });
    }
    if (r.publicacoes) {
      abas.push({
        nome: 'Publicações Semanais',
        colunas: ['Semana (início)', 'Recebidas', 'Tratadas'],
        linhas: r.publicacoes.por_semana.map((s) => [s.semana, s.recebidas, s.tratadas]),
      });
    }
    if (r.processos) {
      abas.push({
        nome: 'Processos por Tribunal',
        colunas: ['Tribunal', 'Total', 'Ativos'],
        linhas: r.processos.por_tribunal.map((p) => [p.tribunal, p.total, p.ativos]),
      });
    }
    if (r.produtividade) {
      abas.push({
        nome: 'Horas por Pessoa',
        colunas: ['Pessoa', 'Horas', 'Faturáveis (h)', 'Aprovadas (h)'],
        linhas: r.produtividade.por_pessoa.map((p) => [p.nome, Number((p.minutos / 60).toFixed(2)), Number((p.faturaveis / 60).toFixed(2)), Number((p.aprovados / 60).toFixed(2))]),
      });
    }
    if (r.financeiro) {
      abas.push({
        nome: 'Financeiro Mensal',
        colunas: ['Mês', 'Recebido', 'Despesas'],
        linhas: r.financeiro.entradas_por_mes.map((m, i) => [m.mes, fmtReais(m.valor), fmtReais(r.financeiro.saidas_por_mes[i]?.valor || 0)]),
      });
    }
    const bytes = gerarXlsx(abas);
    return [200, {
      __binario: bytes,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: `rito-relatorio-${sufixo}.xlsx`,
      inline: false,
    }];
  }

  const secoes = [
    {
      titulo: 'Indicadores Gerais',
      tipo: 'kpis',
      itens: [
        ['Clientes ativos / total', `${r.clientes.ativos} / ${r.clientes.todos}`],
        ...(r.prazos ? [
          ['Taxa de cumprimento (prazo fatal)', fmtPct(r.prazos.taxa_no_prazo)],
          ['Taxa de cumprimento (prazo interno)', fmtPct(r.prazos.taxa_prazo_interno)],
          ['Prazos em aberto / atrasados', `${r.prazos.abertos} / ${r.prazos.atrasados}`],
          ['Aguardando revisão / sem conferência', `${r.prazos.aguardando_revisao} / ${r.prazos.sem_conferencia}`],
        ] : []),
        ...(r.publicacoes ? [
          ['Publicações não tratadas', r.publicacoes.nao_tratadas],
          ['Publicações tratadas / ciência simples', `${r.publicacoes.tratadas} / ${r.publicacoes.ciencia_simples}`],
        ] : []),
      ],
    },
  ];
  if (r.prazos) {
    secoes.push({
      titulo: 'Prazos por Responsável',
      tipo: 'tabela',
      colunas: ['Responsável', 'Cumpridos', 'Abertos', 'Atrasados', 'Perdidos', 'Revisão'],
      linhas: r.prazos.por_pessoa.map((p) => [p.nome, p.cumpridos, p.abertos, p.atrasados, p.perdidos, p.aguardando_revisao || 0]),
    });
  }
  if (r.publicacoes?.por_semana?.length) {
    secoes.push({
      titulo: 'Evolução Semanal de Publicações',
      tipo: 'tabela',
      colunas: ['Semana', 'Recebidas', 'Tratadas'],
      linhas: r.publicacoes.por_semana.map((s) => [s.semana, s.recebidas, s.tratadas]),
    });
  }
  if (r.processos) {
    secoes.push({
      titulo: 'Processos por Tribunal',
      tipo: 'tabela',
      colunas: ['Tribunal', 'Total', 'Ativos'],
      linhas: r.processos.por_tribunal.map((p) => [p.tribunal, p.total, p.ativos]),
    });
  }
  const pdf = gerarPdfRelatorio({
    titulo: 'Relatório Gerencial — Controladoria Rito',
    subtitulo: `Período: ${r.periodo.de} a ${r.periodo.ate}`,
    secoes,
  });
  return [200, {
    __binario: pdf,
    contentType: 'application/pdf',
    filename: `rito-relatorio-${sufixo}.pdf`,
    inline: false,
  }];
}

export async function rotasRelatorios(req, caminho, _corpo, u, params) {
  if (req.method !== 'GET') return null;
  if (caminho === '/api/financeiro/resumo') return [200, await financeiro(u, params)];
  if (caminho === '/api/relatorios') return [200, await relatorios(u, params)];
  if (caminho === '/api/relatorios/exportar') return await exportarRelatorios(u, params);
  if (caminho === '/api/busca') return [200, await buscaGlobal(u, params)];
  return null;
}
