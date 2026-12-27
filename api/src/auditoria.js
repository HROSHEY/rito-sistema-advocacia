// Trilha de auditoria somente-inclusão (Issue #27).
// Tabela protegida por RLS e trigger no banco (bloqueia UPDATE e DELETE).
import { linha, linhas, query } from './db.js';
import { inteiro, texto } from './http.js';
import { exigirDono, exigirJuridico, ipDe } from './auth.js';
import { lerAjustes } from './ajustes.js';
import { hoje as hojeLocal } from './datas.js';

export async function registrarAuditoria({ usuario, acao, entidade, entidadeId = null, antes = null, depois = null, motivo = null, req = null, obrigatoria = false }) {
  try {
    await query(
      `INSERT INTO auditoria (usuario_id, usuario_nome, acao, entidade, entidade_id, antes, depois, motivo, ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        usuario?.id ?? null,
        usuario?.nome ?? null,
        String(acao).slice(0, 80),
        String(entidade).slice(0, 80),
        entidadeId != null ? String(entidadeId).slice(0, 80) : null,
        antes ? JSON.stringify(antes) : null,
        depois ? JSON.stringify(depois) : null,
        motivo ? String(motivo).slice(0, 500) : null,
        req ? ipDe(req).slice(0, 60) : null,
      ],
    );
  } catch (e) {
    console.error('Falha ao gravar auditoria:', e.message);
    if (obrigatoria) throw e;
  }
}

export async function montarAuditoriaDiaria() {
  const { fuso } = await lerAjustes();
  const hoje = hojeLocal(new Date(), fuso);
  const amanha = new Date(Date.parse(`${hoje}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);

  const [
    semResponsavel,
    semConferencia,
    internoMaiorFatal,
    fataisSemPeca,
    vencidosSemComprovante,
    intimacoesNaoTratadas,
    republicacoesPendentes,
    falhasCaptura,
    lembretesProximos,
    prazosInternosVencidos,
    falhasCapturaOab,
    falhasNotificacao,
    responsavelInativo,
  ] = await Promise.all([
    linhas(`SELECT z.id, z.descricao, z.vencimento, p.numero_cnj
      FROM prazos z LEFT JOIN processos p ON p.id = z.processo_id
      WHERE z.situacao = 'aberto' AND z.responsavel_id IS NULL ORDER BY z.vencimento LIMIT 50`),
    linhas(`SELECT z.id, z.descricao, z.vencimento, r.nome AS responsavel_nome, p.numero_cnj
      FROM prazos z LEFT JOIN usuarios r ON r.id = z.responsavel_id LEFT JOIN processos p ON p.id = z.processo_id
      WHERE z.situacao = 'aberto' AND z.conferido_em IS NULL ORDER BY z.vencimento LIMIT 50`),
    linhas(`SELECT z.id, z.descricao, z.prazo_interno, z.vencimento, r.nome AS responsavel_nome, p.numero_cnj
      FROM prazos z LEFT JOIN usuarios r ON r.id = z.responsavel_id LEFT JOIN processos p ON p.id = z.processo_id
      WHERE z.situacao = 'aberto' AND z.prazo_interno IS NOT NULL AND z.prazo_interno > z.vencimento ORDER BY z.vencimento LIMIT 50`),
    linhas(`SELECT z.id, z.descricao, z.vencimento, z.etapa, r.nome AS responsavel_nome, p.numero_cnj
      FROM prazos z LEFT JOIN usuarios r ON r.id = z.responsavel_id LEFT JOIN processos p ON p.id = z.processo_id
      WHERE z.situacao = 'aberto' AND z.vencimento <= $1::date AND z.etapa IN ('cadastrado', 'distribuido')
      ORDER BY z.vencimento LIMIT 50`, [amanha]),
    linhas(`SELECT z.id, z.descricao, z.vencimento, z.etapa, r.nome AS responsavel_nome, p.numero_cnj
      FROM prazos z LEFT JOIN usuarios r ON r.id = z.responsavel_id LEFT JOIN processos p ON p.id = z.processo_id
      WHERE z.situacao = 'aberto' AND z.vencimento < $1::date AND z.protocolado_em IS NULL
      ORDER BY z.vencimento LIMIT 50`, [hoje]),
    linhas(`SELECT i.id, i.tipo_comunicacao, i.tipo_documento, i.sigla_tribunal, i.data_disponibilizacao, i.numero_cnj
      FROM intimacoes i
      WHERE i.lida_em IS NULL AND i.tratada_em IS NULL AND NOT i.cancelada AND i.principal_id IS NULL
      ORDER BY i.data_disponibilizacao LIMIT 50`),
    linhas(`SELECT i.id, i.tipo_comunicacao, i.tipo_documento, i.sigla_tribunal, i.data_disponibilizacao, i.numero_cnj
      FROM intimacoes i
      WHERE i.lida_em IS NULL AND i.tratada_em IS NULL AND NOT i.cancelada AND i.principal_id IS NULL
        AND EXISTS (SELECT 1 FROM intimacoes c WHERE c.principal_id = i.id AND c.data_disponibilizacao < i.data_disponibilizacao)
      ORDER BY i.data_disponibilizacao LIMIT 50`),
    linhas(`SELECT id, numero_cnj, tribunal, falhas_seguidas, ultimo_erro
      FROM processos WHERE falhas_seguidas > 0 AND arquivado_em IS NULL ORDER BY falhas_seguidas DESC LIMIT 30`),
    linhas(`SELECT z.id, z.descricao, z.vencimento, z.prazo_interno, z.prioridade, z.alertas_dias, r.nome AS responsavel_nome, p.numero_cnj,
        (z.vencimento - $1::date) AS dias_para_fatal,
        CASE WHEN z.prazo_interno IS NOT NULL THEN (z.prazo_interno - $1::date) ELSE NULL END AS dias_para_interno
      FROM prazos z LEFT JOIN usuarios r ON r.id = z.responsavel_id LEFT JOIN processos p ON p.id = z.processo_id
      WHERE z.situacao = 'aberto'
        AND ((z.vencimento - $1::date) = ANY(z.alertas_dias) OR (z.prazo_interno IS NOT NULL AND (z.prazo_interno - $1::date) = ANY(z.alertas_dias)))
      ORDER BY z.vencimento LIMIT 50`, [hoje]),
    linhas(`SELECT z.id, z.descricao, z.prazo_interno, z.vencimento, r.nome AS responsavel_nome, p.numero_cnj
      FROM prazos z LEFT JOIN usuarios r ON r.id = z.responsavel_id LEFT JOIN processos p ON p.id = z.processo_id
      WHERE z.situacao = 'aberto' AND z.prazo_interno IS NOT NULL AND z.prazo_interno < $1::date
      ORDER BY z.prazo_interno LIMIT 50`, [hoje]),
    linhas(`SELECT o.id, o.numero, o.uf, o.ultima_data, o.falhas_seguidas, o.ultimo_erro, us.nome AS usuario_nome
      FROM oabs_monitoradas o LEFT JOIN usuarios us ON us.id = o.usuario_id
      WHERE o.ativo AND (o.falhas_seguidas > 0 OR o.ultima_data IS NULL OR o.ultima_data < ($1::date - 2))
      ORDER BY o.falhas_seguidas DESC, o.ultima_data NULLS FIRST LIMIT 30`, [hoje]),
    linhas(`SELECT id, jid, tipo, erro, tentativas, criado_em
      FROM wa_fila WHERE situacao = 'erro' ORDER BY criado_em DESC LIMIT 30`),
    linhas(`SELECT z.id, z.descricao, z.vencimento, r.nome AS responsavel_nome, p.numero_cnj
      FROM prazos z JOIN usuarios r ON r.id = z.responsavel_id LEFT JOIN processos p ON p.id = z.processo_id
      WHERE z.situacao = 'aberto' AND r.ativo = false
      ORDER BY z.vencimento LIMIT 50`),
  ]);

  const resumo = {
    sem_responsavel: semResponsavel.length,
    sem_conferencia: semConferencia.length,
    interno_maior_fatal: internoMaiorFatal.length,
    fatais_sem_peca: fataisSemPeca.length,
    vencidos_sem_comprovante: vencidosSemComprovante.length,
    intimacoes_nao_tratadas: intimacoesNaoTratadas.length,
    republicacoes_pendentes: republicacoesPendentes.length,
    falhas_captura: falhasCaptura.length,
    lembretes_hoje: lembretesProximos.length,
    prazos_internos_vencidos: prazosInternosVencidos.length,
    falhas_captura_oab: falhasCapturaOab.length,
    falhas_notificacao: falhasNotificacao.length,
    responsavel_inativo: responsavelInativo.length,
  };
  const total_inconsistencias =
    resumo.sem_responsavel +
    resumo.sem_conferencia +
    resumo.interno_maior_fatal +
    resumo.fatais_sem_peca +
    resumo.vencidos_sem_comprovante +
    resumo.intimacoes_nao_tratadas +
    resumo.republicacoes_pendentes +
    resumo.falhas_captura +
    resumo.prazos_internos_vencidos +
    resumo.falhas_captura_oab +
    resumo.falhas_notificacao +
    resumo.responsavel_inativo;

  return {
    data_referencia: hoje,
    gerado_em: new Date().toISOString(),
    total_inconsistencias,
    resumo,
    listas: {
      sem_responsavel: semResponsavel,
      sem_conferencia: semConferencia,
      interno_maior_fatal: internoMaiorFatal,
      fatais_sem_peca: fataisSemPeca,
      vencidos_sem_comprovante: vencidosSemComprovante,
      intimacoes_nao_tratadas: intimacoesNaoTratadas,
      republicacoes_pendentes: republicacoesPendentes,
      falhas_captura: falhasCaptura,
      lembretes_proximos: lembretesProximos,
      prazos_internos_vencidos: prazosInternosVencidos,
      falhas_captura_oab: falhasCapturaOab,
      falhas_notificacao: falhasNotificacao,
      responsavel_inativo: responsavelInativo,
    },
  };
}

export async function rotasAuditoria(req, caminho, _corpo, u, params) {
  if (caminho === '/api/auditoria/diaria' && req.method === 'GET') {
    exigirJuridico(u);
    return [200, await montarAuditoriaDiaria()];
  }
  if (caminho === '/api/auditoria' && req.method === 'GET') {
    exigirDono(u);
    const entidade = texto(params.get('entidade'), { campo: 'entidade', max: 60 });
    const limite = inteiro(params.get('limite'), { campo: 'limite', min: 1, max: 500 }) || 100;
    const vals = [];
    const where = [];
    if (entidade) {
      vals.push(entidade);
      where.push(`entidade = $${vals.length}`);
    }
    const registros = await linhas(
      `SELECT id, usuario_id, usuario_nome, acao, entidade, entidade_id, antes, depois, motivo, ip, criado_em
       FROM auditoria
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY criado_em DESC, id DESC
       LIMIT ${limite}`,
      vals,
    );
    return [200, { registros }];
  }
  return null;
}
