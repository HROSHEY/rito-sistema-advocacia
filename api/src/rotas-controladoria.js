// Rotas da Fase 2 (Controladoria Jurídica):
//   • Carga da equipe, ausências/férias/substituições e reatribuição em lote;
//   • Modelos de tarefas por ato processual (workflows) com trava anti-duplicação;
//   • Ocorrências processuais formais com documento de suporte;
//   • Processos sem movimentação com faixas configuráveis (30/60/90/180 dias).
import { linha, linhas, query, transacao } from './db.js';
import { booleano, data, falha, inteiro, opcao, texto } from './http.js';
import { exigirAdvogado, exigirDono, exigirJuridico, exigirMembro } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { lerAjustes } from './ajustes.js';
import { calcularPrazoCompleto } from './calculadora-prazos.js';

const MODELOS_PADRAO = [
  {
    nome: 'Fluxo de Contestação',
    ato_chave: 'contestacao',
    descricao: 'Checklist padrão para elaboração, revisão e protocolo de contestação.',
    itens: [
      { titulo: 'Analisar inicial e documentos do cliente', dias_relativos: 2, prioridade: 'alta' },
      { titulo: 'Solicitar provas e subsídios ao cliente', dias_relativos: 4, prioridade: 'normal' },
      { titulo: 'Elaborar minuta da contestação', dias_relativos: 8, prioridade: 'alta' },
      { titulo: 'Revisão final e protocolo', dias_relativos: 12, prioridade: 'urgente' },
    ],
  },
  {
    nome: 'Preparação para Audiência',
    ato_chave: 'audiencia',
    descricao: 'Providências prévias, alinhamento com cliente e rol de testemunhas.',
    itens: [
      { titulo: 'Confirmar presença do cliente e enviar orientações', dias_relativos: 3, prioridade: 'alta' },
      { titulo: 'Conferir rol de testemunhas e documentos', dias_relativos: 5, prioridade: 'normal' },
      { titulo: 'Preparar memoriais/perguntas de audiência', dias_relativos: 7, prioridade: 'alta' },
    ],
  },
  {
    nome: 'Tratamento de Sentença',
    ato_chave: 'sentenca',
    descricao: 'Leitura do dispositivo, análise de embargos/recurso e comunicação ao cliente.',
    itens: [
      { titulo: 'Analisar dispositivo e verificar omissões (ED)', dias_relativos: 2, prioridade: 'urgente' },
      { titulo: 'Comunicar resultado ao cliente', dias_relativos: 3, prioridade: 'alta' },
      { titulo: 'Definir estratégia recursal ou cumprimento', dias_relativos: 5, prioridade: 'alta' },
    ],
  },
];

async function garantirModelosPadrao(contaId, usuarioId) {
  const tem = await linha('SELECT id FROM modelos_atos LIMIT 1');
  if (tem) return;
  for (const m of MODELOS_PADRAO) {
    await query(
      `INSERT INTO modelos_atos (conta_id, nome, ato_chave, descricao, itens, criado_por)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [contaId, m.nome, m.ato_chave, m.descricao, JSON.stringify(m.itens), usuarioId],
    );
  }
}

async function transferirAtividades({ deId, paraId, incluirPrazos = true, incluirTarefas = true, incluirCompromissos = true, prazoIds = null, motivo, u, req }) {
  const antes = { prazos: [], tarefas: [], compromissos: [] };
  await transacao(async () => {
    if (incluirPrazos) {
      const pRows = Array.isArray(prazoIds) && prazoIds.length
        ? await linhas(`UPDATE prazos SET responsavel_id = $2 WHERE id = ANY($3::int[]) AND situacao = 'aberto' RETURNING id`, [deId, paraId, prazoIds])
        : await linhas(`UPDATE prazos SET responsavel_id = $2 WHERE responsavel_id = $1 AND situacao = 'aberto' RETURNING id`, [deId, paraId]);
      antes.prazos = pRows.map((x) => x.id);
    }
    if (incluirTarefas) {
      const tRows = await linhas(`UPDATE tarefas SET responsavel_id = $2 WHERE responsavel_id = $1 AND concluida_em IS NULL RETURNING id`, [deId, paraId]);
      antes.tarefas = tRows.map((x) => x.id);
    }
    if (incluirCompromissos) {
      const cRows = await linhas(`UPDATE compromissos SET responsavel_id = $2 WHERE responsavel_id = $1 AND inicio >= now() RETURNING id`, [deId, paraId]);
      antes.compromissos = cRows.map((x) => x.id);
    }
  });
  await registrarAuditoria({
    usuario: u,
    acao: 'controladoria.reatribuir_lote',
    entidade: 'usuario',
    entidadeId: paraId,
    antes: { de_usuario_id: deId },
    depois: { para_usuario_id: paraId, ...antes },
    motivo: motivo || 'Reatribuição em lote',
    req,
  });
  return antes;
}

export async function rotasControladoria(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  // ---------- 1. Carga da equipe e sugestão assistida ----------
  if (caminho === '/api/controladoria/carga' && m === 'GET') {
    exigirJuridico(u);
    const membros = await linhas(
      `SELECT us.id, us.nome, us.email, us.papel,
        (SELECT count(*)::int FROM prazos z WHERE z.responsavel_id = us.id AND z.situacao = 'aberto') AS prazos_abertos,
        (SELECT count(*)::int FROM prazos z WHERE z.responsavel_id = us.id AND z.situacao = 'aberto' AND z.vencimento <= CURRENT_DATE) AS prazos_fatais_hoje,
        (SELECT count(*)::int FROM prazos z WHERE z.responsavel_id = us.id AND z.situacao = 'aberto' AND z.vencimento <= CURRENT_DATE + 7) AS prazos_7d,
        (SELECT count(*)::int FROM tarefas t WHERE t.responsavel_id = us.id AND t.concluida_em IS NULL) AS tarefas_pendentes,
        (SELECT count(*)::int FROM compromissos c WHERE c.responsavel_id = us.id AND c.inicio >= now() AND c.inicio <= now() + interval '7 days') AS compromissos_7d
      FROM usuarios us WHERE us.conta_id = $1 AND us.ativo ORDER BY us.nome`,
      [u.conta_id],
    );
    const ausencias = await linhas(
      `SELECT a.id, a.usuario_id, a.substituto_id, s.nome AS substituto_nome, a.tipo, a.inicio, a.fim, a.motivo
       FROM equipe_ausencias a
       LEFT JOIN usuarios s ON s.id = a.substituto_id
       WHERE CURRENT_DATE BETWEEN a.inicio AND a.fim`,
    );
    const ausMap = new Map(ausencias.map((a) => [a.usuario_id, a]));
    const lista = membros.map((x) => {
      const aus = ausMap.get(x.id) || null;
      const carga_total = x.prazos_abertos * 2 + x.tarefas_pendentes + x.compromissos_7d;
      return { ...x, carga_total, ausencia_ativa: aus };
    });
    const elegiveis = lista.filter((x) => !x.ausencia_ativa && ['dono', 'advogado'].includes(x.papel));
    elegiveis.sort((a, b) => a.carga_total - b.carga_total);
    return [200, { membros: lista, sugerido_id: elegiveis[0]?.id ?? null }];
  }

  // ---------- 2. Reatribuição em lote ----------
  if (caminho === '/api/controladoria/reatribuir-lote' && m === 'POST') {
    exigirAdvogado(u);
    const deId = inteiro(corpo.de_usuario_id, { campo: 'usuário de origem', obrigatorio: true });
    const paraId = inteiro(corpo.para_usuario_id, { campo: 'usuário de destino', obrigatorio: true });
    if (deId === paraId) falha(400, 'Escolha um responsável diferente para transferir.');
    await exigirMembro(deId, u.conta_id);
    await exigirMembro(paraId, u.conta_id);
    const motivo = texto(corpo.motivo, { campo: 'motivo', max: 400 });
    const prazoIds = Array.isArray(corpo.prazo_ids) ? corpo.prazo_ids.map((x) => inteiro(x, { campo: 'prazo', obrigatorio: true })) : null;
    const transferido = await transferirAtividades({
      deId,
      paraId,
      incluirPrazos: booleano(corpo.incluir_prazos, true),
      incluirTarefas: booleano(corpo.incluir_tarefas, true),
      incluirCompromissos: booleano(corpo.incluir_compromissos, true),
      prazoIds,
      motivo,
      u,
      req,
    });
    return [200, { ok: true, transferido }];
  }

  // ---------- 3. Férias, ausências e substituições ----------
  if (caminho === '/api/controladoria/ausencias' && m === 'GET') {
    exigirJuridico(u);
    const ausencias = await linhas(
      `SELECT a.id, a.usuario_id, us.nome AS usuario_nome, a.substituto_id, sb.nome AS substituto_nome,
        a.tipo, a.inicio, a.fim, a.motivo, a.criado_em
      FROM equipe_ausencias a
      JOIN usuarios us ON us.id = a.usuario_id
      LEFT JOIN usuarios sb ON sb.id = a.substituto_id
      ORDER BY a.inicio DESC, a.id DESC`,
    );
    return [200, { ausencias }];
  }

  if (caminho === '/api/controladoria/ausencias' && m === 'POST') {
    exigirAdvogado(u);
    const usuarioId = inteiro(corpo.usuario_id, { campo: 'membro', obrigatorio: true });
    await exigirMembro(usuarioId, u.conta_id);
    const substitutoId = inteiro(corpo.substituto_id, { campo: 'substituto' });
    if (substitutoId) {
      if (substitutoId === usuarioId) falha(400, 'O substituto precisa ser outro membro da equipe.');
      await exigirMembro(substitutoId, u.conta_id);
    }
    const tipo = opcao(corpo.tipo, ['ferias', 'licenca', 'folga', 'afastamento'], { campo: 'tipo', padrao: 'ferias' });
    const inicio = data(corpo.inicio, { campo: 'data de início', obrigatorio: true });
    const fim = data(corpo.fim, { campo: 'data de término', obrigatorio: true });
    if (fim < inicio) falha(400, 'A data de término não pode ser anterior ao início.');
    const motivo = texto(corpo.motivo, { campo: 'motivo', max: 400 });
    const ausencia = await linha(
      `INSERT INTO equipe_ausencias (usuario_id, substituto_id, tipo, inicio, fim, motivo, criado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [usuarioId, substitutoId, tipo, inicio, fim, motivo, u.id],
    );
    let transferido = null;
    if (booleano(corpo.transferir_pendentes, false) && substitutoId) {
      transferido = await transferirAtividades({
        deId: usuarioId,
        paraId: substitutoId,
        motivo: `Substituição por ${tipo} (${inicio} a ${fim})`,
        u,
        req,
      });
    }
    return [201, { ausencia, transferido }];
  }

  if ((r = caminho.match(/^\/api\/controladoria\/ausencias\/(\d+)$/)) && m === 'DELETE') {
    exigirDono(u);
    const del = await linha('DELETE FROM equipe_ausencias WHERE id = $1 RETURNING id', [Number(r[1])]);
    if (!del) falha(404, 'Ausência não encontrada.');
    return [200, { removido: del.id }];
  }

  // ---------- 4. Modelos de tarefas por ato processual (workflows) ----------
  if (caminho === '/api/controladoria/modelos-atos' && m === 'GET') {
    exigirJuridico(u);
    await garantirModelosPadrao(u.conta_id, u.id);
    const modelos = await linhas('SELECT id, nome, ato_chave, descricao, ativo, itens, criado_em FROM modelos_atos ORDER BY id');
    return [200, { modelos }];
  }

  if (caminho === '/api/controladoria/modelos-atos' && m === 'POST') {
    exigirAdvogado(u);
    const nome = texto(corpo.nome, { campo: 'nome', max: 140, obrigatorio: true });
    const atoChave = texto(corpo.ato_chave, { campo: 'ato', max: 60, obrigatorio: true }).toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const descricao = texto(corpo.descricao, { campo: 'descrição', max: 400 });
    if (!Array.isArray(corpo.itens) || !corpo.itens.length || corpo.itens.length > 30) {
      falha(400, 'Informe de 1 a 30 itens no modelo.');
    }
    const itens = corpo.itens.map((it) => ({
      titulo: texto(it?.titulo, { campo: 'título do item', max: 200, obrigatorio: true }),
      dias_relativos: Number.isInteger(Number(it?.dias_relativos)) ? Math.max(0, Math.min(365, Number(it.dias_relativos))) : 1,
      prioridade: ['normal', 'alta', 'urgente'].includes(it?.prioridade) ? it.prioridade : 'normal',
    }));
    const modelo = await linha(
      `INSERT INTO modelos_atos (nome, ato_chave, descricao, itens, criado_por) VALUES ($1, $2, $3, $4::jsonb, $5) RETURNING *`,
      [nome, atoChave, descricao, JSON.stringify(itens), u.id],
    );
    return [201, { modelo }];
  }

  if ((r = caminho.match(/^\/api\/controladoria\/modelos-atos\/(\d+)\/aplicar$/)) && m === 'POST') {
    exigirJuridico(u);
    const modeloId = Number(r[1]);
    const modelo = await linha('SELECT * FROM modelos_atos WHERE id = $1 AND ativo', [modeloId]);
    if (!modelo) falha(404, 'Modelo de ato não encontrado.');
    const processoId = inteiro(corpo.processo_id, { campo: 'processo' });
    const intimacaoId = inteiro(corpo.intimacao_id, { campo: 'intimação' });
    if (!processoId && !intimacaoId) falha(400, 'Informe processo_id ou intimacao_id para aplicar o modelo.');
    const responsavelId = await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }) ?? u.id, u.conta_id);
    const base = data(corpo.data_base, { campo: 'data base' }) || new Date().toISOString().slice(0, 10);
    const chave = `modelo:${modeloId}:proc:${processoId || 0}:int:${intimacaoId || 0}`;

    let aplicacao;
    let tarefas = [];
    try {
      await transacao(async () => {
        aplicacao = await linha(
          `INSERT INTO modelos_atos_aplicacoes (modelo_id, processo_id, intimacao_id, chave_idempotencia, aplicado_por)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [modeloId, processoId, intimacaoId, chave, u.id],
        );
        const itens = Array.isArray(modelo.itens) ? modelo.itens : [];
        for (const it of itens) {
          const venc = new Date(`${base}T12:00:00Z`);
          venc.setUTCDate(venc.getUTCDate() + (Number(it.dias_relativos) || 0));
          const t = await linha(
            `INSERT INTO tarefas (titulo, vencimento, prioridade, responsavel_id, processo_id, intimacao_id, modelo_aplicacao_id, criado_por)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
            [it.titulo, venc.toISOString().slice(0, 10), it.prioridade || 'normal', responsavelId, processoId, intimacaoId, aplicacao.id, u.id],
          );
          tarefas.push(t);
        }
      });
    } catch (e) {
      if (e.code === '23505') falha(409, 'Este modelo de tarefas já foi aplicado a este ato/publicação (trava anti-duplicação).');
      throw e;
    }
    return [201, { aplicacao, tarefas }];
  }

  // ---------- 5. Ocorrências processuais (com aprovação prévia de recálculo) ----------
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/ocorrencias$/)) && m === 'GET') {
    const procId = Number(r[1]);
    const proc = await linha('SELECT id FROM processos WHERE id = $1', [procId]);
    if (!proc) falha(404, 'Processo não encontrado.');
    const ocorrencias = await linhas(
      `SELECT o.id, o.processo_id, o.prazo_id, o.tipo, o.data_ocorrencia, o.novo_termo_inicial, o.motivo,
        o.documento_nome, o.documento_mime, o.documento_bytes IS NOT NULL AS tem_documento,
        o.recalculo_status, o.vencimento_anterior, o.vencimento_sugerido, o.validado_por, o.validado_em, o.validacao_motivo,
        CASE WHEN o.recalculo_status = 'pendente_aprovacao' AND o.vencimento_anterior IS NOT NULL AND o.vencimento_sugerido IS NOT NULL
          THEN LEAST(o.vencimento_anterior, o.vencimento_sugerido) ELSE NULL END AS data_mais_proxima,
        o.criado_em, us.nome AS criado_por_nome, uv.nome AS validado_por_nome
      FROM processo_ocorrencias o
      LEFT JOIN usuarios us ON us.id = o.criado_por
      LEFT JOIN usuarios uv ON uv.id = o.validado_por
      WHERE o.processo_id = $1 ORDER BY o.data_ocorrencia DESC, o.id DESC`,
      [procId],
    );
    return [200, { ocorrencias }];
  }

  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/ocorrencias$/)) && m === 'POST') {
    exigirJuridico(u);
    const procId = Number(r[1]);
    const proc = await linha('SELECT id, tribunal FROM processos WHERE id = $1', [procId]);
    if (!proc) falha(404, 'Processo não encontrado.');
    const prazoId = inteiro(corpo.prazo_id, { campo: 'prazo' });
    const tipo = opcao(corpo.tipo, ['suspensao', 'indisponibilidade_sistema', 'republicacao', 'domicilio_eletronico', 'devolucao_prazo', 'outro'], { campo: 'tipo', obrigatorio: true });
    const dataOcorrencia = data(corpo.data_ocorrencia, { campo: 'data da ocorrência', obrigatorio: true });
    const novoTermo = data(corpo.novo_termo_inicial, { campo: 'novo termo inicial' });
    const motivo = texto(corpo.motivo, { campo: 'motivo', max: 1000, obrigatorio: true });
    let docBytes = null;
    let docNome = null;
    let docMime = null;
    if (corpo.documento_base64) {
      const b64 = String(corpo.documento_base64).replace(/^data:[^;]+;base64,/, '');
      docBytes = Buffer.from(b64, 'base64');
      if (!docBytes.length || docBytes.length > 5 * 1024 * 1024) falha(400, 'Documento deve ter entre 1 byte e 5 MB.');
      docNome = texto(corpo.documento_nome, { campo: 'nome do documento', max: 180 }) || `ocorrencia-${procId}.pdf`;
      docMime = texto(corpo.documento_mime, { campo: 'tipo do documento', max: 80 }) || 'application/pdf';
    }

    let recalculoStatus = 'nao_aplicavel';
    let vencAnterior = null;
    let vencSugerido = null;
    let alertaPreventivo = null;
    if (prazoId && novoTermo) {
      const z = await linha('SELECT * FROM prazos WHERE id = $1 AND processo_id = $2', [prazoId, procId]);
      if (!z) falha(404, 'Prazo informado não pertence a este processo.');
      const calc = await calcularPrazoCompleto({
        inicio: novoTermo,
        dias: z.dias,
        diasUteis: z.dias_uteis,
        tribunal: proc.tribunal,
        comarca: z.comarca,
        processoId: procId,
      });
      vencSugerido = data(corpo.novo_vencimento, { campo: 'novo vencimento' }) || calc.vencimento;
      vencAnterior = String(z.vencimento).slice(0, 10);
      recalculoStatus = 'pendente_aprovacao';
      const maisProxima = vencAnterior <= vencSugerido ? vencAnterior : vencSugerido;
      const br = (iso) => iso.split('-').reverse().join('/');
      alertaPreventivo = `Recálculo aguardando aprovação: a data fatal vigente (${br(vencAnterior)}) foi preservada. Mantenha controle preventivo pela data mais próxima (${br(maisProxima)}) até a validação.`;
    }

    const ocorrencia = await linha(
      `INSERT INTO processo_ocorrencias (processo_id, prazo_id, tipo, data_ocorrencia, novo_termo_inicial, motivo, documento_nome, documento_mime, documento_bytes, criado_por, recalculo_status, vencimento_anterior, vencimento_sugerido)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id, processo_id, prazo_id, tipo, data_ocorrencia, novo_termo_inicial, motivo, documento_nome, documento_mime, recalculo_status, vencimento_anterior, vencimento_sugerido, criado_em`,
      [procId, prazoId, tipo, dataOcorrencia, novoTermo, motivo, docNome, docMime, docBytes, u.id, recalculoStatus, vencAnterior, vencSugerido],
    );
    return [201, {
      ocorrencia: {
        ...ocorrencia,
        data_mais_proxima: recalculoStatus === 'pendente_aprovacao' ? (vencAnterior <= vencSugerido ? vencAnterior : vencSugerido) : null,
      },
      prazo_atualizado: null,
      aguardando_aprovacao: recalculoStatus === 'pendente_aprovacao',
      alerta_preventivo: alertaPreventivo,
    }];
  }

  if ((r = caminho.match(/^\/api\/ocorrencias\/(\d+)\/validar-recalculo$/)) && m === 'POST') {
    exigirAdvogado(u);
    const ocId = Number(r[1]);
    const acao = opcao(corpo.acao, ['aprovar', 'rejeitar'], { campo: 'ação', obrigatorio: true });
    const motivo = texto(corpo.motivo, { campo: 'motivo', max: 500 });
    if (acao === 'rejeitar' && (!motivo || motivo.length < 3)) falha(400, 'Informe o motivo ao rejeitar o recálculo.');

    const oc = await linha('SELECT * FROM processo_ocorrencias WHERE id = $1', [ocId]);
    if (!oc) falha(404, 'Ocorrência não encontrada.');
    if (oc.recalculo_status !== 'pendente_aprovacao') falha(409, 'Este recálculo já foi validado ou não está pendente de aprovação.');

    let prazoAtualizado = null;
    const ocorrenciaAtualizada = await transacao(async () => {
      if (acao === 'aprovar') {
        const z = await linha('SELECT * FROM prazos WHERE id = $1 AND processo_id = $2', [oc.prazo_id, oc.processo_id]);
        if (!z) falha(404, 'Prazo vinculado não encontrado.');
        const calc = oc.novo_termo_inicial
          ? await calcularPrazoCompleto({ inicio: String(oc.novo_termo_inicial).slice(0, 10), dias: z.dias, diasUteis: z.dias_uteis, comarca: z.comarca, processoId: oc.processo_id })
          : null;
        await query(`INSERT INTO prazos_historico (prazo_id, vencimento_antes, vencimento_depois, motivo, usuario_id, parametros_antes, parametros_depois) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            z.id,
            z.vencimento,
            oc.vencimento_sugerido,
            `Ocorrência aprovada (${oc.tipo}): ${oc.motivo}${motivo ? ` | Validação: ${motivo}` : ''}`,
            u.id,
            z.parametros_calculo ? JSON.stringify(z.parametros_calculo) : null,
            calc?.parametros_calculo ? JSON.stringify(calc.parametros_calculo) : null,
          ]);
        prazoAtualizado = await linha(
          `UPDATE prazos SET inicio = $2, vencimento = $3, conferido_por = $4, conferido_em = now(),
            regra_versao = COALESCE($5, regra_versao),
            calendario_origem = COALESCE($6::jsonb, calendario_origem),
            memoria_calculo = COALESCE($7::jsonb, memoria_calculo),
            parametros_calculo = COALESCE($8::jsonb, parametros_calculo),
            versao = versao + 1
           WHERE id = $1 RETURNING *`,
          [
            z.id,
            oc.novo_termo_inicial,
            oc.vencimento_sugerido,
            u.id,
            calc?.regra_versao || null,
            calc?.calendario_origem ? JSON.stringify(calc.calendario_origem) : null,
            calc?.memoria_calculo ? JSON.stringify(calc.memoria_calculo) : null,
            calc?.parametros_calculo ? JSON.stringify(calc.parametros_calculo) : null,
          ],
        );
      }
      return linha(
        `UPDATE processo_ocorrencias
         SET recalculo_status = $2, validado_por = $3, validado_em = now(), validacao_motivo = $4
         WHERE id = $1
         RETURNING id, processo_id, prazo_id, tipo, data_ocorrencia, novo_termo_inicial, motivo, recalculo_status, vencimento_anterior, vencimento_sugerido, validado_por, validado_em, validacao_motivo`,
        [ocId, acao === 'aprovar' ? 'aprovado' : 'rejeitado', u.id, motivo || null],
      );
    });
    await registrarAuditoria({
      contaId: u.conta_id,
      usuarioId: u.id,
      acao: acao === 'aprovar' ? 'ocorrencia.recalculo.aprovado' : 'ocorrencia.recalculo.rejeitado',
      entidade: 'ocorrencia',
      entidadeId: ocId,
      detalhes: { prazo_id: oc.prazo_id, vencimento_anterior: oc.vencimento_anterior, vencimento_sugerido: oc.vencimento_sugerido, motivo },
    });
    return [200, { ocorrencia: ocorrenciaAtualizada, prazo_atualizado: prazoAtualizado }];
  }

  if ((r = caminho.match(/^\/api\/ocorrencias\/(\d+)\/documento$/)) && m === 'GET') {
    const oc = await linha('SELECT id, documento_nome, documento_mime, documento_bytes FROM processo_ocorrencias WHERE id = $1', [Number(r[1])]);
    if (!oc || !oc.documento_bytes) falha(404, 'Documento não encontrado.');
    const bytes = Buffer.isBuffer(oc.documento_bytes) ? oc.documento_bytes : Buffer.from(oc.documento_bytes);
    return [200, { __binario: bytes, contentType: oc.documento_mime || 'application/pdf', filename: oc.documento_nome || `ocorrencia-${oc.id}.pdf`, inline: false }];
  }

  // ---------- 6. Processos sem movimentação (faixas 30/60/90/180d) ----------
  if (caminho === '/api/controladoria/processos-parados' && m === 'GET') {
    const aj = await lerAjustes();
    const diasBruto = params.get('dias') ? Number(params.get('dias')) : aj.dias_sem_movimentacao;
    const dias = [30, 60, 90, 180].includes(diasBruto) ? diasBruto : 90;
    const processos = await linhas(
      `SELECT p.id, p.numero_cnj, p.classe AS titulo, p.tribunal, p.classe AS fase, p.responsavel_id, us.nome AS responsavel_nome,
        COALESCE((SELECT MAX(m.data_hora)::date FROM movimentacoes m WHERE m.processo_id = p.id), p.criado_em::date) AS ultima_data,
        (CURRENT_DATE - COALESCE((SELECT MAX(m.data_hora)::date FROM movimentacoes m WHERE m.processo_id = p.id), p.criado_em::date))::int AS dias_parado
      FROM processos p
      LEFT JOIN usuarios us ON us.id = p.responsavel_id
      WHERE p.arquivado_em IS NULL
        AND COALESCE((SELECT MAX(m.data_hora)::date FROM movimentacoes m WHERE m.processo_id = p.id), p.criado_em::date) <= CURRENT_DATE - $1::int
      ORDER BY dias_parado DESC, p.id DESC LIMIT 200`,
      [dias],
    );
    return [200, { dias, processos }];
  }

  if ((r = caminho.match(/^\/api\/controladoria\/processos-parados\/(\d+)\/cobrar$/)) && m === 'POST') {
    exigirJuridico(u);
    const procId = Number(r[1]);
    const proc = await linha('SELECT id, numero_cnj, responsavel_id FROM processos WHERE id = $1', [procId]);
    if (!proc) falha(404, 'Processo não encontrado.');
    const responsavelId = await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }) ?? proc.responsavel_id ?? u.id, u.conta_id);
    const venc = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const tarefa = await linha(
      `INSERT INTO tarefas (titulo, descricao, vencimento, prioridade, responsavel_id, processo_id, criado_por)
       VALUES ($1, $2, $3, 'alta', $4, $5, $6) RETURNING *`,
      [`Verificar andamento: ${proc.numero_cnj}`, texto(corpo.observacoes, { campo: 'observações', max: 500 }) || 'Processo sem movimentação recente; verificar impulso processual.', venc, responsavelId, procId, u.id],
    );
    return [201, { tarefa }];
  }

  return null;
}
