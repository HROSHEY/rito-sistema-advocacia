// Rotas da Fase 4 — Relatórios Personalizáveis para Clientes e Auditorias Externas (.xlsx e .pdf).
import { linha, linhas, query } from './db.js';
import { booleano, data, falha, inteiro, opcao, texto } from './http.js';
import { exigirJuridico } from './auth.js';
import { comCargo, temEspecial } from './cargos.js';
import { gerarPdfRelatorio, gerarXlsx } from './exportacao.js';
import { registrarAuditoria } from './auditoria.js';

export const COLUNAS_RELATORIO_EXTERNO = [
  { id: 'numero_cnj', rotulo: 'Processo (CNJ)', grupo: 'identificacao', valor: false },
  { id: 'cliente', rotulo: 'Cliente', grupo: 'identificacao', valor: false },
  { id: 'carteira', rotulo: 'Carteira', grupo: 'identificacao', valor: false },
  { id: 'area', rotulo: 'Área', grupo: 'processual', valor: false },
  { id: 'fase', rotulo: 'Fase', grupo: 'processual', valor: false },
  { id: 'tribunal', rotulo: 'Tribunal', grupo: 'processual', valor: false },
  { id: 'objeto', rotulo: 'Objeto / Pedido', grupo: 'processual', valor: false },
  { id: 'responsavel', rotulo: 'Responsável', grupo: 'processual', valor: false },
  { id: 'risco', rotulo: 'Risco (CPC 25)', grupo: 'contingencia', valor: false },
  { id: 'valor_causa', rotulo: 'Valor da causa', grupo: 'valores', valor: true },
  { id: 'valor_atualizado', rotulo: 'Valor atualizado', grupo: 'valores', valor: true },
  { id: 'exposicao', rotulo: 'Exposição financeira', grupo: 'valores', valor: true },
  { id: 'provisao', rotulo: 'Provisão contábil', grupo: 'valores', valor: true },
  { id: 'depositos', rotulo: 'Depósitos / Garantias', grupo: 'valores', valor: true },
  { id: 'perspectiva_encerramento', rotulo: 'Perspectiva de encerramento', grupo: 'contingencia', valor: false },
  { id: 'data_base', rotulo: 'Data-base', grupo: 'contingencia', valor: false },
  { id: 'ultimo_andamento', rotulo: 'Último andamento', grupo: 'andamentos', valor: false },
];

const COLUNAS_PADRAO = [
  'numero_cnj', 'cliente', 'fase', 'objeto', 'risco',
  'exposicao', 'provisao', 'perspectiva_encerramento', 'ultimo_andamento', 'data_base',
];

const RISCO_ROTULO = { remota: 'Remota', possivel: 'Possível', provavel: 'Provável' };
const reais = (centavos) => `R$ ${(Number(centavos || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');

export async function rotasRelatoriosExternos(req, caminho, _corpo, u, params) {
  if (caminho === '/api/relatorios/externos' && req.method === 'GET') {
    exigirJuridico(u);
    const podeValores = !comCargo(u) || temEspecial(u.cargo.permissoes, 'ver_valores');
    const emissoes = await linhas(
      `SELECT e.*, u.nome AS emitido_por_nome, c.nome AS cliente_nome
       FROM relatorios_externos_emissoes e
       LEFT JOIN usuarios u ON u.id = e.emitido_por
       LEFT JOIN clientes c ON c.id = e.cliente_id
       ORDER BY e.criado_em DESC, e.id DESC
       LIMIT 30`,
    );
    const clientes = await linhas('SELECT id, nome FROM clientes ORDER BY nome');
    return [200, {
      pode_ver_valores: podeValores,
      colunas_disponiveis: COLUNAS_RELATORIO_EXTERNO.filter((c) => podeValores || !c.valor),
      colunas_padrao: COLUNAS_PADRAO.filter((id) => podeValores || !COLUNAS_RELATORIO_EXTERNO.find((c) => c.id === id)?.valor),
      clientes,
      emissoes,
    }];
  }

  if (caminho === '/api/relatorios/externos/exportar' && req.method === 'GET') {
    exigirJuridico(u);
    const formato = opcao(params.get('formato') || 'xlsx', ['xlsx', 'pdf'], 'formato');
    const titulo = texto(params.get('titulo'), 'titulo', 160) || 'Relatório Externo de Carteira Processual';
    const clienteId = params.get('cliente_id') ? inteiro(params.get('cliente_id'), 'cliente_id') : null;
    const carteira = params.get('carteira')?.trim() || null;
    const area = params.get('area')?.trim() || null;
    const risco = params.get('risco') ? opcao(params.get('risco'), ['remota', 'possivel', 'provavel'], 'risco') : null;
    const dataBase = params.get('data_base') ? data(params.get('data_base'), 'data_base') : new Date().toISOString().slice(0, 10);
    const ocultarSigilo = params.get('ocultar_sigilo') !== 'false';
    const apenasAtivos = params.get('apenas_ativos') !== 'false';

    const podeValores = !comCargo(u) || temEspecial(u.cargo.permissoes, 'ver_valores');
    const idsPermitidos = new Set(COLUNAS_RELATORIO_EXTERNO.filter((c) => podeValores || !c.valor).map((c) => c.id));
    const solicitadas = (params.get('colunas') || '')
      .split(',')
      .map((s) => s.trim())
      .filter((id) => idsPermitidos.has(id));
    const colunasIds = solicitadas.length ? solicitadas : COLUNAS_PADRAO.filter((id) => idsPermitidos.has(id));
    const colunasMeta = colunasIds.map((id) => COLUNAS_RELATORIO_EXTERNO.find((c) => c.id === id));

    const conds = ['1=1'];
    const vals = [];
    const add = (sql, v) => { vals.push(v); conds.push(sql.replace('$?', `$${vals.length}`)); };

    if (apenasAtivos) conds.push('p.arquivado_em IS NULL');
    if (ocultarSigilo) conds.push('COALESCE(p.nivel_sigilo, 0) = 0');
    if (clienteId) add('EXISTS (SELECT 1 FROM processo_clientes pc WHERE pc.processo_id = p.id AND pc.cliente_id = $? )', clienteId);
    if (carteira) add('c.carteira = $?', carteira);
    if (area) add('COALESCE(c.area, p.tribunal) = $?', area);
    if (risco) add('c.risco = $?', risco);

    const rows = await linhas(
      `SELECT p.id, p.numero_cnj, p.tribunal, COALESCE(c.area, p.tribunal) AS area, COALESCE(c.fase, p.classe) AS fase, p.classe, ROUND(COALESCE(p.valor_causa, 0) * 100)::bigint AS valor_causa_centavos,
              u.nome AS responsavel_nome,
              (SELECT cl.nome FROM processo_clientes pc JOIN clientes cl ON cl.id = pc.cliente_id WHERE pc.processo_id = p.id ORDER BY cl.id LIMIT 1) AS cliente_nome,
              c.carteira, c.objeto, c.risco, c.valor_atualizado_centavos, c.exposicao_centavos,
              c.provisao_centavos, c.depositos_centavos, c.perspectiva_encerramento, c.data_base,
              (SELECT m.nome || ' (' || to_char(m.data_hora, 'DD/MM/YYYY') || ')'
               FROM movimentacoes m WHERE m.processo_id = p.id ORDER BY m.data_hora DESC LIMIT 1) AS ultimo_andamento
       FROM processos p
       LEFT JOIN processo_contingencias c ON c.processo_id = p.id
       LEFT JOIN usuarios u ON u.id = p.responsavel_id
       WHERE ${conds.join(' AND ')}
       ORDER BY p.id DESC`,
      vals,
    );

    const extrairCelula = (r, colId) => {
      switch (colId) {
        case 'numero_cnj': return r.numero_cnj;
        case 'cliente': return r.cliente_nome || '—';
        case 'carteira': return r.carteira || '—';
        case 'area': return r.area || '—';
        case 'fase': return r.fase || '—';
        case 'tribunal': return r.tribunal || '—';
        case 'objeto': return r.objeto || r.classe || '—';
        case 'responsavel': return r.responsavel_nome || '—';
        case 'risco': return r.risco ? (RISCO_ROTULO[r.risco] || r.risco) : 'Não avaliado';
        case 'valor_causa': return reais(r.valor_causa_centavos);
        case 'valor_atualizado': return reais(r.valor_atualizado_centavos);
        case 'exposicao': return reais(r.exposicao_centavos);
        case 'provisao': return reais(r.provisao_centavos);
        case 'depositos': return reais(r.depositos_centavos);
        case 'perspectiva_encerramento': return r.perspectiva_encerramento || '—';
        case 'data_base': return dataBr(r.data_base || dataBase);
        case 'ultimo_andamento': return r.ultimo_andamento || 'Sem movimentação';
        default: return '—';
      }
    };

    const cabecalho = colunasMeta.map((c) => c.rotulo);
    const linhasDados = rows.map((r) => colunasIds.map((id) => extrairCelula(r, id)));

    const totalExpProvavel = rows.filter((r) => r.risco === 'provavel').reduce((s, r) => s + Number(r.exposicao_centavos || 0), 0);
    const totalProvisao = rows.reduce((s, r) => s + Number(r.provisao_centavos || 0), 0);
    const totalDepositos = rows.reduce((s, r) => s + Number(r.depositos_centavos || 0), 0);

    await query(
      `INSERT INTO relatorios_externos_emissoes (
         titulo, formato, cliente_id, carteira, data_base, colunas, filtros, ocultar_sigilo, total_processos, emitido_por
       ) VALUES ($1,$2,$3,$4,$5::date,$6::jsonb,$7::jsonb,$8,$9,$10)`,
      [
        titulo,
        formato,
        clienteId,
        carteira,
        dataBase,
        JSON.stringify(colunasIds),
        JSON.stringify({ area, risco, apenas_ativos: apenasAtivos }),
        ocultarSigilo,
        rows.length,
        u.id,
      ],
    );

    await registrarAuditoria(req, u, {
      acao: 'relatorio_externo.exportar',
      entidade: 'relatorio_externo',
      depois: { titulo, formato, total_processos: rows.length, ocultar_sigilo: ocultarSigilo },
    });

    const clienteFiltro = clienteId ? await linha('SELECT nome FROM clientes WHERE id = $1', [clienteId]) : null;
    if (formato === 'xlsx') {
      const abas = [
        {
          nome: 'Resumo',
          colunas: ['Indicador', 'Valor'],
          linhas: [
            ['Título', titulo],
            ['Data-base', dataBr(dataBase)],
            ...(clienteFiltro ? [['Cliente filtrado', clienteFiltro.nome]] : []),
            ['Total de processos', rows.length],
            ['Sigilosos ocultados', ocultarSigilo ? 'Sim' : 'Não'],
            ...(podeValores ? [
              ['Exposição Provável', reais(totalExpProvavel)],
              ['Provisão Contábil (CPC 25)', reais(totalProvisao)],
              ['Depósitos / Garantias (separado)', reais(totalDepositos)],
            ] : []),
          ],
        },
        {
          nome: 'Processos',
          colunas: cabecalho,
          linhas: linhasDados.length ? linhasDados : [colunasIds.map((_, i) => (i === 0 ? 'Nenhum processo encontrado' : ''))],
        },
      ];
      return [200, {
        __binario: gerarXlsx(abas),
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        filename: `rito-relatorio-externo-${dataBase}.xlsx`,
      }];
    }

    const secoes = [
      {
        titulo: 'Resumo Executivo',
        tipo: 'kpis',
        itens: [
          ['Data-base', dataBr(dataBase)],
          ['Total de processos', String(rows.length)],
          ['Sigilosos ocultados', ocultarSigilo ? 'Sim' : 'Não'],
          ...(podeValores
            ? [
                ['Exposição Provável', reais(totalExpProvavel)],
                ['Provisão CPC 25', reais(totalProvisao)],
                ['Depósitos / Garantias', reais(totalDepositos)],
              ]
            : [['Valores financeiros', 'Restrito pelo perfil']]),
        ],
      },
      {
        titulo: `Processos (${rows.length})`,
        tipo: 'tabela',
        colunas: cabecalho,
        linhas: linhasDados.length ? linhasDados : [colunasIds.map((_, i) => (i === 0 ? 'Nenhum processo encontrado' : ''))],
      },
    ];
    return [200, {
      __binario: gerarPdfRelatorio({
        titulo,
        subtitulo: `Data-base: ${dataBr(dataBase)}${clienteFiltro ? ` · Cliente: ${clienteFiltro.nome}` : ''} · Emitido por ${u.nome}`,
        secoes,
      }),
      contentType: 'application/pdf',
      filename: `rito-relatorio-externo-${dataBase}.pdf`,
    }];
  }

  return null;
}
