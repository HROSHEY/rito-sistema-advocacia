// Rotas da Fase 4 — Gestão de Acordos, Propostas, Alçadas, Parcelamentos e Obrigações Não Financeiras.
import { linha, linhas, query, transacao } from './db.js';
import { booleano, data, falha, inteiro, opcao, texto } from './http.js';
import { exigirAdvogado, exigirJuridico } from './auth.js';
import { registrarAuditoria } from './auditoria.js';

const STATUS_ACORDO = ['em_negociacao', 'aguardando_aprovacao', 'aprovado', 'em_cumprimento', 'cumprido', 'descumprido', 'cancelado'];
const TIPOS_PROPOSTA = ['proposta', 'contraproposta'];
const ORIGENS_PROPOSTA = ['escritorio', 'cliente', 'parte_contraria'];

function centavosValidos(v, campo) {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) falha(400, `${campo} inválido.`);
  return n;
}

async function verificarConclusaoAcordo(acordoId, req, u) {
  const ac = await linha('SELECT * FROM acordos WHERE id = $1 FOR UPDATE', [acordoId]);
  if (!ac || ['cumprido', 'cancelado', 'descumprido'].includes(ac.status)) return ac;

  const pendParc = await linha(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status IN ('pendente', 'atrasado'))::int AS abertas
     FROM acordo_parcelas WHERE acordo_id = $1`,
    [acordoId],
  );
  const pendObrig = await linha(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'pendente')::int AS abertas
     FROM acordo_obrigacoes WHERE acordo_id = $1`,
    [acordoId],
  );

  const temItens = (pendParc?.total || 0) + (pendObrig?.total || 0) > 0;
  if (temItens && pendParc.abertas === 0 && pendObrig.abertas === 0) {
    const atualizado = await linha(
      `UPDATE acordos SET status = 'cumprido', atualizado_em = now() WHERE id = $1 RETURNING *`,
      [acordoId],
    );
    if (ac.encerrar_processo_ao_cumprir) {
      await query(
        `UPDATE processos SET arquivado_em = COALESCE(arquivado_em, now()), monitorar = false WHERE id = $1`,
        [ac.processo_id],
      );
      await registrarAuditoria(req, u, {
        acao: 'acordo.encerrar_processo',
        entidade: 'processo',
        entidade_id: ac.processo_id,
        motivo: `Acordo #${acordoId} cumprido integralmente`,
      });
    }
    return atualizado;
  }
  return ac;
}

export async function rotasAcordos(req, caminho, corpo, u, params) {
  if (caminho === '/api/acordos' && req.method === 'GET') {
    exigirJuridico(u);
    const processoId = params.get('processo_id') ? inteiro(params.get('processo_id'), 'processo_id') : null;
    const clienteId = params.get('cliente_id') ? inteiro(params.get('cliente_id'), 'cliente_id') : null;
    const responsavelId = params.get('responsavel_id') ? inteiro(params.get('responsavel_id'), 'responsavel_id') : null;
    const status = params.get('status') ? opcao(params.get('status'), STATUS_ACORDO, 'status') : null;

    const conds = ['1=1'];
    const vals = [];
    const add = (sql, v) => { vals.push(v); conds.push(sql.replace('$?', `$${vals.length}`)); };
    if (processoId) add('a.processo_id = $?', processoId);
    if (clienteId) add('a.cliente_id = $?', clienteId);
    if (responsavelId) add('a.responsavel_id = $?', responsavelId);
    if (status) add('a.status = $?', status);

    const lista = await linhas(
      `SELECT a.*,
              p.numero_cnj AS processo_cnj,
              p.arquivado_em AS processo_arquivado_em,
              c.nome AS cliente_nome,
              u.nome AS responsavel_nome,
              ap.nome AS aprovado_por_nome,
              COALESCE((SELECT COUNT(*)::int FROM acordo_parcelas apc WHERE apc.acordo_id = a.id), 0) AS parcelas_total,
              COALESCE((SELECT COUNT(*)::int FROM acordo_parcelas apc WHERE apc.acordo_id = a.id AND apc.status = 'pago'), 0) AS parcelas_pagas,
              COALESCE((SELECT COUNT(*)::int FROM acordo_parcelas apc WHERE apc.acordo_id = a.id AND apc.status IN ('pendente', 'atrasado') AND apc.vencimento < CURRENT_DATE), 0) AS parcelas_atrasadas,
              COALESCE((SELECT COUNT(*)::int FROM acordo_parcelas apc WHERE apc.acordo_id = a.id AND apc.status = 'pendente' AND apc.vencimento BETWEEN CURRENT_DATE AND CURRENT_DATE + 7), 0) AS parcelas_proximas,
              COALESCE((SELECT SUM(apc.valor_centavos)::bigint FROM acordo_parcelas apc WHERE apc.acordo_id = a.id AND apc.status = 'pago'), 0) AS valor_pago_centavos,
              COALESCE((SELECT SUM(apc.valor_centavos)::bigint FROM acordo_parcelas apc WHERE apc.acordo_id = a.id AND apc.status IN ('pendente', 'atrasado')), 0) AS valor_pendente_centavos,
              COALESCE((SELECT COUNT(*)::int FROM acordo_obrigacoes ao WHERE ao.acordo_id = a.id AND ao.status = 'pendente'), 0) AS obrigacoes_pendentes
       FROM acordos a
       JOIN processos p ON p.id = a.processo_id
       LEFT JOIN clientes c ON c.id = a.cliente_id
       LEFT JOIN usuarios u ON u.id = a.responsavel_id
       LEFT JOIN usuarios ap ON ap.id = a.aprovado_por
       WHERE ${conds.join(' AND ')}
       ORDER BY a.atualizado_em DESC, a.id DESC`,
      vals,
    );

    const alertasParcelas = await linhas(
      `SELECT apc.id, apc.acordo_id, apc.numero, apc.vencimento, apc.valor_centavos, apc.status,
              a.titulo AS acordo_titulo, p.numero_cnj AS processo_cnj,
              (apc.vencimento < CURRENT_DATE) AS atrasada
       FROM acordo_parcelas apc
       JOIN acordos a ON a.id = apc.acordo_id
       JOIN processos p ON p.id = a.processo_id
       WHERE apc.status IN ('pendente', 'atrasado')
         AND apc.vencimento <= CURRENT_DATE + 7
         AND a.status NOT IN ('cancelado', 'cumprido')
       ORDER BY apc.vencimento ASC`,
    );

    return [200, {
      acordos: lista.map((a) => ({
        ...a,
        valor_proposto_centavos: Number(a.valor_proposto_centavos || 0),
        valor_final_centavos: Number(a.valor_final_centavos || 0),
        alcada_aprovacao_centavos: a.alcada_aprovacao_centavos != null ? Number(a.alcada_aprovacao_centavos) : null,
        valor_pago_centavos: Number(a.valor_pago_centavos || 0),
        valor_pendente_centavos: Number(a.valor_pendente_centavos || 0),
      })),
      alertas_parcelas: alertasParcelas.map((x) => ({
        ...x,
        valor_centavos: Number(x.valor_centavos || 0),
      })),
    }];
  }

  let m = caminho.match(/^\/api\/acordos\/(\d+)$/);
  if (m && req.method === 'GET') {
    exigirJuridico(u);
    const id = inteiro(m[1], 'acordo');
    const acordo = await linha(
      `SELECT a.*, p.numero_cnj AS processo_cnj, c.nome AS cliente_nome,
              u.nome AS responsavel_nome, ap.nome AS aprovado_por_nome
       FROM acordos a
       JOIN processos p ON p.id = a.processo_id
       LEFT JOIN clientes c ON c.id = a.cliente_id
       LEFT JOIN usuarios u ON u.id = a.responsavel_id
       LEFT JOIN usuarios ap ON ap.id = a.aprovado_por
       WHERE a.id = $1`,
      [id],
    );
    if (!acordo) falha(404, 'Acordo não encontrado.');
    const [propostas, parcelas, obrigacoes] = await Promise.all([
      linhas(
        `SELECT pr.*, u.nome AS autor_nome
         FROM acordo_propostas pr
         LEFT JOIN usuarios u ON u.id = pr.autor_id
         WHERE pr.acordo_id = $1
         ORDER BY pr.criado_em DESC, pr.id DESC`,
        [id],
      ),
      linhas('SELECT * FROM acordo_parcelas WHERE acordo_id = $1 ORDER BY numero ASC, vencimento ASC', [id]),
      linhas(
        `SELECT ao.*, u.nome AS responsavel_nome
         FROM acordo_obrigacoes ao
         LEFT JOIN usuarios u ON u.id = ao.responsavel_id
         WHERE ao.acordo_id = $1
         ORDER BY ao.id ASC`,
        [id],
      ),
    ]);
    return [200, {
      acordo: {
        ...acordo,
        valor_proposto_centavos: Number(acordo.valor_proposto_centavos || 0),
        valor_final_centavos: Number(acordo.valor_final_centavos || 0),
        alcada_aprovacao_centavos: acordo.alcada_aprovacao_centavos != null ? Number(acordo.alcada_aprovacao_centavos) : null,
      },
      propostas: propostas.map((p) => ({ ...p, valor_centavos: Number(p.valor_centavos || 0) })),
      parcelas: parcelas.map((p) => ({ ...p, valor_centavos: Number(p.valor_centavos || 0) })),
      obrigacoes,
    }];
  }

  if (caminho === '/api/acordos' && req.method === 'POST') {
    exigirAdvogado(u);
    const processoId = inteiro(corpo?.processo_id, 'processo_id');
    const proc = await linha('SELECT id, responsavel_id FROM processos WHERE id = $1', [processoId]);
    if (!proc) falha(404, 'Processo não encontrado.');

    const titulo = texto(corpo?.titulo, 'titulo', 200);
    if (!titulo) falha(400, 'Informe o título do acordo.');

    const clienteId = corpo?.cliente_id ? inteiro(corpo.cliente_id, 'cliente_id') : null;
    const parteContraria = texto(corpo?.parte_contraria, 'parte_contraria', 200);
    const valorProposto = centavosValidos(corpo?.valor_proposto_centavos, 'valor_proposto_centavos');
    const alcada = corpo?.alcada_aprovacao_centavos !== undefined && corpo?.alcada_aprovacao_centavos !== null && corpo?.alcada_aprovacao_centavos !== ''
      ? centavosValidos(corpo.alcada_aprovacao_centavos, 'alcada_aprovacao_centavos')
      : null;
    const observacoes = texto(corpo?.observacoes, 'observacoes', 2000);
    const encerrarProc = booleano(corpo?.encerrar_processo_ao_cumprir, false);
    const respId = corpo?.responsavel_id ? inteiro(corpo.responsavel_id, 'responsavel_id') : (proc.responsavel_id || u.id);

    const precisaAprovacao = alcada !== null && valorProposto > alcada;
    const statusInicial = precisaAprovacao ? 'aguardando_aprovacao' : 'em_negociacao';

    const acordo = await transacao(async () => {
      const criado = await linha(
        `INSERT INTO acordos (
           processo_id, cliente_id, titulo, parte_contraria, status,
           valor_proposto_centavos, alcada_aprovacao_centavos, observacoes,
           encerrar_processo_ao_cumprir, responsavel_id, criado_por
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING *`,
        [processoId, clienteId, titulo, parteContraria, statusInicial, valorProposto, alcada, observacoes, encerrarProc, respId, u.id],
      );

      if (valorProposto > 0 || observacoes) {
        await query(
          `INSERT INTO acordo_propostas (acordo_id, tipo, origem, valor_centavos, condicoes, autor_id)
           VALUES ($1, 'proposta', $2, $3, $4, $5)`,
          [criado.id, corpo?.origem ? opcao(corpo.origem, ORIGENS_PROPOSTA, 'origem') : 'escritorio', valorProposto, observacoes || 'Proposta inicial', u.id],
        );
      }

      if (Array.isArray(corpo?.parcelas)) {
        for (let i = 0; i < corpo.parcelas.length; i++) {
          const p = corpo.parcelas[i];
          await query(
            `INSERT INTO acordo_parcelas (acordo_id, numero, vencimento, valor_centavos, observacoes)
             VALUES ($1, $2, $3::date, $4, $5)`,
            [criado.id, p.numero ? inteiro(p.numero, 'numero') : i + 1, data(p.vencimento, 'vencimento'), centavosValidos(p.valor_centavos, 'valor_centavos'), texto(p.observacoes, 'observacoes', 300)],
          );
        }
      }

      if (Array.isArray(corpo?.obrigacoes)) {
        for (const o of corpo.obrigacoes) {
          const desc = texto(o?.descricao, 'descricao', 300);
          if (!desc) continue;
          await query(
            `INSERT INTO acordo_obrigacoes (acordo_id, descricao, prazo, responsavel_id, observacoes)
             VALUES ($1, $2, $3::date, $4, $5)`,
            [criado.id, desc, o.prazo ? data(o.prazo, 'prazo') : null, o.responsavel_id ? inteiro(o.responsavel_id, 'responsavel_id') : respId, texto(o.observacoes, 'observacoes', 300)],
          );
        }
      }

      await registrarAuditoria(req, u, {
        acao: 'acordo.criar',
        entidade: 'acordo',
        entidade_id: criado.id,
        depois: { processo_id: processoId, titulo, valor_proposto_centavos: valorProposto, status: statusInicial },
      });

      return criado;
    });

    return [201, { acordo }];
  }

  m = caminho.match(/^\/api\/acordos\/(\d+)\/propostas$/);
  if (m && req.method === 'POST') {
    exigirJuridico(u);
    const acordoId = inteiro(m[1], 'acordo');
    const ac = await linha('SELECT * FROM acordos WHERE id = $1', [acordoId]);
    if (!ac) falha(404, 'Acordo não encontrado.');

    const tipo = corpo?.tipo ? opcao(corpo.tipo, TIPOS_PROPOSTA, 'tipo') : 'contraproposta';
    const origem = corpo?.origem ? opcao(corpo.origem, ORIGENS_PROPOSTA, 'origem') : 'parte_contraria';
    const valor = centavosValidos(corpo?.valor_centavos, 'valor_centavos');
    const condicoes = texto(corpo?.condicoes, 'condicoes', 1000);

    const precisaAprovacao = ac.alcada_aprovacao_centavos != null && valor > Number(ac.alcada_aprovacao_centavos);

    const proposta = await transacao(async () => {
      const p = await linha(
        `INSERT INTO acordo_propostas (acordo_id, tipo, origem, valor_centavos, condicoes, autor_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [acordoId, tipo, origem, valor, condicoes, u.id],
      );
      await query(
        `UPDATE acordos
         SET valor_proposto_centavos = $2,
             status = CASE WHEN $3 THEN 'aguardando_aprovacao' ELSE 'em_negociacao' END,
             atualizado_em = now()
         WHERE id = $1`,
        [acordoId, valor, precisaAprovacao],
      );
      return p;
    });

    return [201, { proposta: { ...proposta, valor_centavos: Number(proposta.valor_centavos) } }];
  }

  m = caminho.match(/^\/api\/acordos\/(\d+)\/aprovar$/);
  if (m && req.method === 'POST') {
    exigirAdvogado(u);
    const acordoId = inteiro(m[1], 'acordo');
    const ac = await linha('SELECT * FROM acordos WHERE id = $1', [acordoId]);
    if (!ac) falha(404, 'Acordo não encontrado.');

    const aprovar = corpo?.aprovar !== false;
    const valorFinal = corpo?.valor_final_centavos !== undefined
      ? centavosValidos(corpo.valor_final_centavos, 'valor_final_centavos')
      : Number(ac.valor_proposto_centavos || 0);
    const obs = texto(corpo?.observacoes, 'observacoes', 1000);

    const atualizado = await transacao(async () => {
      await query(
        `INSERT INTO acordo_propostas (acordo_id, tipo, origem, valor_centavos, condicoes, autor_id)
         VALUES ($1, $2, 'escritorio', $3, $4, $5)`,
        [acordoId, aprovar ? 'aprovacao' : 'rejeicao', valorFinal, obs || (aprovar ? 'Acordo aprovado na alçada' : 'Proposta rejeitada'), u.id],
      );

      const temParcelas = await linha('SELECT COUNT(*)::int AS total FROM acordo_parcelas WHERE acordo_id = $1', [acordoId]);
      const novoStatus = aprovar ? (temParcelas.total > 0 ? 'em_cumprimento' : 'aprovado') : 'em_negociacao';

      const r = await linha(
        `UPDATE acordos
         SET status = $2,
             valor_final_centavos = CASE WHEN $3 THEN $4 ELSE valor_final_centavos END,
             aprovado_por = CASE WHEN $3 THEN $5 ELSE aprovado_por END,
             aprovado_em = CASE WHEN $3 THEN now() ELSE aprovado_em END,
             atualizado_em = now()
         WHERE id = $1
         RETURNING *`,
        [acordoId, novoStatus, aprovar, valorFinal, u.id],
      );

      await registrarAuditoria(req, u, {
        acao: aprovar ? 'acordo.aprovar' : 'acordo.rejeitar',
        entidade: 'acordo',
        entidade_id: acordoId,
        motivo: obs || (aprovar ? 'Aprovação de acordo' : 'Rejeição de proposta'),
        depois: { status: novoStatus, valor_final_centavos: valorFinal },
      });
      return r;
    });

    return [200, { acordo: atualizado }];
  }

  m = caminho.match(/^\/api\/acordos\/(\d+)\/parcelas$/);
  if (m && req.method === 'POST') {
    exigirAdvogado(u);
    const acordoId = inteiro(m[1], 'acordo');
    const ac = await linha('SELECT * FROM acordos WHERE id = $1', [acordoId]);
    if (!ac) falha(404, 'Acordo não encontrado.');

    const lista = Array.isArray(corpo?.parcelas) ? corpo.parcelas : [];
    if (!lista.length) falha(400, 'Informe ao menos uma parcela.');

    const criadas = await transacao(async () => {
      const out = [];
      for (let i = 0; i < lista.length; i++) {
        const p = lista[i];
        const row = await linha(
          `INSERT INTO acordo_parcelas (acordo_id, numero, vencimento, valor_centavos, observacoes)
           VALUES ($1, $2, $3::date, $4, $5)
           RETURNING *`,
          [acordoId, p.numero ? inteiro(p.numero, 'numero') : i + 1, data(p.vencimento, 'vencimento'), centavosValidos(p.valor_centavos, 'valor_centavos'), texto(p.observacoes, 'observacoes', 300)],
        );
        out.push({ ...row, valor_centavos: Number(row.valor_centavos) });
      }
      if (ac.status === 'aprovado') {
        await query(`UPDATE acordos SET status = 'em_cumprimento', atualizado_em = now() WHERE id = $1`, [acordoId]);
      }
      return out;
    });

    return [201, { parcelas: criadas }];
  }

  m = caminho.match(/^\/api\/acordos\/parcelas\/(\d+)\/pagar$/);
  if (m && req.method === 'POST') {
    exigirJuridico(u);
    const parcelaId = inteiro(m[1], 'parcela');
    const parc = await linha('SELECT * FROM acordo_parcelas WHERE id = $1', [parcelaId]);
    if (!parc) falha(404, 'Parcela não encontrada.');

    const pagoEm = corpo?.pago_em ? data(corpo.pago_em, 'pago_em') : new Date().toISOString().slice(0, 10);
    const compNome = texto(corpo?.comprovante_nome, 'comprovante_nome', 200) || 'Comprovante registrado';
    const compUrl = texto(corpo?.comprovante_url, 'comprovante_url', 500);
    const obs = texto(corpo?.observacoes, 'observacoes', 500);

    const resultado = await transacao(async () => {
      const atualizada = await linha(
        `UPDATE acordo_parcelas
         SET status = 'pago', pago_em = $2::date, comprovante_nome = $3, comprovante_url = $4, observacoes = COALESCE($5, observacoes)
         WHERE id = $1
         RETURNING *`,
        [parcelaId, pagoEm, compNome, compUrl, obs],
      );
      await registrarAuditoria(req, u, {
        acao: 'acordo.parcela_paga',
        entidade: 'acordo_parcela',
        entidade_id: parcelaId,
        motivo: `Parcela #${parc.numero} paga com comprovante`,
        depois: { pago_em: pagoEm, comprovante_nome: compNome },
      });
      const acordo = await verificarConclusaoAcordo(parc.acordo_id, req, u);
      return { parcela: { ...atualizada, valor_centavos: Number(atualizada.valor_centavos) }, acordo };
    });

    return [200, resultado];
  }

  m = caminho.match(/^\/api\/acordos\/(\d+)\/obrigacoes$/);
  if (m && req.method === 'POST') {
    exigirJuridico(u);
    const acordoId = inteiro(m[1], 'acordo');
    const ac = await linha('SELECT * FROM acordos WHERE id = $1', [acordoId]);
    if (!ac) falha(404, 'Acordo não encontrado.');

    const descricao = texto(corpo?.descricao, 'descricao', 300);
    if (!descricao) falha(400, 'Informe a descrição da obrigação.');
    const prazo = corpo?.prazo ? data(corpo.prazo, 'prazo') : null;
    const respId = corpo?.responsavel_id ? inteiro(corpo.responsavel_id, 'responsavel_id') : ac.responsavel_id;
    const obs = texto(corpo?.observacoes, 'observacoes', 300);

    const obrigacao = await linha(
      `INSERT INTO acordo_obrigacoes (acordo_id, descricao, prazo, responsavel_id, observacoes)
       VALUES ($1, $2, $3::date, $4, $5)
       RETURNING *`,
      [acordoId, descricao, prazo, respId, obs],
    );
    return [201, { obrigacao }];
  }

  m = caminho.match(/^\/api\/acordos\/obrigacoes\/(\d+)\/cumprir$/);
  if (m && req.method === 'POST') {
    exigirJuridico(u);
    const obrigacaoId = inteiro(m[1], 'obrigacao');
    const ob = await linha('SELECT * FROM acordo_obrigacoes WHERE id = $1', [obrigacaoId]);
    if (!ob) falha(404, 'Obrigação não encontrada.');

    const resultado = await transacao(async () => {
      const atualizada = await linha(
        `UPDATE acordo_obrigacoes SET status = 'cumprida', cumprida_em = now() WHERE id = $1 RETURNING *`,
        [obrigacaoId],
      );
      const acordo = await verificarConclusaoAcordo(ob.acordo_id, req, u);
      return { obrigacao: atualizada, acordo };
    });
    return [200, resultado];
  }

  m = caminho.match(/^\/api\/acordos\/(\d+)$/);
  if (m && req.method === 'PATCH') {
    exigirAdvogado(u);
    const id = inteiro(m[1], 'acordo');
    const ac = await linha('SELECT * FROM acordos WHERE id = $1', [id]);
    if (!ac) falha(404, 'Acordo não encontrado.');

    const status = corpo?.status ? opcao(corpo.status, STATUS_ACORDO, 'status') : ac.status;
    const encerrarProc = corpo?.encerrar_processo_ao_cumprir !== undefined
      ? booleano(corpo.encerrar_processo_ao_cumprir, ac.encerrar_processo_ao_cumprir)
      : ac.encerrar_processo_ao_cumprir;
    const obs = corpo?.observacoes !== undefined ? texto(corpo.observacoes, 'observacoes', 2000) : ac.observacoes;

    const atualizado = await transacao(async () => {
      const r = await linha(
        `UPDATE acordos
         SET status = $2, encerrar_processo_ao_cumprir = $3, observacoes = $4, atualizado_em = now()
         WHERE id = $1
         RETURNING *`,
        [id, status, encerrarProc, obs],
      );
      if (status === 'cumprido' && encerrarProc) {
        await query(`UPDATE processos SET arquivado_em = COALESCE(arquivado_em, now()), monitorar = false WHERE id = $1`, [ac.processo_id]);
      }
      await registrarAuditoria(req, u, {
        acao: 'acordo.atualizar',
        entidade: 'acordo',
        entidade_id: id,
        depois: { status, encerrar_processo_ao_cumprir: encerrarProc },
      });
      return r;
    });

    return [200, { acordo: atualizado }];
  }

  return null;
}
