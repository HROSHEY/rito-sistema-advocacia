// Testes da Fase 2 (Controladoria Jurídica — Operação de Equipe e Automação):
//   - Modo de operação (individual vs escritorio) e faixa de processos parados em /api/ajustes
//   - Carga da equipe, sugestão assistida e reatribuição em lote com auditoria
//   - Férias/ausências com substituto e transferência automática de pendências
//   - Modelos de tarefas por ato (workflows) com trava anti-duplicação (409)
//   - Ocorrências processuais com documento de suporte e recálculo de prazo
//   - Processos sem movimentação (30/60/90/180d) + tarefa de cobrança + isolamento RLS
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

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
  await new Promise((ok) => api?.close(ok));
  const { fecharBanco } = await import('../src/db.js');
  await fecharBanco();
  await socket?.stop();
  await pglite?.close();
});

test('Fase 2: carga, ausências, modelos com trava, ocorrências, processos parados e RLS', async () => {
  const cad1 = await req('POST', '/api/auth/cadastro', {
    escritorio: 'Controladoria Teste',
    nome: 'Marina Dona',
    email: 'marina2@teste.com',
    senha: 'SenhaForte123!',
  });
  assert.equal(cad1.status, 201);
  const c1 = cad1.cookie;

  const adv2 = await req('POST', '/api/equipe', {
    nome: 'Lucas Adv',
    email: 'lucas2@teste.com',
    senha: 'SenhaForte123!',
    papel: 'advogado',
  }, c1);
  assert.equal(adv2.status, 201);
  const lucasId = adv2.dados.usuario.id;

  // 1. Modo de operação e faixa de processos parados em /api/ajustes
  const aj1 = await req('PUT', '/api/ajustes', { modo_operacao: 'individual', dias_sem_movimentacao: 30 }, c1);
  assert.equal(aj1.status, 200);
  assert.equal(aj1.dados.modo_operacao, 'individual');
  assert.equal(aj1.dados.dias_sem_movimentacao, 30);
  const ajInv = await req('PUT', '/api/ajustes', { dias_sem_movimentacao: 45 }, c1);
  assert.equal(ajInv.status, 400);
  await req('PUT', '/api/ajustes', { modo_operacao: 'escritorio', dias_sem_movimentacao: 60 }, c1);

  // 2. Criar processo antigo (parado há 45 dias) + prazo aberto para Marina
  const proc = await req('POST', '/api/processos', { numero_cnj: '0000832-35.2018.4.01.3202', tribunal: 'trf1' }, c1);
  assert.equal(proc.status, 201);
  const procId = proc.dados.processo.id;

  await comoDono(`UPDATE processos SET criado_em = CURRENT_DATE - 45 WHERE id = $1`, [procId]);

  const parados60 = await req('GET', '/api/controladoria/processos-parados?dias=60', null, c1);
  assert.equal(parados60.status, 200);
  assert.equal(parados60.dados.processos.length, 0);

  const parados30 = await req('GET', '/api/controladoria/processos-parados?dias=30', null, c1);
  assert.equal(parados30.status, 200);
  assert.equal(parados30.dados.processos.length, 1);

  const cobrar = await req('POST', `/api/controladoria/processos-parados/${procId}/cobrar`, { observacoes: 'Cobrar juízo' }, c1);
  assert.equal(cobrar.status, 201);

  const prazo = await req('POST', '/api/prazos', {
    processo_id: procId,
    descricao: 'Contestação',
    inicio: '2026-12-20',
    dias: 15,
    dias_uteis: false,
    vencimento: '2027-01-04',
  }, c1);
  assert.equal(prazo.status, 201);
  const prazoId = prazo.dados.prazo.id;

  // 3. Carga da equipe e reatribuição em lote
  const carga = await req('GET', '/api/controladoria/carga', null, c1);
  assert.equal(carga.status, 200);
  assert.equal(carga.dados.membros.length, 2);
  assert.equal(carga.dados.sugerido_id, lucasId);

  const marinaId = cad1.dados.usuario.id;
  const lote = await req('POST', '/api/controladoria/reatribuir-lote', {
    de_usuario_id: marinaId,
    para_usuario_id: lucasId,
    motivo: 'Balanceamento de carga',
  }, c1);
  assert.equal(lote.status, 200);
  assert.ok(lote.dados.transferido.prazos.includes(prazoId));

  // 4. Férias / ausência com transferência automática de volta para Marina
  const hoje = new Date().toISOString().slice(0, 10);
  const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const aus = await req('POST', '/api/controladoria/ausencias', {
    usuario_id: lucasId,
    substituto_id: marinaId,
    tipo: 'ferias',
    inicio: hoje,
    fim: amanha,
    motivo: 'Férias programadas',
    transferir_pendentes: true,
  }, c1);
  assert.equal(aus.status, 201);
  assert.ok(aus.dados.transferido.prazos.includes(prazoId));

  const cargaPosAus = await req('GET', '/api/controladoria/carga', null, c1);
  const lucasCarga = cargaPosAus.dados.membros.find((m) => m.id === lucasId);
  assert.ok(lucasCarga.ausencia_ativa);
  assert.equal(cargaPosAus.dados.sugerido_id, marinaId);

  // 5. Modelos de tarefas por ato (workflows) + trava anti-duplicação
  const mods = await req('GET', '/api/controladoria/modelos-atos', null, c1);
  assert.equal(mods.status, 200);
  assert.ok(mods.dados.modelos.length >= 3);
  const modId = mods.dados.modelos[0].id;

  const apl1 = await req('POST', `/api/controladoria/modelos-atos/${modId}/aplicar`, {
    processo_id: procId,
    data_base: hoje,
  }, c1);
  assert.equal(apl1.status, 201);
  assert.ok(apl1.dados.tarefas.length >= 3);

  const apl2 = await req('POST', `/api/controladoria/modelos-atos/${modId}/aplicar`, {
    processo_id: procId,
    data_base: hoje,
  }, c1);
  assert.equal(apl2.status, 409);

  // 6. Ocorrência processual com documento + recálculo de prazo
  const oc = await req('POST', `/api/processos/${procId}/ocorrencias`, {
    prazo_id: prazoId,
    tipo: 'indisponibilidade_sistema',
    data_ocorrencia: '2026-12-22',
    novo_termo_inicial: '2026-12-23',
    motivo: 'Certidão de indisponibilidade PJe',
    documento_nome: 'certidao.pdf',
    documento_mime: 'application/pdf',
    documento_base64: Buffer.from('%PDF-1.4\n%certidao\n').toString('base64'),
  }, c1);
  assert.equal(oc.status, 201);
  assert.equal(oc.dados.aguardando_aprovacao, true);
  assert.equal(oc.dados.prazo_atualizado, null);

  const valOc = await req('POST', `/api/ocorrencias/${oc.dados.ocorrencia.id}/validar-recalculo`, { acao: 'aprovar' }, c1);
  assert.equal(valOc.status, 200);
  assert.ok(valOc.dados.prazo_atualizado);
  assert.equal(String(valOc.dados.prazo_atualizado.inicio).slice(0, 10), '2026-12-23');

  const doc = await req('GET', `/api/ocorrencias/${oc.dados.ocorrencia.id}/documento`, null, c1);
  assert.equal(doc.status, 200);
  assert.ok(Buffer.isBuffer(doc.dados));

  // 7. Isolamento RLS: segundo escritório não vê ausências, modelos nem ocorrências do primeiro
  const cad2 = await req('POST', '/api/auth/cadastro', {
    escritorio: 'Outro Escritorio',
    nome: 'Carlos Outro',
    email: 'carlos2@teste.com',
    senha: 'SenhaForte123!',
  });
  const c2 = cad2.cookie;
  const aus2 = await req('GET', '/api/controladoria/ausencias', null, c2);
  assert.equal(aus2.status, 200);
  assert.equal(aus2.dados.ausencias.length, 0);

  const oc2 = await req('GET', `/api/processos/${procId}/ocorrencias`, null, c2);
  assert.equal(oc2.status, 404);
});
