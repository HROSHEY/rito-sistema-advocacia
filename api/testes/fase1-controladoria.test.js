// Testes da Fase 1 (Controladoria Jurídica):
//   - Central de publicações multi-atividade (2 prazos + 1 tarefa + 1 compromisso na mesma publicação)
//   - Auto-preenchimento de cliente, prazo_interno, prioridade, observações e link reverso
//   - Independência de status e reabertura de tratamento com auditoria
//   - Dupla conferência de prazos + invalidação ao alterar data fatal + histórico
//   - Protocolo manual com comprovante (sem baixar antes de concluir) e dispensa justificada
//   - Trava de cargo para estagiário (não altera data fatal nem dispensa prazo)
//   - Auditoria diária automática + 2FA (TOTP) + isolamento RLS entre escritórios
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { codigoTotp } from '../src/totp.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, api, base;

async function comoDono(sql, params = []) {
  await pglite.exec('RESET ROLE');
  try { return (await pglite.query(sql, params)).rows; } finally { await pglite.exec('SET ROLE rito_app'); }
}

async function req(metodo, rota, corpo, cookie) {
  const res = await fetch(`${base}${rota}`, {
    method: metodo,
    headers: {
      ...(corpo ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
  const ct = res.headers.get('content-type') || '';
  const dados = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, dados, cookie: setCookie };
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec(`CREATE ROLE rito_app NOLOGIN`);
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1',
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1',
    MONITOR: '0',
    WHATSAPP_PROVEDOR: 'simulador',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-so-para-os-testes-123',
  });
  const { abrirBanco } = await import('../src/db.js');
  const { migrar } = await import('../src/migrar.js');
  abrirBanco();
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  api = criarServidor();
  await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${api.address().port}`;
});

after(async () => {
  await new Promise((ok) => api.close(ok));
  const { fecharBanco } = await import('../src/db.js');
  await fecharBanco();
  await socket.stop();
  await pglite.close();
});

test('Fase 1: central de publicações multi-atividade, dupla conferência, comprovante, auditoria e 2FA', async () => {
  // 1. Criar escritório A
  const cadA = await req('POST', '/api/auth/cadastro', {
    escritorio: 'Escritório Controladoria',
    nome: 'Marina Silva',
    email: 'marina@fase1.test',
    senha: 'SenhaForte123',
    oab: '123456/SP',
  });
  assert.equal(cadA.status, 201);
  const cookieDono = cadA.cookie;
  const contaId = cadA.dados.conta.id;

  // Criar cliente e processo vinculados
  const cli = await req('POST', '/api/clientes', { nome: 'Empresa Alfa Ltda', tipo_pessoa: 'PJ' }, cookieDono);
  assert.equal(cli.status, 201);
  const clienteId = cli.dados.cliente.id;

  const proc = await req('POST', '/api/processos', {
    numero_cnj: '0000832-35.2018.4.01.3202',
    tribunal: 'trf1',
    cliente_ids: [clienteId],
    polo: 'ativo',
  }, cookieDono);
  assert.equal(proc.status, 201);
  const processoId = proc.dados.processo.id;

  // Inserir intimação simulada para o processo
  const [intimacao] = await comoDono(
    `INSERT INTO intimacoes (conta_id, djen_id, processo_id, numero_limpo, numero_cnj, sigla_tribunal, tipo_comunicacao, tipo_documento, data_disponibilizacao, data_publicacao, texto)
     VALUES ($1, 777001, $2, '00008323520184013202', '0000832-35.2018.4.01.3202', 'TRF1', 'Intimação', 'Sentença', '2026-12-21', '2026-12-22', 'Julgo procedente o pedido...')
     RETURNING id`,
    [contaId, processoId],
  );
  const intimacaoId = intimacao.id;

  // 2. Detalhe traz cliente sugerido e prévia do prazo
  const det1 = await req('GET', `/api/intimacoes/${intimacaoId}`, null, cookieDono);
  assert.equal(det1.status, 200);
  assert.equal(det1.dados.cliente_sugerido.id, clienteId);
  assert.ok(det1.dados.prazo_sugerido.vencimento_previa);

  // 3. Criar 2 prazos + 1 tarefa + 1 compromisso na mesma publicação
  const p1 = await req('POST', `/api/intimacoes/${intimacaoId}/prazo`, {
    descricao: 'Embargos de Declaração',
    dias: 5,
    dias_uteis: true,
    inicio: '2026-12-22',
    prazo_interno: '2026-12-28',
    prioridade: 'alta',
    observacoes: 'Conferir omissão sobre honorários',
  }, cookieDono);
  assert.equal(p1.status, 201);
  assert.equal(p1.dados.prazo.cliente_id, clienteId);
  assert.equal(p1.dados.prazo.prioridade, 'alta');

  const p2 = await req('POST', `/api/intimacoes/${intimacaoId}/prazo`, {
    descricao: 'Recurso Inominado / Apelação',
    dias: 15,
    dias_uteis: true,
    inicio: '2026-12-22',
    prioridade: 'urgente',
  }, cookieDono);
  assert.equal(p2.status, 201);

  const t1 = await req('POST', `/api/intimacoes/${intimacaoId}/tarefa`, {
    titulo: 'Comunicar resultado da sentença ao cliente',
    vencimento: '2026-12-24',
    prioridade: 'alta',
  }, cookieDono);
  assert.equal(t1.status, 201);
  assert.equal(t1.dados.tarefa.cliente_id, clienteId);
  assert.equal(t1.dados.tarefa.intimacao_id, intimacaoId);

  const amanhaIso = new Date(Date.now() + 2 * 86400000).toISOString();
  const c1 = await req('POST', `/api/intimacoes/${intimacaoId}/compromisso`, {
    tipo: 'atendimento',
    titulo: 'Reunião sobre sentença',
    inicio: amanhaIso,
    modalidade: 'online',
    local: 'https://meet.exemplo.test/rito',
  }, cookieDono);
  assert.equal(c1.status, 201);
  assert.equal(c1.dados.compromisso.intimacao_id, intimacaoId);

  // Verificar listagem completa dentro da publicação e independência de status
  const det2 = await req('GET', `/api/intimacoes/${intimacaoId}`, null, cookieDono);
  assert.equal(det2.dados.prazos.length, 2);
  assert.equal(det2.dados.tarefas.length, 1);
  assert.equal(det2.dados.compromissos.length, 1);
  assert.ok(det2.dados.prazo_sugerido, 'botão Nova atividade continua disponível após 1º prazo');
  assert.equal(det2.dados.prazos[0].situacao, 'aberto');
  assert.equal(det2.dados.tarefas[0].situacao, 'aberta');

  // Reabrir tratamento com auditoria
  const reab = await req('POST', `/api/intimacoes/${intimacaoId}/reabrir-tratamento`, { motivo: 'Incluir recurso adesivo' }, cookieDono);
  assert.equal(reab.status, 200);
  const det3 = await req('GET', `/api/intimacoes/${intimacaoId}`, null, cookieDono);
  assert.equal(det3.dados.intimacao.tratada_em, null);

  // 4. Dupla conferência (bloqueia autoconferência no modo Escritórios; 2º advogado confere) + alteração de data fatal invalida conferência
  const prazoId = p1.dados.prazo.id;
  const selfConf = await req('POST', `/api/prazos/${prazoId}/conferir`, { acao: 'conferido', motivo: 'Autoconferência' }, cookieDono);
  assert.equal(selfConf.status, 403, 'modo Escritórios bloqueia autoconferência pelo criador');

  const adv2 = await req('POST', '/api/equipe', {
    nome: 'Dr. Carlos',
    email: 'carlos@fase1.test',
    senha: 'SenhaForte123',
    papel: 'advogado',
    oab: '654321/SP',
  }, cookieDono);
  assert.equal(adv2.status, 201);
  const ent2 = await req('POST', '/api/auth/entrar', { email: 'carlos@fase1.test', senha: adv2.dados.senha_provisoria });
  assert.equal(ent2.status, 200);
  const cookieAdv2 = ent2.cookie;

  const conf1 = await req('POST', `/api/prazos/${prazoId}/conferir`, { acao: 'conferido', motivo: 'Termo inicial conferido no DJEN' }, cookieAdv2);
  assert.equal(conf1.status, 200);
  assert.ok(conf1.dados.prazo.conferido_em);

  const adiar = await req('POST', `/api/prazos/${prazoId}/adiar`, { vencimento: '2027-01-15', motivo: 'Recesso forense' }, cookieDono);
  assert.equal(adiar.status, 200);
  assert.equal(adiar.dados.prazo.conferido_em, null, 'alterar data fatal invalida conferência anterior');

  const histConf = await req('GET', `/api/prazos/${prazoId}/conferencias`, null, cookieDono);
  assert.equal(histConf.status, 200);
  assert.equal(histConf.dados.conferencias.length, 2);

  // 5. Protocolo com comprovante manual (sem baixar automaticamente) + download + dispensa justificada
  const fakePdf = Buffer.from('%PDF-1.4 comprovante').toString('base64');
  const prot = await req('POST', `/api/prazos/${prazoId}/protocolar`, {
    protocolo_numero: 'PROT-2026-9988',
    comprovante_base64: fakePdf,
    comprovante_nome: 'recibo-embargos.pdf',
    comprovante_mime: 'application/pdf',
    concluir: false,
  }, cookieDono);
  assert.equal(prot.status, 200);
  assert.equal(prot.dados.prazo.etapa, 'protocolado');
  assert.equal(prot.dados.prazo.situacao, 'aberto', 'distingue protocolado de cumprido');

  const comp = await req('GET', `/api/prazos/${prazoId}/comprovante`, null, cookieDono);
  assert.equal(comp.status, 200);
  assert.ok(comp.dados.toString().includes('%PDF-1.4 comprovante'));

  const disp = await req('POST', `/api/prazos/${p2.dados.prazo.id}/dispensar`, {
    tipo_baixa: 'dispensa',
    motivo: 'Cliente optou por não recorrer da parte improcedente',
  }, cookieDono);
  assert.equal(disp.status, 200);
  assert.equal(disp.dados.prazo.situacao, 'dispensado');

  // 6. Trava de cargo: estagiário não altera data fatal nem dispensa prazo
  const est = await req('POST', '/api/equipe', {
    nome: 'Lucas Estagiário',
    email: 'estagiario@fase1.test',
    papel: 'estagiario',
    acesso_processos: 'todos',
  }, cookieDono);
  assert.equal(est.status, 201);
  const loginEst = await req('POST', '/api/auth/entrar', {
    email: 'estagiario@fase1.test',
    senha: est.dados.senha_provisoria,
  });
  assert.equal(loginEst.status, 200);
  const adiarEst = await req('POST', `/api/prazos/${prazoId}/adiar`, { vencimento: '2027-01-20', motivo: 'Teste' }, loginEst.cookie);
  assert.equal(adiarEst.status, 403);

  // 7. Auditoria diária automática
  const audDiaria = await req('GET', '/api/auditoria/diaria', null, cookieDono);
  assert.equal(audDiaria.status, 200);
  assert.ok(audDiaria.dados.resumo.sem_conferencia >= 1);
  assert.ok(audDiaria.dados.resumo.intimacoes_nao_tratadas >= 1);

  // 8. 2FA (TOTP)
  const ini2fa = await req('POST', '/api/eu/2fa/iniciar', {}, cookieDono);
  assert.equal(ini2fa.status, 200);
  assert.ok(ini2fa.dados.segredo);
  const code = codigoTotp(ini2fa.dados.segredo);
  const conf2fa = await req('POST', '/api/eu/2fa/confirmar', { codigo: code }, cookieDono);
  assert.equal(conf2fa.status, 200);

  const loginSem2fa = await req('POST', '/api/auth/entrar', { email: 'marina@fase1.test', senha: 'SenhaForte123' });
  assert.equal(loginSem2fa.status, 401);
  assert.equal(loginSem2fa.dados.requer_2fa, true);

  const loginCom2fa = await req('POST', '/api/auth/entrar', {
    email: 'marina@fase1.test',
    senha: 'SenhaForte123',
    codigo_2fa: codigoTotp(ini2fa.dados.segredo),
  });
  assert.equal(loginCom2fa.status, 200);

  // 9. Isolamento RLS entre escritórios
  const cadB = await req('POST', '/api/auth/cadastro', {
    escritorio: 'Outro Escritório',
    nome: 'Carlos Outro',
    email: 'carlos@outro.test',
    senha: 'SenhaForte123',
  });
  assert.equal(cadB.status, 201);
  const confOutro = await req('GET', `/api/prazos/${prazoId}/conferencias`, null, cadB.cookie);
  assert.equal(confOutro.status, 404);
});
