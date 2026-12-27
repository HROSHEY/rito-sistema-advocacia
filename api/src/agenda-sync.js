// Agenda Inteligente unificada + integração opcional Google Agenda / Outlook (OAuth e feed iCal).
// Regra de segurança: a sincronização externa é espelho de apoio e nunca substitui o controle oficial interno do Rito.
import crypto from 'node:crypto';
import { banco, comConta, linha, linhas, query } from './db.js';
import { booleano, data, falha, inteiro, opcao, texto } from './http.js';
import { ehJuridico } from './auth.js';
import { CONTEXTO, cifrar, decifrar } from './segredos.js';
import { registrarAuditoria } from './auditoria.js';

const PROVEDORES = ['google', 'outlook'];
const MODOS = ['oauth', 'ical'];
const FUSOS_VALIDOS = new Set(['America/Sao_Paulo', 'America/Manaus', 'America/Belem', 'America/Fortaleza', 'America/Recife', 'America/Cuiaba', 'America/Rio_Branco', 'UTC']);

function isoData(v) {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function isoDataHora(v) {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString();
  const s = String(v);
  return s.length === 10 ? `${s}T12:00:00.000Z` : s;
}

/**
 * Agenda unificada: combina compromissos/audiências, prazos fatais, prazos internos e tarefas.
 */
export async function agendaUnificada(u, params) {
  const hoje = new Date().toISOString().slice(0, 10);
  const de = data(params.get('de'), { campo: 'de' }) || new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  const ate = data(params.get('ate'), { campo: 'ate' }) || new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10);
  if (de > ate) falha(400, 'A data inicial deve ser anterior ou igual à final.');
  const responsavelId = inteiro(params.get('responsavel_id'), { campo: 'responsável' });
  const clienteId = inteiro(params.get('cliente_id'), { campo: 'cliente' });
  const incluirConcluidos = booleano(params.get('incluir_concluidos'), false);

  const itens = [];

  // 1. Compromissos e audiências
  const compRows = await linhas(`
    SELECT c.id, c.tipo, c.titulo, c.inicio, c.modalidade, c.local, c.situacao, c.prioridade,
      c.responsavel_id, us.nome AS responsavel_nome,
      c.cliente_id, COALESCE(cl.nome, p.numero_cnj, 'Sem cliente') AS cliente_nome,
      c.processo_id, p.numero_cnj, (COALESCE(p.nivel_sigilo, 0) > 0) AS sigiloso, c.intimacao_id
    FROM compromissos c
    LEFT JOIN usuarios us ON us.id = c.responsavel_id
    LEFT JOIN clientes cl ON cl.id = c.cliente_id
    LEFT JOIN processos p ON p.id = c.processo_id
    WHERE c.inicio >= ($1::date)::timestamptz
      AND c.inicio < (($2::date + 1))::timestamptz
      AND ($3::int IS NULL OR c.responsavel_id = $3)
      AND ($4::int IS NULL OR c.cliente_id = $4)
      AND ($5::boolean OR c.situacao NOT IN ('cancelado'))
    ORDER BY c.inicio ASC`, [de, ate, responsavelId || null, clienteId || null, incluirConcluidos]);

  for (const c of compRows) {
    itens.push({
      uid: `compromisso-${c.id}`,
      entidade_tipo: 'compromisso',
      entidade_id: c.id,
      categoria: c.tipo === 'audiencia' ? 'audiencia' : 'compromisso',
      subtipo: c.tipo,
      titulo: c.titulo || (c.tipo === 'audiencia' ? `Audiência · ${c.cliente_nome}` : `${c.tipo} · ${c.cliente_nome}`),
      data: isoData(c.inicio),
      inicio: isoDataHora(c.inicio),
      dia_inteiro: false,
      situacao: c.situacao,
      prioridade: c.prioridade || 'normal',
      responsavel_id: c.responsavel_id,
      responsavel_nome: c.responsavel_nome || null,
      cliente_id: c.cliente_id,
      cliente_nome: c.cliente_nome,
      processo_id: c.processo_id,
      numero_cnj: c.numero_cnj || null,
      sigiloso: !!c.sigiloso,
      intimacao_id: c.intimacao_id || null,
      local: c.local || null,
      modalidade: c.modalidade,
    });
  }

  // 2. Prazos fatais e prazos internos (apenas perfil jurídico)
  if (ehJuridico(u)) {
    const prazoRows = await linhas(`
      SELECT z.id, z.descricao, z.vencimento, z.prazo_interno, z.situacao, z.etapa, z.prioridade,
        z.conferido_em, z.responsavel_id, us.nome AS responsavel_nome,
        z.cliente_id, COALESCE(cl.nome, p.numero_cnj, 'Sem cliente') AS cliente_nome,
        z.processo_id, p.numero_cnj, (COALESCE(p.nivel_sigilo, 0) > 0) AS sigiloso, z.intimacao_id
      FROM prazos z
      LEFT JOIN usuarios us ON us.id = z.responsavel_id
      LEFT JOIN clientes cl ON cl.id = z.cliente_id
      LEFT JOIN processos p ON p.id = z.processo_id
      WHERE ((z.vencimento BETWEEN $1 AND $2) OR (z.prazo_interno IS NOT NULL AND z.prazo_interno BETWEEN $1 AND $2))
        AND ($3::int IS NULL OR z.responsavel_id = $3)
        AND ($4::int IS NULL OR z.cliente_id = $4)
        AND ($5::boolean OR z.situacao = 'aberto')
      ORDER BY z.vencimento ASC`, [de, ate, responsavelId || null, clienteId || null, incluirConcluidos]);

    for (const z of prazoRows) {
      const venc = isoData(z.vencimento);
      const pint = isoData(z.prazo_interno);
      if (venc >= de && venc <= ate) {
        itens.push({
          uid: `prazo-${z.id}`,
          entidade_tipo: 'prazo',
          entidade_id: z.id,
          categoria: 'prazo_fatal',
          subtipo: z.etapa || 'cadastrado',
          titulo: z.descricao,
          data: venc,
          inicio: `${venc}T18:00:00.000Z`,
          dia_inteiro: true,
          situacao: z.situacao,
          prioridade: z.prioridade || 'normal',
          atrasado: z.situacao === 'aberto' && venc < hoje,
          conferido: !!z.conferido_em,
          responsavel_id: z.responsavel_id,
          responsavel_nome: z.responsavel_nome || null,
          cliente_id: z.cliente_id,
          cliente_nome: z.cliente_nome,
          processo_id: z.processo_id,
          numero_cnj: z.numero_cnj || null,
          sigiloso: !!z.sigiloso,
          intimacao_id: z.intimacao_id || null,
        });
      }
      if (pint && pint >= de && pint <= ate) {
        itens.push({
          uid: `prazo_interno-${z.id}`,
          entidade_tipo: 'prazo_interno',
          entidade_id: z.id,
          categoria: 'prazo_interno',
          subtipo: z.etapa || 'cadastrado',
          titulo: `Interno: ${z.descricao}`,
          data: pint,
          inicio: `${pint}T14:00:00.000Z`,
          dia_inteiro: true,
          situacao: z.situacao,
          prioridade: z.prioridade || 'normal',
          atrasado: z.situacao === 'aberto' && pint < hoje,
          conferido: !!z.conferido_em,
          responsavel_id: z.responsavel_id,
          responsavel_nome: z.responsavel_nome || null,
          cliente_id: z.cliente_id,
          cliente_nome: z.cliente_nome,
          processo_id: z.processo_id,
          numero_cnj: z.numero_cnj || null,
          sigiloso: !!z.sigiloso,
          intimacao_id: z.intimacao_id || null,
        });
      }
    }
  }

  // 3. Tarefas com vencimento
  const tarefaRows = await linhas(`
    SELECT t.id, t.titulo, t.vencimento, t.situacao, t.prioridade,
      t.responsavel_id, us.nome AS responsavel_nome,
      t.cliente_id, COALESCE(cl.nome, p.numero_cnj, 'Sem cliente') AS cliente_nome,
      t.processo_id, p.numero_cnj, (COALESCE(p.nivel_sigilo, 0) > 0) AS sigiloso, t.intimacao_id
    FROM tarefas t
    LEFT JOIN usuarios us ON us.id = t.responsavel_id
    LEFT JOIN clientes cl ON cl.id = t.cliente_id
    LEFT JOIN processos p ON p.id = t.processo_id
    WHERE t.vencimento BETWEEN $1 AND $2
      AND ($3::int IS NULL OR t.responsavel_id = $3)
      AND ($4::int IS NULL OR t.cliente_id = $4)
      AND ($5::boolean OR t.situacao = 'aberta')
    ORDER BY t.vencimento ASC`, [de, ate, responsavelId || null, clienteId || null, incluirConcluidos]);

  for (const t of tarefaRows) {
    const venc = isoData(t.vencimento);
    itens.push({
      uid: `tarefa-${t.id}`,
      entidade_tipo: 'tarefa',
      entidade_id: t.id,
      categoria: 'tarefa',
      subtipo: 'tarefa',
      titulo: t.titulo,
      data: venc,
      inicio: `${venc}T12:00:00.000Z`,
      dia_inteiro: true,
      situacao: t.situacao,
      prioridade: t.prioridade || 'normal',
      atrasado: t.situacao === 'aberta' && venc < hoje,
      responsavel_id: t.responsavel_id,
      responsavel_nome: t.responsavel_nome || null,
      cliente_id: t.cliente_id,
      cliente_nome: t.cliente_nome,
      processo_id: t.processo_id,
      numero_cnj: t.numero_cnj || null,
      sigiloso: !!t.sigiloso,
      intimacao_id: t.intimacao_id || null,
    });
  }

  itens.sort((a, b) => a.inicio.localeCompare(b.inicio));
  return { periodo: { de, ate }, itens };
}

// ---------- Formatação iCal (.ics) e filtro de sigilo ----------
function aplicarSigilo(item, ocultarSigilo) {
  if (!ocultarSigilo || !item.sigiloso) {
    const prefixo = { audiencia: '[Audiência]', compromisso: '[Compromisso]', prazo_fatal: '[PRAZO FATAL]', prazo_interno: '[Prazo interno]', tarefa: '[Tarefa]' }[item.categoria] || '[Rito]';
    const desc = [
      item.cliente_nome ? `Cliente: ${item.cliente_nome}` : null,
      item.numero_cnj ? `Processo: ${item.numero_cnj}` : null,
      item.responsavel_nome ? `Responsável: ${item.responsavel_nome}` : null,
      item.local ? `Local/Link: ${item.local}` : null,
      'Controle oficial: painel interno do Rito.',
    ].filter(Boolean).join('\n');
    return {
      resumo: `${prefixo} ${item.titulo}`,
      descricao: desc,
      local: item.local || '',
    };
  }
  const rotuloSigilo = {
    audiencia: 'Audiência reservada (Rito)',
    compromisso: 'Compromisso reservado (Rito)',
    prazo_fatal: 'Prazo fatal reservado (Rito)',
    prazo_interno: 'Prazo interno reservado (Rito)',
    tarefa: 'Atividade reservada (Rito)',
  }[item.categoria] || 'Compromisso reservado (Rito)';
  return {
    resumo: rotuloSigilo,
    descricao: 'Detalhes protegidos por sigilo. Consulte o painel oficial do Rito.',
    local: '',
  };
}

const escIcs = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const fmtIcsUtc = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const fmtIcsData = (d) => String(d).replace(/-/g, '');

export function gerarIcsAgenda(conexao, itens) {
  const agora = fmtIcsUtc(new Date().toISOString());
  const fuso = conexao.fuso || 'America/Sao_Paulo';
  const eventos = itens.map((it) => {
    const seguro = aplicarSigilo(it, conexao.ocultar_sigilo !== false);
    const uid = `rito-${it.entidade_tipo}-${it.entidade_id}@rito.local`;
    const linhasEv = [
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${agora}`,
    ];
    if (it.dia_inteiro) {
      linhasEv.push(`DTSTART;VALUE=DATE:${fmtIcsData(it.data)}`);
    } else {
      const fim = new Date(new Date(it.inicio).getTime() + 60 * 60000).toISOString();
      linhasEv.push(`DTSTART:${fmtIcsUtc(it.inicio)}`);
      linhasEv.push(`DTEND:${fmtIcsUtc(fim)}`);
    }
    linhasEv.push(`SUMMARY:${escIcs(seguro.resumo)}`);
    linhasEv.push(`DESCRIPTION:${escIcs(seguro.descricao)}`);
    if (seguro.local) linhasEv.push(`LOCATION:${escIcs(seguro.local)}`);
    linhasEv.push('END:VEVENT');
    return linhasEv.join('\r\n');
  });

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Rito//Controladoria Juridica//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:Rito (${conexao.provedor === 'outlook' ? 'Outlook' : 'Google'})`,
    `X-WR-TIMEZONE:${fuso}`,
    ...eventos,
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

function hashEvento(item, seguro, fuso) {
  return crypto.createHash('sha256')
    .update(JSON.stringify({ r: seguro.resumo, d: seguro.descricao, l: seguro.local, i: item.inicio, dia: item.dia_inteiro, fuso }))
    .digest('hex')
    .slice(0, 24);
}

async function itensParaConexao(conexao, usuario) {
  const de = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  const ate = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
  const params = new URLSearchParams({ de, ate, responsavel_id: String(conexao.usuario_id) });
  const { itens } = await agendaUnificada(usuario, params);
  return itens.filter((it) => {
    if (it.categoria === 'audiencia' || it.categoria === 'compromisso') return conexao.incluir_audiencias !== false;
    if (it.categoria === 'prazo_fatal' || it.categoria === 'prazo_interno') return conexao.incluir_prazos !== false;
    if (it.categoria === 'tarefa') return !!conexao.incluir_tarefas;
    return true;
  });
}

// ---------- Sincronização OAuth (Google Calendar v3 / Microsoft Graph) ----------
export async function sincronizarConexao(u, conexaoId, { fetchImpl = fetch } = {}) {
  const c = await linha('SELECT * FROM agenda_conexoes WHERE id = $1 AND usuario_id = $2', [conexaoId, u.id]);
  if (!c) falha(404, 'Conexão de agenda não encontrada.');
  const itens = await itensParaConexao(c, u);
  const fuso = c.fuso || 'America/Sao_Paulo';

  if (c.modo_autenticacao === 'ical' || !c.token_cifrado) {
    // Atualiza mapa local de eventos para auditoria e contagem sem duplicidade
    for (const it of itens) {
      const seguro = aplicarSigilo(it, c.ocultar_sigilo !== false);
      const hash = hashEvento(it, seguro, fuso);
      await query(`
        INSERT INTO agenda_eventos_externos (conexao_id, entidade_tipo, entidade_id, uid_externo, hash_conteudo, sincronizado_em)
        VALUES ($1, $2, $3, $4, $5, now())
        ON CONFLICT (conexao_id, entidade_tipo, entidade_id)
        DO UPDATE SET hash_conteudo = EXCLUDED.hash_conteudo, sincronizado_em = now()`,
        [c.id, it.entidade_tipo, it.entidade_id, `rito-${it.entidade_tipo}-${it.entidade_id}@rito.local`, hash]);
    }
    await query('UPDATE agenda_conexoes SET ultima_sincronizacao = now(), ultimo_erro = NULL, atualizado_em = now() WHERE id = $1', [c.id]);
    return { modo: 'ical', sincronizados: itens.length, criados: 0, atualizados: 0, ignorados: 0 };
  }

  const token = decifrar(c.token_cifrado, CONTEXTO.agendaConexao(u.conta_id, c.provedor));
  if (!token) falha(409, 'Token OAuth expirado ou ilegível. Reconecte sua agenda.');

  let criados = 0, atualizados = 0, ignorados = 0;
  try {
    for (const it of itens) {
      const seguro = aplicarSigilo(it, c.ocultar_sigilo !== false);
      const hash = hashEvento(it, seguro, fuso);
      const existente = await linha(
        'SELECT uid_externo, hash_conteudo FROM agenda_eventos_externos WHERE conexao_id = $1 AND entidade_tipo = $2 AND entidade_id = $3',
        [c.id, it.entidade_tipo, it.entidade_id]
      );
      if (existente && existente.hash_conteudo === hash) {
        ignorados++;
        continue;
      }

      let uidExterno = existente?.uid_externo || `rito-${it.entidade_tipo}-${it.entidade_id}`;
      if (c.provedor === 'google') {
        const calId = encodeURIComponent(c.calendario_id || 'primary');
        const body = {
          summary: seguro.resumo,
          description: seguro.descricao,
          location: seguro.local || undefined,
          start: it.dia_inteiro ? { date: it.data } : { dateTime: it.inicio, timeZone: fuso },
          end: it.dia_inteiro ? { date: it.data } : { dateTime: new Date(new Date(it.inicio).getTime() + 60 * 60000).toISOString(), timeZone: fuso },
        };
        const url = existente
          ? `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(uidExterno)}`
          : `https://www.googleapis.com/calendar/v3/calendars/${calId}/events`;
        const resp = await fetchImpl(url, {
          method: existente ? 'PUT' : 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!resp.ok) throw new Error(`Google Calendar retornou HTTP ${resp.status}`);
        const json = await resp.json().catch(() => ({}));
        if (json.id) uidExterno = json.id;
      } else {
        const body = {
          subject: seguro.resumo,
          body: { contentType: 'Text', content: seguro.descricao },
          location: seguro.local ? { displayName: seguro.local } : undefined,
          isAllDay: !!it.dia_inteiro,
          start: { dateTime: it.dia_inteiro ? `${it.data}T00:00:00` : it.inicio.replace('Z', ''), timeZone: fuso },
          end: { dateTime: it.dia_inteiro ? `${it.data}T23:59:00` : new Date(new Date(it.inicio).getTime() + 60 * 60000).toISOString().replace('Z', ''), timeZone: fuso },
        };
        const url = existente
          ? `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(uidExterno)}`
          : 'https://graph.microsoft.com/v1.0/me/events';
        const resp = await fetchImpl(url, {
          method: existente ? 'PATCH' : 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!resp.ok) throw new Error(`Outlook Graph retornou HTTP ${resp.status}`);
        const json = await resp.json().catch(() => ({}));
        if (json.id) uidExterno = json.id;
      }

      if (existente) atualizados++; else criados++;
      await query(`
        INSERT INTO agenda_eventos_externos (conexao_id, entidade_tipo, entidade_id, uid_externo, hash_conteudo, sincronizado_em)
        VALUES ($1, $2, $3, $4, $5, now())
        ON CONFLICT (conexao_id, entidade_tipo, entidade_id)
        DO UPDATE SET uid_externo = EXCLUDED.uid_externo, hash_conteudo = EXCLUDED.hash_conteudo, sincronizado_em = now()`,
        [c.id, it.entidade_tipo, it.entidade_id, uidExterno, hash]);
    }
    await query('UPDATE agenda_conexoes SET ultima_sincronizacao = now(), ultimo_erro = NULL, atualizado_em = now() WHERE id = $1', [c.id]);
    return { modo: 'oauth', sincronizados: criados + atualizados, criados, atualizados, ignorados };
  } catch (err) {
    await query('UPDATE agenda_conexoes SET ultimo_erro = $2, atualizado_em = now() WHERE id = $1', [c.id, err.message]).catch(() => {});
    falha(502, `Falha ao sincronizar com ${c.provedor}: ${err.message}`);
  }
}

// ---------- Rota pública de feed iCal (.ics) ----------
export async function rotaAgendaPublica(req, res, caminho) {
  if (req.method !== 'GET') return false;
  const m = /^\/api\/agenda\/ical\/(\d+)\/([a-f0-9]{32,96})\.ics$/.exec(caminho);
  if (!m) return false;
  const contaId = Number(m[1]);
  const token = m[2];
  const contaAtiva = (await banco().query('SELECT id FROM contas WHERE id = $1 AND ativo', [contaId])).rows[0];
  if (!contaAtiva) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Calendário não encontrado.');
    return true;
  }
  const ics = await comConta(contaId, async () => {
    const c = await linha(
      'SELECT c.*, u.papel, u.ativo AS usuario_ativo FROM agenda_conexoes c JOIN usuarios u ON u.id = c.usuario_id WHERE c.ical_token = $1 AND c.ativo = true',
      [token]
    );
    if (!c || !c.usuario_ativo) return null;
    const fakeUser = { id: c.usuario_id, conta_id: c.conta_id, papel: c.papel };
    const itens = await itensParaConexao(c, fakeUser);
    return gerarIcsAgenda(c, itens);
  });
  if (!ics) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Calendário não encontrado.');
    return true;
  }
  res.writeHead(200, {
    'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': 'inline; filename="rito-agenda.ics"',
    'Cache-Control': 'no-store',
  });
  res.end(ics);
  return true;
}

const apresentarConexao = (c) => ({
  id: c.id,
  provedor: c.provedor,
  modo_autenticacao: c.modo_autenticacao,
  email_externo: c.email_externo,
  calendario_id: c.calendario_id,
  fuso: c.fuso,
  ocultar_sigilo: c.ocultar_sigilo,
  incluir_prazos: c.incluir_prazos,
  incluir_audiencias: c.incluir_audiencias,
  incluir_tarefas: c.incluir_tarefas,
  ical_url: `/api/agenda/ical/${c.conta_id}/${c.ical_token}.ics`,
  tem_oauth: !!c.token_cifrado,
  ultima_sincronizacao: c.ultima_sincronizacao,
  ultimo_erro: c.ultimo_erro,
  ativo: c.ativo,
});

export async function rotasAgendaSync(req, caminho, corpo, u, params) {
  const m = req.method;
  if (caminho === '/api/agenda/unificada' && m === 'GET') {
    return [200, await agendaUnificada(u, params)];
  }

  if (caminho === '/api/agenda/conexoes' && m === 'GET') {
    const lista = await linhas('SELECT * FROM agenda_conexoes WHERE usuario_id = $1 ORDER BY id DESC', [u.id]);
    const oauthDisponivel = {
      google: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      outlook: !!(process.env.OUTLOOK_CLIENT_ID && process.env.OUTLOOK_CLIENT_SECRET),
    };
    return [200, { conexoes: lista.map(apresentarConexao), oauth_disponivel: oauthDisponivel }];
  }

  if (caminho === '/api/agenda/conexoes' && m === 'POST') {
    const provedor = opcao(corpo?.provedor, PROVEDORES, { campo: 'provedor', obrigatorio: true });
    const modo = opcao(corpo?.modo_autenticacao, MODOS, { campo: 'modo', padrao: 'ical' });
    const fuso = texto(corpo?.fuso, { campo: 'fuso', max: 60 }) || 'America/Sao_Paulo';
    if (!FUSOS_VALIDOS.has(fuso)) falha(400, 'Fuso horário não suportado.');
    const email = texto(corpo?.email_externo, { campo: 'e-mail', max: 200 });
    const calId = texto(corpo?.calendario_id, { campo: 'calendário', max: 120 }) || 'primary';
    const ocultarSigilo = booleano(corpo?.ocultar_sigilo, true);
    const incluirPrazos = booleano(corpo?.incluir_prazos, true);
    const incluirAudiencias = booleano(corpo?.incluir_audiencias, true);
    const incluirTarefas = booleano(corpo?.incluir_tarefas, false);
    const tokenBruto = texto(corpo?.access_token, { campo: 'token', max: 4000 });
    const tokenCifrado = tokenBruto ? cifrar(tokenBruto, CONTEXTO.agendaConexao(u.conta_id, provedor)) : null;
    const icalToken = crypto.randomBytes(24).toString('hex');

    const criada = await linha(`
      INSERT INTO agenda_conexoes
        (usuario_id, provedor, modo_autenticacao, email_externo, calendario_id, fuso, ocultar_sigilo, incluir_prazos, incluir_audiencias, incluir_tarefas, token_cifrado, ical_token)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *`,
      [u.id, provedor, tokenCifrado ? 'oauth' : modo, email, calId, fuso, ocultarSigilo, incluirPrazos, incluirAudiencias, incluirTarefas, tokenCifrado, icalToken]);

    await registrarAuditoria({ usuario: u, acao: 'agenda.conectar', entidade: 'agenda_conexao', entidadeId: criada.id, depois: { provedor, ocultar_sigilo: ocultarSigilo }, req });
    return [201, { conexao: apresentarConexao(criada) }];
  }

  let r = /^\/api\/agenda\/conexoes\/(\d+)$/.exec(caminho);
  if (r) {
    const id = Number(r[1]);
    if (m === 'PATCH') {
      const atual = await linha('SELECT * FROM agenda_conexoes WHERE id = $1 AND usuario_id = $2', [id, u.id]);
      if (!atual) falha(404, 'Conexão não encontrada.');
      const fuso = corpo?.fuso ? texto(corpo.fuso, { campo: 'fuso', max: 60 }) : atual.fuso;
      if (!FUSOS_VALIDOS.has(fuso)) falha(400, 'Fuso horário não suportado.');
      const atualizada = await linha(`
        UPDATE agenda_conexoes SET
          fuso = $2,
          ocultar_sigilo = $3,
          incluir_prazos = $4,
          incluir_audiencias = $5,
          incluir_tarefas = $6,
          ativo = $7,
          atualizado_em = now()
        WHERE id = $1 RETURNING *`, [
        id,
        fuso,
        corpo?.ocultar_sigilo !== undefined ? booleano(corpo.ocultar_sigilo) : atual.ocultar_sigilo,
        corpo?.incluir_prazos !== undefined ? booleano(corpo.incluir_prazos) : atual.incluir_prazos,
        corpo?.incluir_audiencias !== undefined ? booleano(corpo.incluir_audiencias) : atual.incluir_audiencias,
        corpo?.incluir_tarefas !== undefined ? booleano(corpo.incluir_tarefas) : atual.incluir_tarefas,
        corpo?.ativo !== undefined ? booleano(corpo.ativo) : atual.ativo,
      ]);
      return [200, { conexao: apresentarConexao(atualizada) }];
    }
    if (m === 'DELETE') {
      const apagada = await linha('DELETE FROM agenda_conexoes WHERE id = $1 AND usuario_id = $2 RETURNING id, provedor', [id, u.id]);
      if (!apagada) falha(404, 'Conexão não encontrada.');
      await registrarAuditoria({ usuario: u, acao: 'agenda.desconectar', entidade: 'agenda_conexao', entidadeId: id, antes: apagada, req });
      return [200, { ok: true }];
    }
  }

  r = /^\/api\/agenda\/conexoes\/(\d+)\/sincronizar$/.exec(caminho);
  if (r && m === 'POST') {
    const resSync = await sincronizarConexao(u, Number(r[1]));
    return [200, resSync];
  }

  return null;
}
