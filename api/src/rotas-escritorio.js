// Rotas do dia a dia do escritório: clientes, prazos, tarefas, leads e documentos pendentes.
// Toda rota roda dentro da conta do escritório (RLS). Prazos são conteúdo jurídico: a secretaria não mexe neles.
import { linha, linhas, query, transacao, comConta, banco } from './db.js';
import { falha, texto, inteiro, opcao, data, booleano } from './http.js';
import { ehJuridico, ehAdvogado, exigirJuridico, exigirAdvogado, exigirMembro, excedeu, ipDe } from './auth.js';
import { calcularVencimento, motivoNaoUtil, somarDias, hoje } from './datas.js';
import { calcularPrazoCompleto } from './calculadora-prazos.js';
import { lerAjustes } from './ajustes.js';
import { registrarAuditoria } from './auditoria.js';
import { equipeDoPedido } from './rotas-equipes.js';
import { exigirFaturar } from './rotas-cobranca.js';

const ETAPAS_PRAZO = ['cadastrado', 'distribuido', 'em_elaboracao', 'aguardando_revisao', 'aprovado', 'protocolado', 'cumprido'];

async function validarTransicaoEtapa(z, novaEtapa, u, { excecao = false, justificativa = null } = {}) {
  if (novaEtapa === z.etapa) return { excecaoUsada: false };
  const aj = await lerAjustes();
  if (aj.modo_operacao === 'individual') return { excecaoUsada: false, modo: 'individual' };

  const regras = aj.regras_etapas || {};
  const idxAtual = ETAPAS_PRAZO.indexOf(z.etapa || 'cadastrado');
  const idxNova = ETAPAS_PRAZO.indexOf(novaEtapa);
  const violaSalto = regras.bloquear_saltos !== false && idxAtual >= 0 && idxNova >= 0 && Math.abs(idxNova - idxAtual) > 1;
  const violaConf = regras.exigir_conferencia_para_aprovar !== false && ['aprovado', 'protocolado', 'cumprido'].includes(novaEtapa) && !z.conferido_em;

  if (!violaSalto && !violaConf) return { excecaoUsada: false, modo: 'escritorio' };

  const motivos = [];
  if (violaSalto) motivos.push(`salto de etapa (${z.etapa || 'cadastrado'} -> ${novaEtapa})`);
  if (violaConf) motivos.push('prazo ainda sem dupla conferência validada');

  if (!excecao) {
    falha(409, `Transição bloqueada pelas regras do escritório (${motivos.join('; ')}). Avance etapa por etapa ou use uma exceção autorizada com justificativa.`);
  }
  if (regras.permitir_excecao_autorizada === false) {
    falha(403, 'Exceções às regras de transição estão desativadas nas configurações do escritório.');
  }
  if (!ehAdvogado(u) && !(u.cargo?.permissoes?.especiais || []).includes('alterar_data_fatal')) {
    falha(403, 'Apenas advogados ou usuários autorizados podem aplicar exceção de etapa.');
  }
  const just = texto(justificativa, { campo: 'justificativa da exceção', max: 500, obrigatorio: true });
  if (just.length < 5) falha(400, 'Informe uma justificativa clara (mínimo 5 caracteres) para a exceção.');
  return { excecaoUsada: true, justificativa: just, motivos, modo: 'escritorio' };
}

// ---------- CPF / CNPJ ----------
function cpfValido(c) {
  if (!/^\d{11}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
function cnpjValido(c) {
  if (!/^[A-Z0-9]{12}\d{2}$/.test(c) || /^([A-Z0-9])\1+$/.test(c)) return false;
  const dv = (n) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = pesos.reduce((a, p, i) => a + p * (c.charCodeAt(i) - 48), 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}
function documento(v, tipo) {
  if (v === undefined || v === null || v === '') return null;
  const d = tipo === 'PJ' ? String(v).toUpperCase().replace(/[^A-Z0-9]/g, '') : String(v).replace(/\D/g, '');
  if (tipo === 'PJ' ? !cnpjValido(d) : !cpfValido(d)) falha(400, tipo === 'PJ' ? 'CNPJ inválido.' : 'CPF inválido.');
  return d;
}
const escLike = (s) => s.replace(/[%_\\]/g, '\\$&');

// ---------- leitura de corpo de cada entidade ----------
async function corpoCliente(c, u, parcial = false) {
  const tipo = opcao(c.tipo_pessoa, ['PF', 'PJ'], { campo: 'tipo de pessoa', padrao: parcial ? undefined : 'PF' });
  const out = {};
  if (!parcial || c.nome !== undefined) out.nome = texto(c.nome, { campo: 'o nome', max: 200, obrigatorio: true });
  if (tipo !== undefined && tipo !== null) out.tipo_pessoa = tipo;
  if (c.cpf_cnpj !== undefined) out.cpf_cnpj = documento(c.cpf_cnpj, tipo || c.tipo_atual || 'PF');
  for (const [k, max] of [['telefone', 30], ['email', 200], ['endereco', 400], ['observacoes', 5000]]) {
    if (c[k] !== undefined) out[k] = texto(c[k], { campo: k, max });
  }
  if (c.responsavel_id !== undefined) out.responsavel_id = await exigirMembro(inteiro(c.responsavel_id, { campo: 'responsável' }), u.conta_id);
  if (c.ativo !== undefined) out.ativo = booleano(c.ativo, true);
  if (c.whatsapp_autorizado !== undefined) {
    // LGPD: marque só depois de o cliente aceitar receber mensagens pelo WhatsApp
    out.whatsapp_autorizado = booleano(c.whatsapp_autorizado, false);
    out.whatsapp_autorizado_em = out.whatsapp_autorizado ? new Date().toISOString() : null;
  }
  return out;
}

function montarUpdate(tabela, id, campos, extra = '') {
  const chaves = Object.keys(campos);
  if (!chaves.length && !extra) falha(400, 'Nada para alterar.');
  const sets = chaves.map((k, i) => `${k} = $${i + 2}`);
  if (extra) sets.push(extra);
  return [`UPDATE ${tabela} SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, [id, ...chaves.map((k) => campos[k])]];
}

const conflitoCpf = (e) => {
  if (e.code === '23505' && String(e.constraint || e.message).includes('cpf_cnpj')) falha(409, 'Já existe um cliente com este CPF/CNPJ.');
  throw e;
};

export async function rotasEscritorio(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  // ======================= CLIENTES =======================
  if (caminho === '/api/clientes' && m === 'GET') {
    const busca = texto(params.get('busca'), { campo: 'busca', max: 100 });
    const situacao = opcao(params.get('situacao'), ['ativos', 'inativos', 'todos'], { campo: 'situação' });
    const filtroSituacao = situacao ?? (booleano(params.get('inativos'), false) ? 'todos' : 'ativos');
    const vals = [];
    let where =
      filtroSituacao === 'inativos' ? 'NOT ativo'
      : filtroSituacao === 'todos' ? 'TRUE'
      : 'ativo';
    if (busca) {
      const dig = busca.replace(/\D/g, '');
      const doc = busca.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const iBusca = vals.push(`%${escLike(busca)}%`);
      const conds = [`nome ILIKE $${iBusca}`, `email ILIKE $${iBusca}`];
      // só procura no documento se o termo tem algum algarismo: "ana" não deve trazer empresa cujo CNPJ contém "ANA"
      if (doc.length >= 3 && dig.length) {
        const iDoc = vals.push(`%${doc}%`);
        conds.push(`cpf_cnpj LIKE $${iDoc}`);
      }
      if (dig.length >= 3) {
        const iDig = vals.push(`%${dig}%`);
        conds.push(`regexp_replace(coalesce(telefone, ''), '\\D', '', 'g') LIKE $${iDig}`);
      }
      where += ` AND (${conds.join(' OR ')})`;
    }
    const limite = inteiro(params.get('limite'), { campo: 'limite', max: 500 }) || 100;
    // números de cada cliente para a lista (processos/prazos só p/ jurídico; valores só p/ quem fatura)
    const jur = ehJuridico(u);
    const fin = await exigirFaturar(u).then(() => true, () => false);
    const hojeSql = hoje();
    // a data de hoje só entra na consulta de quem é do jurídico (prazos atrasados): sem ela, parâmetro sobrando quebra
    const iHoje = jur ? vals.push(hojeSql) : 0;
    const lista = await linhas(`SELECT c.id, c.nome, c.tipo_pessoa, c.cpf_cnpj, c.telefone, c.email, c.responsavel_id, c.ativo, c.criado_em,
        r.nome AS responsavel_nome
        ${jur ? `,
        (SELECT count(*) FROM processo_clientes pc JOIN processos p ON p.id = pc.processo_id
          WHERE pc.cliente_id = c.id AND p.arquivado_em IS NULL)::int AS processos_ativos,
        (SELECT count(*) FROM prazos z WHERE z.situacao = 'aberto' AND (z.cliente_id = c.id
          OR z.processo_id IN (SELECT pc.processo_id FROM processo_clientes pc WHERE pc.cliente_id = c.id)))::int AS prazos_abertos,
        (SELECT count(*) FROM prazos z WHERE z.situacao = 'aberto' AND z.vencimento < $${iHoje}::date AND (z.cliente_id = c.id
          OR z.processo_id IN (SELECT pc.processo_id FROM processo_clientes pc WHERE pc.cliente_id = c.id)))::int AS prazos_atrasados` : ''}
        ${fin ? `,
        (SELECT COALESCE(sum(GREATEST(0, h.valor_total_centavos - COALESCE((SELECT sum(pg.valor_centavos) FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id), 0))), 0)
          FROM honorarios h WHERE h.cliente_id = c.id AND h.situacao = 'aberto')::bigint AS a_receber_centavos` : ''}
      FROM clientes c LEFT JOIN usuarios r ON r.id = c.responsavel_id
      WHERE ${where.replace(/\b(ativo|nome|email|cpf_cnpj|telefone)\b/g, 'c.$1')} ORDER BY lower(c.nome) LIMIT ${limite}`, vals);
    for (const c of lista) if (c.a_receber_centavos != null) c.a_receber_centavos = Number(c.a_receber_centavos);
    return [200, { clientes: lista }];
  }
  if (caminho === '/api/clientes' && m === 'POST') {
    const c = await corpoCliente(corpo, u);
    const chaves = Object.keys(c);
    try {
      const novo = await linha(`INSERT INTO clientes (${chaves.join(', ')}) VALUES (${chaves.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, chaves.map((k) => c[k]));
      return [201, { cliente: novo }];
    } catch (e) { return conflitoCpf(e); }
  }
  if ((r = caminho.match(/^\/api\/clientes\/(\d+)$/))) {
    const id = Number(r[1]);
    const atual = await linha('SELECT * FROM clientes WHERE id = $1', [id]);
    if (!atual) falha(404, 'Cliente não encontrado.');
    if (m === 'GET') {
      const processos = await linhas(`SELECT p.id, p.numero_cnj, p.tribunal, pc.polo, p.arquivado_em IS NOT NULL AS arquivado
        FROM processo_clientes pc JOIN processos p ON p.id = pc.processo_id WHERE pc.cliente_id = $1 ORDER BY p.criado_em DESC`, [id]);
      const documentos = await linhas(`SELECT id, descricao, ate, situacao, pedido_em FROM documentos_pendentes
        WHERE cliente_id = $1 ORDER BY situacao = 'pendente' DESC, pedido_em DESC LIMIT 50`, [id]);
      const tarefas = await linhas(`SELECT id, titulo, vencimento, situacao FROM tarefas WHERE cliente_id = $1 AND situacao = 'aberta' ORDER BY vencimento NULLS LAST`, [id]);
      return [200, { cliente: atual, processos, documentos_pendentes: documentos, tarefas }];
    }
    if (m === 'PATCH') {
      const c = await corpoCliente({ ...corpo, tipo_atual: corpo.tipo_pessoa || atual.tipo_pessoa }, u, true);
      // Telefone trocado por quem não é advogado (secretaria, estagiário) derruba a autorização do WhatsApp: sem isso,
      // pôr o próprio número num cliente autorizado fazia a IA mandar o andamento dos processos para quem trocou.
      // O advogado responde pela troca e mantém (ou ajusta) a autorização.
      const digitos = (t) => String(t || '').replace(/\D/g, '');
      if (c.telefone !== undefined && digitos(c.telefone) !== digitos(atual.telefone) && atual.whatsapp_autorizado && !ehAdvogado(u)) {
        c.whatsapp_autorizado = false;
        c.whatsapp_autorizado_em = null;
      }
      try {
        const [sql, vals] = montarUpdate('clientes', id, c, 'atualizado_em = now()');
        return [200, { cliente: await linha(sql, vals) }];
      } catch (e) { return conflitoCpf(e); }
    }
  }

  // ======================= PRAZOS =======================
  if (caminho === '/api/prazos/calcular' && m === 'POST') {
    const inicio = data(corpo.inicio, { campo: 'início', obrigatorio: true });
    const dias = inteiro(corpo.dias, { campo: 'dias', max: 3650, obrigatorio: true });
    const uteis = booleano(corpo.dias_uteis, true);
    const tribunal = texto(corpo.tribunal, { campo: 'tribunal', max: 12 })?.toLowerCase() || null;
    const comarca = texto(corpo.comarca, { campo: 'comarca', max: 120 }) || null;
    const processoId = inteiro(corpo.processo_id, { campo: 'processo' });
    const res = await calcularPrazoCompleto({ inicio, dias, diasUteis: uteis, tribunal, comarca, processoId });
    return [200, res];
  }

  if (caminho === '/api/prazos/auditoria-retroativa' && m === 'GET') {
    exigirJuridico(u);
    const abertos = await linhas(
      `SELECT z.id, z.processo_id, z.descricao, z.inicio, z.dias, z.dias_uteis, z.vencimento, z.comarca,
              z.regra_versao, z.auditoria_retroativa_status, p.numero_cnj, p.tribunal
       FROM prazos z LEFT JOIN processos p ON p.id = z.processo_id
       WHERE z.situacao = 'aberto' AND z.inicio IS NOT NULL AND z.dias IS NOT NULL
       ORDER BY z.vencimento LIMIT 500`,
    );
    const divergencias = [];
    for (const z of abertos) {
      const inicioIso = String(z.inicio).slice(0, 10);
      const vencAtual = String(z.vencimento).slice(0, 10);
      const calc = await calcularPrazoCompleto({
        inicio: inicioIso,
        dias: Number(z.dias),
        diasUteis: z.dias_uteis !== false,
        tribunal: z.tribunal || null,
        comarca: z.comarca || null,
        processoId: z.processo_id || null,
      });
      if (calc.vencimento !== vencAtual) {
        const maisProxima = vencAtual <= calc.vencimento ? vencAtual : calc.vencimento;
        divergencias.push({
          prazo_id: z.id,
          processo_id: z.processo_id,
          numero_cnj: z.numero_cnj,
          descricao: z.descricao,
          tribunal: calc.tribunal,
          comarca: calc.comarca,
          inicio: inicioIso,
          dias: z.dias,
          dias_uteis: z.dias_uteis !== false,
          vencimento_atual: vencAtual,
          vencimento_calculado: calc.vencimento,
          data_mais_proxima: maisProxima,
          alerta_preventivo: `Divergência detectada sem alteração automática: mantenha controle preventivo pela data mais próxima (${maisProxima.split('-').reverse().join('/')}) até validação jurídica.`,
          auditoria_retroativa_status: z.auditoria_retroativa_status || 'pendente',
          regra_versao: calc.regra_versao,
          calendario_origem: calc.calendario_origem,
          memoria_calculo: calc.memoria_calculo,
        });
      }
    }
    return [200, { total_analisados: abertos.length, total_divergencias: divergencias.length, divergencias }];
  }

  if ((r = caminho.match(/^\/api\/prazos\/(\d+)\/validar-auditoria-retroativa$/)) && m === 'POST') {
    exigirAdvogado(u);
    const id = Number(r[1]);
    const z = await linha('SELECT * FROM prazos WHERE id = $1', [id]);
    if (!z) falha(404, 'Prazo não encontrado.');
    const acaoAud = opcao(corpo.acao, ['aplicar_calculado', 'manter_atual'], { campo: 'ação', obrigatorio: true });
    const motivo = texto(corpo.motivo, { campo: 'motivo', max: 500 });
    if (acaoAud === 'manter_atual' && (!motivo || motivo.length < 5)) {
      falha(400, 'Informe justificativa (mínimo 5 caracteres) para manter a data fatal atual.');
    }
    const inicioIso = z.inicio ? String(z.inicio).slice(0, 10) : null;
    if (!inicioIso || !z.dias) falha(400, 'Prazo não possui início e quantidade de dias para auditoria.');
    const calc = await calcularPrazoCompleto({
      inicio: inicioIso,
      dias: Number(z.dias),
      diasUteis: z.dias_uteis !== false,
      comarca: z.comarca || null,
      processoId: z.processo_id || null,
    });
    const prazo = await transacao(async () => {
      if (acaoAud === 'aplicar_calculado') {
        await query(
          `INSERT INTO prazos_historico (prazo_id, vencimento_antes, vencimento_depois, motivo, usuario_id, parametros_antes, parametros_depois)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            id,
            z.vencimento,
            calc.vencimento,
            `Auditoria retroativa validada: ${motivo || 'aplicado cálculo oficial do motor unificado'}`,
            u.id,
            z.parametros_calculo ? JSON.stringify(z.parametros_calculo) : null,
            JSON.stringify(calc.parametros_calculo),
          ],
        );
        return linha(
          `UPDATE prazos SET vencimento = $2, regra_versao = $3, calendario_origem = $4::jsonb, memoria_calculo = $5::jsonb,
            parametros_calculo = $6::jsonb, conferido_por = $7, conferido_em = now(),
            auditoria_retroativa_status = 'ajustado', auditoria_retroativa_vencimento = $2, auditoria_retroativa_em = now(), auditoria_retroativa_por = $7,
            versao = versao + 1
           WHERE id = $1 RETURNING *`,
          [id, calc.vencimento, calc.regra_versao, JSON.stringify(calc.calendario_origem), JSON.stringify(calc.memoria_calculo), JSON.stringify(calc.parametros_calculo), u.id],
        );
      }
      return linha(
        `UPDATE prazos SET auditoria_retroativa_status = 'confirmado', auditoria_retroativa_vencimento = $2,
          auditoria_retroativa_em = now(), auditoria_retroativa_por = $3, versao = versao + 1
         WHERE id = $1 RETURNING *`,
        [id, calc.vencimento, u.id],
      );
    });
    await registrarAuditoria({ usuario: u, acao: `prazo.auditoria_retroativa.${acaoAud}`, entidade: 'prazo', entidadeId: id, motivo: motivo || 'Validação retroativa' });
    return [200, { prazo }];
  }

  if (caminho === '/api/prazos' && m === 'GET') {
    exigirJuridico(u);
    const situacao = opcao(params.get('situacao'), ['aberto', 'cumprido', 'perdido', 'dispensado', 'cancelado', 'todos'], { campo: 'situação', padrao: 'aberto' });
    const vals = [];
    const f = [];
    if (situacao !== 'todos') { vals.push(situacao); f.push(`z.situacao = $${vals.length}`); }
    const conf = params.get('conferencia');
    if (conf === 'pendente') f.push('z.conferido_em IS NULL');
    else if (conf === 'conferido') f.push('z.conferido_em IS NOT NULL');
    const proc = inteiro(params.get('processo'), { campo: 'processo' });
    if (proc) { vals.push(proc); f.push(`z.processo_id = $${vals.length}`); }
    const equipe = equipeDoPedido(req); // equipe escolhida no painel (X-Rito-Equipe)
    if (equipe) { vals.push(equipe); f.push(`EXISTS (SELECT 1 FROM processos pe WHERE pe.id = z.processo_id AND pe.setor_id = $${vals.length})`); }
    const cli = inteiro(params.get('cliente'), { campo: 'cliente' });
    if (cli) {
      vals.push(cli);
      f.push(`(z.cliente_id = $${vals.length} OR EXISTS (SELECT 1 FROM processo_clientes pc WHERE pc.processo_id = z.processo_id AND pc.cliente_id = $${vals.length}))`);
    }
    if (params.get('responsavel') === 'eu') { vals.push(u.id); f.push(`z.responsavel_id = $${vals.length}`); }
    const ate = data(params.get('ate'), { campo: 'até' });
    if (ate) { vals.push(ate); f.push(`z.vencimento <= $${vals.length}`); }
    // o corte (LIMIT) vem depois de priorizar: abertos, e entre eles os da última semana em diante. Antes, ordenado só
    // por vencimento, 500 prazos antigos enchiam a lista e os desta semana sumiam do painel sem aviso.
    vals.push(hoje(new Date(), (await lerAjustes()).fuso));
    const iHoje = vals.length;
    return [200, { prazos: await linhas(`SELECT z.id, z.conta_id, z.processo_id, z.cliente_id, z.movimentacao_id, z.intimacao_id,
        z.descricao, z.inicio, z.dias, z.dias_uteis, z.vencimento, z.prazo_interno, z.prioridade, z.observacoes, z.alertas_dias,
        z.etapa, z.situacao, z.responsavel_id, z.conferido_por, z.conferido_em, z.protocolo_numero, z.protocolado_em,
        z.protocolado_por, z.comprovante_nome, z.comprovante_mime, z.comprovante_bytes IS NOT NULL AS tem_comprovante,
        z.tipo_baixa, z.motivo_baixa, z.cumprido_em, z.cumprido_por, z.criado_por, z.criado_em,
        z.comarca, z.regra_versao, z.calendario_origem, z.memoria_calculo, z.parametros_calculo, z.versao,
        z.auditoria_retroativa_status, z.auditoria_retroativa_vencimento,
        p.numero_cnj, p.tribunal AS processo_tribunal, c.nome AS cliente_nome, r.nome AS responsavel_nome, cf.nome AS conferido_por_nome,
        i.tipo_documento AS intimacao_tipo_documento, i.tipo_comunicacao AS intimacao_tipo_comunicacao,
        i.sigla_tribunal AS intimacao_tribunal, i.data_publicacao AS intimacao_data_publicacao
      FROM prazos z LEFT JOIN processos p ON p.id = z.processo_id LEFT JOIN clientes c ON c.id = z.cliente_id
      LEFT JOIN usuarios r ON r.id = z.responsavel_id LEFT JOIN usuarios cf ON cf.id = z.conferido_por
      LEFT JOIN intimacoes i ON i.id = z.intimacao_id
      ${f.length ? `WHERE ${f.join(' AND ')}` : ''}
      ORDER BY z.situacao = 'aberto' DESC, z.vencimento >= $${iHoje}::date - 7 DESC, z.vencimento LIMIT 500`, vals) }];
  }

  if (caminho === '/api/prazos' && m === 'POST') {
    exigirAdvogado(u);
    const descricao = texto(corpo.descricao, { campo: 'a descrição', max: 300, obrigatorio: true });
    const processoId = inteiro(corpo.processo_id, { campo: 'processo' });
    const clienteId = inteiro(corpo.cliente_id, { campo: 'cliente' });
    if (processoId && !(await linha('SELECT 1 FROM processos WHERE id = $1', [processoId]))) falha(400, 'Processo não encontrado.');
    if (clienteId && !(await linha('SELECT 1 FROM clientes WHERE id = $1', [clienteId]))) falha(400, 'Cliente não encontrado.');
    let vencimento = data(corpo.vencimento, { campo: 'vencimento' });
    const inicio = data(corpo.inicio, { campo: 'início' });
    const dias = inteiro(corpo.dias, { campo: 'dias', max: 3650 });
    const uteis = booleano(corpo.dias_uteis, true);
    const comarca = texto(corpo.comarca, { campo: 'comarca', max: 120 }) || null;
    const tribunal = texto(corpo.tribunal, { campo: 'tribunal', max: 12 })?.toLowerCase() || null;
    let calc = null;
    if (inicio && dias) {
      calc = await calcularPrazoCompleto({ inicio, dias, diasUteis: uteis, tribunal, comarca, processoId });
      if (!vencimento) vencimento = calc.vencimento;
    } else if (!vencimento) {
      falha(400, 'Informe o vencimento, ou o início e a quantidade de dias.');
    }
    const prazoInterno = data(corpo.prazo_interno, { campo: 'prazo interno' });
    const prioridade = opcao(corpo.prioridade, ['normal', 'alta', 'urgente'], { campo: 'prioridade', padrao: 'normal' });
    const observacoes = texto(corpo.observacoes, { campo: 'observações', max: 2000 });
    const alertas = Array.isArray(corpo.alertas_dias)
      ? [...new Set(corpo.alertas_dias.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 90))]
      : [3, 1, 0];
    const ajModo = await lerAjustes();
    const responsavel = ajModo.modo_operacao === 'individual'
      ? u.id
      : await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }) ?? u.id, u.conta_id);
    const etapaPadrao = ajModo.modo_operacao === 'individual' ? 'em_elaboracao' : (responsavel ? 'distribuido' : 'cadastrado');
    const etapa = opcao(corpo.etapa, ETAPAS_PRAZO, { campo: 'etapa', padrao: etapaPadrao });
    const prazo = await linha(
      `INSERT INTO prazos (processo_id, cliente_id, descricao, inicio, dias, dias_uteis, vencimento, prazo_interno, prioridade, observacoes, alertas_dias, etapa, responsavel_id, criado_por, comarca, regra_versao, calendario_origem, memoria_calculo, parametros_calculo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb, $18::jsonb, $19::jsonb) RETURNING *`,
      [
        processoId, clienteId, descricao, inicio, dias, uteis, vencimento, prazoInterno, prioridade, observacoes, alertas, etapa, responsavel, u.id,
        comarca, calc?.regra_versao || 'CPC-2015-v1',
        calc?.calendario_origem ? JSON.stringify(calc.calendario_origem) : null,
        calc?.memoria_calculo ? JSON.stringify(calc.memoria_calculo) : null,
        calc?.parametros_calculo ? JSON.stringify(calc.parametros_calculo) : null,
      ],
    );
    return [201, { prazo }];
  }

  if ((r = caminho.match(/^\/api\/prazos\/(\d+)$/)) && m === 'PATCH') {
    exigirJuridico(u);
    const id = Number(r[1]);
    const z = await linha('SELECT * FROM prazos WHERE id = $1', [id]);
    if (!z) falha(404, 'Prazo não encontrado.');
    if (corpo.versao !== undefined && Number(corpo.versao) !== Number(z.versao || 1)) {
      falha(409, 'Este prazo foi alterado por outro usuário. Recarregue antes de salvar.');
    }
    const up = {};
    if (corpo.descricao !== undefined) up.descricao = texto(corpo.descricao, { campo: 'descrição', max: 300, obrigatorio: true });
    if (corpo.prazo_interno !== undefined) up.prazo_interno = data(corpo.prazo_interno, { campo: 'prazo interno' });
    if (corpo.prioridade !== undefined) up.prioridade = opcao(corpo.prioridade, ['normal', 'alta', 'urgente'], { campo: 'prioridade' });
    if (corpo.observacoes !== undefined) up.observacoes = texto(corpo.observacoes, { campo: 'observações', max: 2000 });
    if (corpo.alertas_dias !== undefined && Array.isArray(corpo.alertas_dias)) {
      up.alertas_dias = [...new Set(corpo.alertas_dias.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 90))];
    }
    if (corpo.responsavel_id !== undefined) up.responsavel_id = await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }), u.conta_id);
    let excecaoEtapa = null;
    if (corpo.etapa !== undefined) {
      up.etapa = opcao(corpo.etapa, ETAPAS_PRAZO, { campo: 'etapa' });
      const resVal = await validarTransicaoEtapa(z, up.etapa, u, { excecao: booleano(corpo.excecao, false), justificativa: corpo.justificativa });
      if (resVal.excecaoUsada) excecaoEtapa = resVal;
    }

    let alterouParametros = false;
    const novoInicio = corpo.inicio !== undefined ? data(corpo.inicio, { campo: 'início', obrigatorio: true }) : (z.inicio ? String(z.inicio).slice(0, 10) : null);
    const novosDias = corpo.dias !== undefined ? inteiro(corpo.dias, { campo: 'dias', max: 3650, obrigatorio: true }) : z.dias;
    const novoUteis = corpo.dias_uteis !== undefined ? booleano(corpo.dias_uteis, true) : z.dias_uteis;
    const novaComarca = corpo.comarca !== undefined ? (texto(corpo.comarca, { campo: 'comarca', max: 120 }) || null) : z.comarca;
    const novoProcId = corpo.processo_id !== undefined ? inteiro(corpo.processo_id, { campo: 'processo' }) : z.processo_id;
    if (
      (corpo.inicio !== undefined && novoInicio !== (z.inicio ? String(z.inicio).slice(0, 10) : null)) ||
      (corpo.dias !== undefined && novosDias !== z.dias) ||
      (corpo.dias_uteis !== undefined && novoUteis !== z.dias_uteis) ||
      (corpo.comarca !== undefined && novaComarca !== z.comarca) ||
      (corpo.processo_id !== undefined && novoProcId !== z.processo_id)
    ) {
      alterouParametros = true;
      up.inicio = novoInicio;
      up.dias = novosDias;
      up.dias_uteis = novoUteis;
      up.comarca = novaComarca;
      up.processo_id = novoProcId;
      if (novoInicio && novosDias) {
        const calc = await calcularPrazoCompleto({ inicio: novoInicio, dias: novosDias, diasUteis: novoUteis, comarca: novaComarca, processoId: novoProcId });
        up.regra_versao = calc.regra_versao;
        up.calendario_origem = JSON.stringify(calc.calendario_origem);
        up.memoria_calculo = JSON.stringify(calc.memoria_calculo);
        up.parametros_calculo = JSON.stringify(calc.parametros_calculo);
        if (corpo.vencimento === undefined && booleano(corpo.recalcular, true)) {
          up.vencimento = calc.vencimento;
        }
      }
    }

    let mudouFatal = false;
    if (corpo.vencimento !== undefined) {
      exigirAdvogado(u);
      const novoVenc = data(corpo.vencimento, { campo: 'data fatal', obrigatorio: true });
      if (novoVenc !== String(z.vencimento).slice(0, 10)) {
        if (u.cargo && !u.cargo.permissoes?.especiais?.includes('alterar_data_fatal')) {
          falha(403, 'Seu cargo não permite alterar a data fatal de um prazo.');
        }
        up.vencimento = novoVenc;
        mudouFatal = true;
      }
    } else if (up.vencimento && up.vencimento !== String(z.vencimento).slice(0, 10)) {
      mudouFatal = true;
    }

    if (mudouFatal || alterouParametros) {
      up.conferido_por = null;
      up.conferido_em = null;
    }
    const k = Object.keys(up);
    if (!k.length) falha(400, 'Nada para atualizar.');
    const motivo = texto(corpo.motivo, { campo: 'motivo', max: 500 }) || 'Alteração cadastral';
    const prazo = await transacao(async () => {
      if (mudouFatal || alterouParametros) {
        await query(
          `INSERT INTO prazos_historico (prazo_id, vencimento_antes, vencimento_depois, motivo, usuario_id, parametros_antes, parametros_depois)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            id,
            z.vencimento,
            up.vencimento || z.vencimento,
            motivo,
            u.id,
            z.parametros_calculo ? JSON.stringify(z.parametros_calculo) : null,
            up.parametros_calculo || null,
          ],
        );
        if (z.conferido_em) {
          await query(
            `INSERT INTO prazos_conferencias (prazo_id, usuario_id, acao, antes, depois, motivo)
             VALUES ($1, $2, 'invalidacao_parametros', $3, $4, $5)`,
            [
              id,
              u.id,
              JSON.stringify({ vencimento: z.vencimento, inicio: z.inicio, dias: z.dias, dias_uteis: z.dias_uteis, comarca: z.comarca }),
              JSON.stringify({ vencimento: up.vencimento || z.vencimento, inicio: novoInicio, dias: novosDias, dias_uteis: novoUteis, comarca: novaComarca }),
              `Conferência invalidada por alteração de parâmetros: ${motivo}`,
            ],
          );
        }
      }
      if (excecaoEtapa) {
        await query(`INSERT INTO prazos_conferencias (prazo_id, usuario_id, acao, antes, depois, motivo) VALUES ($1, $2, 'alterado', $3, $4, $5)`,
          [id, u.id, JSON.stringify({ etapa: z.etapa }), JSON.stringify({ etapa: up.etapa }), `Exceção autorizada: ${excecaoEtapa.justificativa}`]);
      }
      const sets = k.map((c, i) => `${c} = $${i + 2}${['calendario_origem', 'memoria_calculo', 'parametros_calculo'].includes(c) ? '::jsonb' : ''}`);
      sets.push('versao = versao + 1');
      return linha(`UPDATE prazos SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, [id, ...k.map((c) => up[c])]);
    });
    if (excecaoEtapa) {
      await registrarAuditoria({ contaId: u.conta_id, usuarioId: u.id, acao: 'prazo.etapa.excecao', entidade: 'prazo', entidadeId: id, detalhes: { de: z.etapa, para: up.etapa, justificativa: excecaoEtapa.justificativa, motivos: excecaoEtapa.motivos } });
    }
    return [200, { prazo }];
  }

  if ((r = caminho.match(/^\/api\/prazos\/(\d+)\/(cumprir|perdido|reabrir|adiar|historico|conferir|conferencias|etapa|protocolar|comprovante|dispensar)$/))) {
    if (['historico', 'conferencias', 'comprovante', 'etapa', 'conferir', 'protocolar'].includes(r[2])) exigirJuridico(u);
    else exigirAdvogado(u);
    const id = Number(r[1]);
    const acao = r[2];
    const z = await linha('SELECT * FROM prazos WHERE id = $1', [id]);
    if (!z) falha(404, 'Prazo não encontrado.');
    if (acao === 'historico' && m === 'GET') {
      return [200, { historico: await linhas(`SELECT h.vencimento_antes, h.vencimento_depois, h.motivo, h.em, us.nome AS usuario
        FROM prazos_historico h LEFT JOIN usuarios us ON us.id = h.usuario_id WHERE h.prazo_id = $1 ORDER BY h.em`, [id]) }];
    }
    if (acao === 'conferencias' && m === 'GET') {
      return [200, { conferencias: await linhas(`SELECT c.id, c.acao, c.antes, c.depois, c.motivo, c.criado_em, us.nome AS usuario
        FROM prazos_conferencias c LEFT JOIN usuarios us ON us.id = c.usuario_id WHERE c.prazo_id = $1 ORDER BY c.criado_em DESC`, [id]) }];
    }
    if (acao === 'comprovante' && m === 'GET') {
      if (!z.comprovante_bytes) falha(404, 'Este prazo não possui comprovante anexado.');
      const bytes = Buffer.isBuffer(z.comprovante_bytes) ? z.comprovante_bytes : Buffer.from(z.comprovante_bytes);
      return [200, { __binario: bytes, contentType: z.comprovante_mime || 'application/pdf', filename: z.comprovante_nome || `comprovante-prazo-${id}.pdf`, inline: false }];
    }
    if (m !== 'POST') return null;
    if (acao === 'cumprir') {
      await query(`UPDATE prazos SET situacao = 'cumprido', etapa = 'cumprido', tipo_baixa = COALESCE(tipo_baixa, 'protocolo'), cumprido_em = now(), cumprido_por = $2 WHERE id = $1`, [id, u.id]);
      return [200, { id, situacao: 'cumprido', etapa: 'cumprido', saiu_do_radar: true }];
    }
    if (acao === 'perdido') {
      await query(`UPDATE prazos SET situacao = 'perdido' WHERE id = $1`, [id]);
      return [200, { id, situacao: 'perdido', saiu_do_radar: true }];
    }
    if (acao === 'reabrir') {
      return [200, { prazo: await linha(`UPDATE prazos SET situacao = 'aberto', etapa = CASE WHEN etapa = 'cumprido' THEN 'aprovado' ELSE etapa END, cumprido_em = NULL, cumprido_por = NULL, tipo_baixa = NULL, motivo_baixa = NULL WHERE id = $1 RETURNING *`, [id]) }];
    }
    if (acao === 'etapa') {
      const etapa = opcao(corpo.etapa, ETAPAS_PRAZO, { campo: 'etapa', obrigatorio: true });
      if (etapa === 'cumprido') exigirAdvogado(u);
      const resVal = await validarTransicaoEtapa(z, etapa, u, { excecao: booleano(corpo.excecao, false), justificativa: corpo.justificativa });
      const prazo = await transacao(async () => {
        if (resVal.excecaoUsada) {
          await query(`INSERT INTO prazos_conferencias (prazo_id, usuario_id, acao, antes, depois, motivo) VALUES ($1, $2, 'alterado', $3, $4, $5)`,
            [id, u.id, JSON.stringify({ etapa: z.etapa }), JSON.stringify({ etapa }), `Exceção autorizada: ${resVal.justificativa}`]);
        }
        return linha(
          `UPDATE prazos SET etapa = $2,
            situacao = CASE WHEN $2 = 'cumprido' THEN 'cumprido' ELSE situacao END,
            cumprido_em = CASE WHEN $2 = 'cumprido' THEN COALESCE(cumprido_em, now()) ELSE cumprido_em END,
            cumprido_por = CASE WHEN $2 = 'cumprido' THEN COALESCE(cumprido_por, $3) ELSE cumprido_por END
           WHERE id = $1 RETURNING *`,
          [id, etapa, u.id],
        );
      });
      if (resVal.excecaoUsada) {
        await registrarAuditoria({ contaId: u.conta_id, usuarioId: u.id, acao: 'prazo.etapa.excecao', entidade: 'prazo', entidadeId: id, detalhes: { de: z.etapa, para: etapa, justificativa: resVal.justificativa, motivos: resVal.motivos } });
      }
      return [200, { prazo, excecao_aplicada: resVal.excecaoUsada }];
    }
    if (acao === 'conferir') {
      const acaoConf = opcao(corpo.acao, ['conferido', 'rejeitado'], { campo: 'ação', padrao: 'conferido' });
      const motivo = texto(corpo.motivo, { campo: 'motivo', max: 500 });
      if (acaoConf === 'rejeitado' && !motivo) falha(400, 'Informe o motivo da rejeição para correção.');
      const ajConf = await lerAjustes();
      if (
        acaoConf === 'conferido' &&
        ajConf.modo_operacao === 'escritorio' &&
        ajConf.regras_etapas?.dupla_conferencia_obrigatoria !== false &&
        z.criado_por === u.id
      ) {
        falha(403, 'No modo Escritórios com dupla conferência ativa, outro usuário deve validar o prazo criado por você.');
      }
      const rotuloPadrao = ajConf.modo_operacao === 'individual' ? 'Conferência própria (Modo Individual)' : 'Dupla conferência';
      const snapshot = { inicio: z.inicio, dias: z.dias, dias_uteis: z.dias_uteis, vencimento: z.vencimento, comarca: z.comarca, regra_versao: z.regra_versao };
      const prazo = await transacao(async () => {
        await query(`INSERT INTO prazos_conferencias (prazo_id, usuario_id, acao, antes, depois, motivo) VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, u.id, acaoConf, JSON.stringify(snapshot), JSON.stringify(snapshot), motivo || rotuloPadrao]);
        if (acaoConf === 'conferido') {
          return linha(`UPDATE prazos SET conferido_por = $2, conferido_em = now(), versao = versao + 1 WHERE id = $1 RETURNING *`, [id, u.id]);
        }
        return linha(`UPDATE prazos SET conferido_por = NULL, conferido_em = NULL, versao = versao + 1 WHERE id = $1 RETURNING *`, [id]);
      });
      return [200, { prazo, acao: acaoConf }];
    }
    if (acao === 'protocolar') {
      const protocoloNumero = texto(corpo.protocolo_numero, { campo: 'número do protocolo', max: 120 });
      const concluir = booleano(corpo.concluir, false);
      if (concluir) exigirAdvogado(u);
      let bytes = null;
      let nome = null;
      let mime = null;
      if (corpo.comprovante_base64) {
        const b64 = String(corpo.comprovante_base64).replace(/^data:[^;]+;base64,/, '');
        bytes = Buffer.from(b64, 'base64');
        if (!bytes.length || bytes.length > 5 * 1024 * 1024) falha(400, 'Comprovante deve ter entre 1 byte e 5 MB.');
        nome = texto(corpo.comprovante_nome, { campo: 'nome do arquivo', max: 180 }) || `comprovante-${id}.pdf`;
        mime = texto(corpo.comprovante_mime, { campo: 'tipo do arquivo', max: 80 }) || 'application/pdf';
      }
      if (!protocoloNumero && !bytes) falha(400, 'Informe o número do protocolo ou anexe o comprovante.');
      const prazo = await linha(
        `UPDATE prazos SET protocolo_numero = COALESCE($2, protocolo_numero),
          comprovante_nome = COALESCE($3, comprovante_nome),
          comprovante_mime = COALESCE($4, comprovante_mime),
          comprovante_bytes = COALESCE($5, comprovante_bytes),
          protocolado_em = now(), protocolado_por = $6,
          etapa = CASE WHEN $7 THEN 'cumprido' ELSE 'protocolado' END,
          situacao = CASE WHEN $7 THEN 'cumprido' ELSE situacao END,
          tipo_baixa = CASE WHEN $7 THEN 'protocolo' ELSE tipo_baixa END,
          cumprido_em = CASE WHEN $7 THEN now() ELSE cumprido_em END,
          cumprido_por = CASE WHEN $7 THEN $6 ELSE cumprido_por END
         WHERE id = $1 RETURNING id, conta_id, processo_id, cliente_id, intimacao_id, descricao, vencimento, etapa, situacao, protocolo_numero, protocolado_em, comprovante_nome`,
        [id, protocoloNumero, nome, mime, bytes, u.id, concluir],
      );
      return [200, { prazo, saiu_do_radar: concluir }];
    }
    if (acao === 'dispensar') {
      const tipoBaixa = opcao(corpo.tipo_baixa, ['dispensa', 'cancelado', 'perda_objeto', 'outro'], { campo: 'tipo de baixa', padrao: 'dispensa' });
      const motivo = texto(corpo.motivo, { campo: 'justificativa', max: 500, obrigatorio: true });
      const novaSituacao = tipoBaixa === 'cancelado' ? 'cancelado' : 'dispensado';
      const prazo = await linha(
        `UPDATE prazos SET situacao = $2, tipo_baixa = $3, motivo_baixa = $4, cumprido_em = now(), cumprido_por = $5 WHERE id = $1 RETURNING *`,
        [id, novaSituacao, tipoBaixa, motivo, u.id],
      );
      return [200, { prazo, saiu_do_radar: true }];
    }
    if (acao === 'adiar') {
      const novo = data(corpo.vencimento, { campo: 'o novo vencimento', obrigatorio: true });
      const motivo = texto(corpo.motivo, { campo: 'o motivo', max: 500, obrigatorio: true });
      if (novo === z.vencimento) falha(400, 'O novo vencimento é igual ao atual.');
      const prazo = await transacao(async () => {
        await query(`INSERT INTO prazos_historico (prazo_id, vencimento_antes, vencimento_depois, motivo, usuario_id) VALUES ($1, $2, $3, $4, $5)`,
          [id, z.vencimento, novo, motivo, u.id]);
        if (z.conferido_em) {
          await query(`INSERT INTO prazos_conferencias (prazo_id, usuario_id, acao, antes, depois, motivo) VALUES ($1, $2, 'alterado', $3, $4, $5)`,
            [id, u.id, JSON.stringify({ vencimento: z.vencimento }), JSON.stringify({ vencimento: novo }), motivo]);
        }
        return linha('UPDATE prazos SET vencimento = $2, conferido_por = NULL, conferido_em = NULL WHERE id = $1 RETURNING *', [id, novo]);
      });
      return [200, { prazo }];
    }
  }

  // ======================= TAREFAS =======================
  if (caminho === '/api/tarefas' && m === 'GET') {
    const situacao = opcao(params.get('situacao'), ['aberta', 'concluida', 'cancelada', 'todas'], { campo: 'situação', padrao: 'aberta' });
    const vals = [];
    const f = [];
    if (situacao !== 'todas') { vals.push(situacao); f.push(`t.situacao = $${vals.length}`); }
    if (params.get('responsavel') === 'eu' || !ehJuridico(u)) { vals.push(u.id); f.push(`(t.responsavel_id = $${vals.length} OR t.responsavel_id IS NULL)`); }
    return [200, { tarefas: await linhas(`SELECT t.*, r.nome AS responsavel_nome, c.nome AS cliente_nome, p.numero_cnj,
        i.tipo_documento AS intimacao_tipo_documento, i.tipo_comunicacao AS intimacao_tipo_comunicacao,
        i.sigla_tribunal AS intimacao_tribunal, i.data_publicacao AS intimacao_data_publicacao
      FROM tarefas t LEFT JOIN usuarios r ON r.id = t.responsavel_id LEFT JOIN clientes c ON c.id = t.cliente_id
      LEFT JOIN processos p ON p.id = t.processo_id LEFT JOIN intimacoes i ON i.id = t.intimacao_id
      ${f.length ? `WHERE ${f.join(' AND ')}` : ''}
      ORDER BY t.vencimento NULLS LAST, t.criado_em LIMIT 500`, vals) }];
  }
  async function corpoTarefa(c, parcial) {
    const out = {};
    if (!parcial || c.titulo !== undefined) out.titulo = texto(c.titulo, { campo: 'o título', max: 200, obrigatorio: true });
    if (c.descricao !== undefined) out.descricao = texto(c.descricao, { campo: 'a descrição', max: 5000 });
    if (c.vencimento !== undefined) out.vencimento = data(c.vencimento, { campo: 'o vencimento' });
    if (c.prazo_interno !== undefined) out.prazo_interno = data(c.prazo_interno, { campo: 'o prazo interno' });
    if (c.prioridade !== undefined) out.prioridade = opcao(c.prioridade, ['normal', 'alta', 'urgente'], { campo: 'prioridade' });
    if (c.observacoes !== undefined) out.observacoes = texto(c.observacoes, { campo: 'as observações', max: 2000 });
    if (c.alertas_dias !== undefined && Array.isArray(c.alertas_dias)) {
      out.alertas_dias = [...new Set(c.alertas_dias.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 90))];
    }
    if (c.responsavel_id !== undefined) out.responsavel_id = await exigirMembro(inteiro(c.responsavel_id, { campo: 'responsável' }), u.conta_id);
    if (c.cliente_id !== undefined) {
      out.cliente_id = inteiro(c.cliente_id, { campo: 'cliente' });
      if (out.cliente_id && !(await linha('SELECT 1 FROM clientes WHERE id = $1', [out.cliente_id]))) falha(400, 'Cliente não encontrado.');
    }
    if (c.processo_id !== undefined) {
      out.processo_id = inteiro(c.processo_id, { campo: 'processo' });
      if (out.processo_id && !(await linha('SELECT 1 FROM processos WHERE id = $1', [out.processo_id]))) falha(400, 'Processo não encontrado.');
    }
    if (c.intimacao_id !== undefined) {
      out.intimacao_id = inteiro(c.intimacao_id, { campo: 'intimação' });
      if (out.intimacao_id && !(await linha('SELECT 1 FROM intimacoes WHERE id = $1', [out.intimacao_id]))) falha(400, 'Intimação não encontrada.');
    }
    return out;
  }
  if (caminho === '/api/tarefas' && m === 'POST') {
    const t = await corpoTarefa(corpo, false);
    if (t.responsavel_id === undefined) t.responsavel_id = u.id;
    t.criado_por = u.id;
    const k = Object.keys(t);
    return [201, { tarefa: await linha(`INSERT INTO tarefas (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, k.map((x) => t[x])) }];
  }
  if ((r = caminho.match(/^\/api\/tarefas\/(\d+)(?:\/(concluir|cancelar|reabrir))?$/))) {
    const id = Number(r[1]);
    const t = await linha('SELECT * FROM tarefas WHERE id = $1', [id]);
    if (!t) falha(404, 'Tarefa não encontrada.');
    if (!ehJuridico(u) && t.responsavel_id && t.responsavel_id !== u.id) falha(403, 'Esta tarefa é de outra pessoa da equipe.');
    if (!r[2] && m === 'PATCH') {
      const [sql, vals] = montarUpdate('tarefas', id, await corpoTarefa(corpo, true));
      return [200, { tarefa: await linha(sql, vals) }];
    }
    if (r[2] && m === 'POST') {
      const nova = { concluir: 'concluida', cancelar: 'cancelada', reabrir: 'aberta' }[r[2]];
      const tarefa = await linha(`UPDATE tarefas SET situacao = $2, concluida_em = CASE WHEN $2 = 'concluida' THEN now() END WHERE id = $1 RETURNING *`, [id, nova]);
      return [200, { tarefa, saiu_do_radar: nova !== 'aberta' }];
    }
  }

  // ======================= LEADS =======================
  if (caminho === '/api/leads' && m === 'GET') {
    const situacao = opcao(params.get('situacao'), ['novo', 'em_atendimento', 'virou_cliente', 'arquivado', 'abertos', 'todos'], { campo: 'situação', padrao: 'abertos' });
    const where = situacao === 'todos' ? 'TRUE' : situacao === 'abertos' ? `l.situacao IN ('novo', 'em_atendimento')` : 'l.situacao = $1';
    return [200, { leads: await linhas(`SELECT l.*, r.nome AS responsavel_nome FROM leads l LEFT JOIN usuarios r ON r.id = l.responsavel_id
      WHERE ${where} ORDER BY l.ultima_entrada_em DESC LIMIT 500`, where.includes('$1') ? [situacao] : []) }];
  }
  if (caminho === '/api/leads' && m === 'POST') {
    const l = {
      nome: texto(corpo.nome, { campo: 'o nome', max: 200 }),
      telefone: texto(corpo.telefone, { campo: 'o telefone', max: 30 }),
      email: texto(corpo.email, { campo: 'o e-mail', max: 200 }),
      mensagem: texto(corpo.mensagem, { campo: 'a mensagem', max: 5000 }),
      origem: opcao(corpo.origem, ['site', 'whatsapp', 'indicacao', 'outro'], { campo: 'origem', padrao: 'outro' }),
    };
    if (!l.nome && !l.telefone && !l.email) falha(400, 'Informe ao menos nome, telefone ou e-mail.');
    return [201, { lead: await linha(`INSERT INTO leads (nome, telefone, email, mensagem, origem) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [l.nome, l.telefone, l.email, l.mensagem, l.origem]) }];
  }
  if ((r = caminho.match(/^\/api\/leads\/(\d+)\/(assumir|arquivar|respondido|cliente)$/)) && m === 'POST') {
    const id = Number(r[1]);
    const l = await linha('SELECT * FROM leads WHERE id = $1', [id]);
    if (!l) falha(404, 'Lead não encontrado.');
    if (r[2] === 'assumir') {
      return [200, { lead: await linha(`UPDATE leads SET responsavel_id = $2, situacao = CASE WHEN situacao = 'novo' THEN 'em_atendimento' ELSE situacao END
        WHERE id = $1 RETURNING *`, [id, u.id]) }];
    }
    if (r[2] === 'arquivar') {
      await query(`UPDATE leads SET situacao = 'arquivado', funil = 'perdido' WHERE id = $1`, [id]);
      return [200, { id, saiu_do_radar: true }];
    }
    if (r[2] === 'respondido') {
      // a resposta foi dada fora do Rito (telefone, e-mail): registra para o lead sair do Radar
      return [200, { lead: await linha(`UPDATE leads SET ultima_resposta_em = now(), responsavel_id = COALESCE(responsavel_id, $2),
        situacao = CASE WHEN situacao = 'novo' THEN 'em_atendimento' ELSE situacao END WHERE id = $1 RETURNING *`, [id, u.id]), saiu_do_radar: true }];
    }
    if (r[2] === 'cliente') {
      if (l.cliente_id) falha(409, 'Este lead já virou cliente.', { cliente_id: l.cliente_id });
      const resultado = await transacao(async () => {
        const c = await linha(`INSERT INTO clientes (nome, telefone, email, observacoes, responsavel_id) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [texto(corpo.nome, { campo: 'o nome', max: 200 }) || l.nome || 'Cliente sem nome', l.telefone, l.email,
            l.mensagem ? `Primeiro contato (${l.origem}): ${l.mensagem}`.slice(0, 5000) : null, l.responsavel_id || u.id]);
        await query(`UPDATE leads SET situacao = 'virou_cliente', funil = 'cliente', cliente_id = $2, ultima_resposta_em = COALESCE(ultima_resposta_em, now()) WHERE id = $1`, [id, c.id]);
        return c;
      });
      return [201, { cliente: resultado, saiu_do_radar: true }];
    }
  }

  // ======================= DOCUMENTOS PENDENTES =======================
  if (caminho === '/api/documentos-pendentes' && m === 'GET') {
    const situacao = opcao(params.get('situacao'), ['pendente', 'recebido', 'cancelado', 'todos'], { campo: 'situação', padrao: 'pendente' });
    const vals = [];
    const f = [];
    if (situacao !== 'todos') { vals.push(situacao); f.push(`d.situacao = $${vals.length}`); }
    const cli = inteiro(params.get('cliente'), { campo: 'cliente' });
    if (cli) { vals.push(cli); f.push(`d.cliente_id = $${vals.length}`); }
    return [200, { documentos: await linhas(`SELECT d.*, c.nome AS cliente_nome, p.numero_cnj FROM documentos_pendentes d
      JOIN clientes c ON c.id = d.cliente_id LEFT JOIN processos p ON p.id = d.processo_id
      ${f.length ? `WHERE ${f.join(' AND ')}` : ''} ORDER BY d.ate NULLS LAST, d.pedido_em LIMIT 500`, vals) }];
  }
  if (caminho === '/api/documentos-pendentes' && m === 'POST') {
    const clienteId = inteiro(corpo.cliente_id, { campo: 'o cliente', obrigatorio: true });
    if (!(await linha('SELECT 1 FROM clientes WHERE id = $1', [clienteId]))) falha(400, 'Cliente não encontrado.');
    const processoId = inteiro(corpo.processo_id, { campo: 'processo' });
    if (processoId && !(await linha('SELECT 1 FROM processos WHERE id = $1', [processoId]))) falha(400, 'Processo não encontrado.');
    const prazoId = inteiro(corpo.prazo_id, { campo: 'prazo' });
    if (prazoId && !(await linha('SELECT 1 FROM prazos WHERE id = $1', [prazoId]))) falha(400, 'Prazo não encontrado.');
    const descricoes = Array.isArray(corpo.descricoes) ? corpo.descricoes : [corpo.descricao];
    if (!descricoes.length || descricoes.length > 30) falha(400, 'Informe de 1 a 30 documentos.');
    const ate = data(corpo.ate, { campo: 'a data limite' });
    const criados = [];
    for (const d of descricoes) {
      criados.push(await linha(`INSERT INTO documentos_pendentes (cliente_id, processo_id, prazo_id, descricao, ate, criado_por)
        VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`, [clienteId, processoId, prazoId, texto(d, { campo: 'o documento', max: 200, obrigatorio: true }), ate, u.id]));
    }
    return [201, { documentos: criados }];
  }
  if ((r = caminho.match(/^\/api\/documentos-pendentes\/(\d+)\/(recebido|cancelar|cobrar|reabrir)$/)) && m === 'POST') {
    const id = Number(r[1]);
    const d = await linha(`SELECT d.*, c.nome AS cliente_nome FROM documentos_pendentes d JOIN clientes c ON c.id = d.cliente_id WHERE d.id = $1`, [id]);
    if (!d) falha(404, 'Documento não encontrado.');
    if (r[2] === 'recebido') {
      await query(`UPDATE documentos_pendentes SET situacao = 'recebido', recebido_em = now() WHERE id = $1`, [id]);
      return [200, { id, situacao: 'recebido', saiu_do_radar: true }];
    }
    if (r[2] === 'cancelar') {
      await query(`UPDATE documentos_pendentes SET situacao = 'cancelado' WHERE id = $1`, [id]);
      return [200, { id, situacao: 'cancelado', saiu_do_radar: true }];
    }
    if (r[2] === 'reabrir') {
      return [200, { documento: await linha(`UPDATE documentos_pendentes SET situacao = 'pendente', recebido_em = NULL WHERE id = $1 RETURNING *`, [id]) }];
    }
    if (r[2] === 'cobrar') {
      if (d.situacao !== 'pendente') falha(400, 'Só dá para cobrar documento pendente.');
      // todos os pendentes do mesmo cliente numa mensagem só
      const lista = await linhas(`SELECT descricao, ate FROM documentos_pendentes WHERE cliente_id = $1 AND situacao = 'pendente' ORDER BY ate NULLS LAST`, [d.cliente_id]);
      await query(`UPDATE documentos_pendentes SET cobrado_em = now(), vezes_cobrado = vezes_cobrado + 1 WHERE cliente_id = $1 AND situacao = 'pendente'`, [d.cliente_id]);
      const primeiro = String(d.cliente_nome).split(' ')[0];
      const itens = lista.map((x) => `• ${x.descricao}${x.ate ? ` (até ${x.ate.slice(8, 10)}/${x.ate.slice(5, 7)})` : ''}`).join('\n');
      // o envio pelo WhatsApp/e-mail fica com o módulo de conversas; aqui sai o texto pronto
      return [200, { mensagem_sugerida: `Olá, ${primeiro}! Para seguirmos com o seu atendimento, ainda precisamos de:\n${itens}\nPode nos enviar quando puder? Obrigado.`, cobrados: lista.length }];
    }
  }

  return null;
}

// ---------- formulário de contato da landing do escritório (sem login) ----------
// POST /api/publico/contato/:contaId  { nome, telefone, email, mensagem, consentimento: true, politica_versao?, site }
// ("site" é armadilha para robôs: fica vazio). Sem consentimento não grava; o aceite fica no lead com data e versão da política.
export async function rotaContatoPublico(req, caminho, corpo) {
  const r = caminho.match(/^\/api\/publico\/contato\/(\d+)$/);
  if (!r || req.method !== 'POST') return null;
  if (excedeu(`contato:${ipDe(req)}`, 5, 60)) falha(429, 'Muitas mensagens enviadas. Tente mais tarde.');
  const contaId = Number(r[1]);
  const conta = (await banco().query('SELECT id FROM contas WHERE id = $1 AND ativo', [contaId])).rows[0];
  if (!conta) falha(404, 'Escritório não encontrado.');
  if (corpo.site) return [200, { ok: true }]; // robô: finge que deu certo
  if (corpo.consentimento !== true) falha(400, 'Confirme o consentimento com a Política de Privacidade para enviar.');
  const politica = texto(corpo.politica_versao, { campo: 'a versão da política', max: 20 });
  const l = {
    nome: texto(corpo.nome, { campo: 'seu nome', max: 120, obrigatorio: true }),
    telefone: texto(corpo.telefone, { campo: 'o telefone', max: 30 }),
    email: texto(corpo.email, { campo: 'o e-mail', max: 200 }),
    mensagem: texto(corpo.mensagem, { campo: 'a mensagem', max: 2000, obrigatorio: true }),
  };
  if (!l.telefone && !l.email) falha(400, 'Informe um telefone ou e-mail para o escritório responder.');
  await comConta(contaId, () => query(`INSERT INTO leads (nome, telefone, email, mensagem, origem, consentiu_em, politica_versao)
    VALUES ($1, $2, $3, $4, 'site', now(), $5)`, [l.nome, l.telefone, l.email, l.mensagem, politica]));
  return [201, { ok: true, mensagem: 'Mensagem enviada. O escritório vai responder pelo contato informado.' }];
}

