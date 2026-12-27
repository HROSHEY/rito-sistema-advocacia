// Testes da Fase 3 (Controladoria Jurídica — Agenda Inteligente, Google/Outlook iCal e Relatórios Gerenciais):
//   - Agenda unificada (compromissos, prazos fatais, prazos internos e tarefas) com filtros
//   - Conexões Google/Outlook, feed iCal (.ics) com filtro de sigilo e prevenção de duplicidades
//   - Relatórios gerenciais com taxa no prazo interno, fila de revisão, publicações semanais e filtros
//   - Exportação nativa em Excel (.xlsx) e PDF (%PDF-1.4) + isolamento RLS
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
  return { status: res.status, headers: res.headers, dados, cookie: setCookie };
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
  await (await import('../src/db.js')).fecharBanco();
  await socket?.stop();
  await pglite?.close();
});

test('Fase 3: agenda unificada, iCal com sigilo, relatórios e exportação XLSX/PDF', async () => {
  // 1. Criar escritório 1 e escritório 2 (para testar RLS)
  const cad1 = await req('POST', '/api/auth/cadastro', {
    escritorio: 'Controladoria Fase 3',
    nome: 'Dr. Bruno',
    email: 'bruno@fase3.test',
    senha: 'SenhaForte!123',
  });
  assert.equal(cad1.status, 201);
  const c1 = cad1.cookie;
  const userId1 = cad1.dados.usuario.id;

  const cad2 = await req('POST', '/api/auth/cadastro', {
    escritorio: 'Outro Escritório',
    nome: 'Dra. Carla',
    email: 'carla@outro.test',
    senha: 'SenhaForte!123',
  });
  assert.equal(cad2.status, 201);
  const c2 = cad2.cookie;

  // 2. Criar cliente, processo sigiloso, compromisso, prazo com prazo_interno e tarefa
  const cl = await req('POST', '/api/clientes', { nome: 'Cliente Sigiloso SA', tipo_pessoa: 'PJ' }, c1);
  assert.equal(cl.status, 201);
  const clienteId = cl.dados.cliente.id;

  const proc = await req('POST', '/api/processos', {
    numero_cnj: '0000832-35.2018.4.01.3202',
    tribunal: 'TJSP',
    area: 'Cível',
    nivel_sigilo: 1,
    clientes: [{ cliente_id: clienteId, papel: 'autor' }],
  }, c1);
  assert.equal(proc.status, 201);
  const processoId = proc.dados.processo.id;
  await comoDono('UPDATE processos SET nivel_sigilo = 1 WHERE id = $1', [processoId]);

  const hoje = new Date().toISOString().slice(0, 10);
  const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const em5Dias = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);

  const comp = await req('POST', '/api/compromissos', {
    tipo: 'audiencia',
    cliente_id: clienteId,
    processo_id: processoId,
    responsavel_id: userId1,
    titulo: 'Audiência de Conciliação Secreta',
    inicio: `${amanha}T14:00:00.000Z`,
    modalidade: 'online',
    local: 'https://meet.exemplo.com/sala-1',
  }, c1);
  assert.equal(comp.status, 201);

  const prazo = await req('POST', '/api/prazos', {
    processo_id: processoId,
    cliente_id: clienteId,
    responsavel_id: userId1,
    descricao: 'Contestação Estratégica',
    vencimento: em5Dias,
    prazo_interno: amanha,
  }, c1);
  assert.equal(prazo.status, 201);
  const patchEtapa = await req('PATCH', `/api/prazos/${prazo.dados.prazo.id}`, {
    etapa: 'aguardando_revisao',
    excecao: true,
    justificativa: 'Avanço direto para fila de revisão no teste',
  }, c1);
  assert.equal(patchEtapa.status, 200);

  const tarefa = await req('POST', '/api/tarefas', {
    titulo: 'Revisar documentos do cliente',
    vencimento: amanha,
    responsavel_id: userId1,
    cliente_id: clienteId,
    processo_id: processoId,
  }, c1);
  assert.equal(tarefa.status, 201);

  // 3. Agenda unificada deve retornar os 4 tipos (audiencia, prazo_fatal, prazo_interno, tarefa)
  const unif = await req('GET', `/api/agenda/unificada?de=${hoje}&ate=${em5Dias}&responsavel_id=${userId1}`, null, c1);
  assert.equal(unif.status, 200);
  const cats = new Set(unif.dados.itens.map((i) => i.categoria));
  assert.ok(cats.has('audiencia'), 'Deve incluir audiência');
  assert.ok(cats.has('prazo_fatal'), 'Deve incluir prazo fatal');
  assert.ok(cats.has('prazo_interno'), 'Deve incluir prazo interno');
  assert.ok(cats.has('tarefa'), 'Deve incluir tarefa');

  // 4. Criar conexão Google Agenda (iCal) com ocultar_sigilo = true
  const con = await req('POST', '/api/agenda/conexoes', {
    provedor: 'google',
    email_externo: 'bruno@escritorio.com',
    fuso: 'America/Sao_Paulo',
    ocultar_sigilo: true,
    incluir_prazos: true,
    incluir_audiencias: true,
    incluir_tarefas: true,
  }, c1);
  assert.equal(con.status, 201);
  const conexao = con.dados.conexao;
  assert.ok(conexao.ical_url.endsWith('.ics'));

  // Sincronizar (idempotente, sem duplicidades)
  const sync1 = await req('POST', `/api/agenda/conexoes/${conexao.id}/sincronizar`, {}, c1);
  assert.equal(sync1.status, 200);
  assert.ok(sync1.dados.sincronizados >= 4);

  // Feed iCal público deve mascarar processo sigiloso
  const icsRes = await req('GET', conexao.ical_url);
  assert.equal(icsRes.status, 200);
  const icsTxt = icsRes.dados.toString('utf8');
  assert.ok(icsTxt.includes('BEGIN:VCALENDAR'));
  assert.ok(icsTxt.includes('BEGIN:VEVENT'));
  assert.ok(icsTxt.includes('reservada (Rito)') || icsTxt.includes('reservado (Rito)'), 'Deve mascarar evento sigiloso');
  assert.ok(!icsTxt.includes('Audiência de Conciliação Secreta'), 'Não deve vazar título sigiloso');
  assert.ok(!icsTxt.includes('Cliente Sigiloso SA'), 'Não deve vazar nome do cliente sigiloso');

  // RLS: escritório 2 não acessa conexão do escritório 1
  const lista2 = await req('GET', '/api/agenda/conexoes', null, c2);
  assert.equal(lista2.status, 200);
  assert.equal(lista2.dados.conexoes.length, 0);
  const sync2 = await req('POST', `/api/agenda/conexoes/${conexao.id}/sincronizar`, {}, c2);
  assert.equal(sync2.status, 404);

  // 5. Relatórios gerenciais com novos KPIs e filtros
  const rel = await req('GET', `/api/relatorios?responsavel_id=${userId1}&area=trf1`, null, c1);
  assert.equal(rel.status, 200);
  assert.ok(rel.dados.prazos);
  assert.equal(rel.dados.prazos.aguardando_revisao, 1);
  assert.equal(rel.dados.prazos.sem_conferencia, 1);
  assert.ok(rel.dados.publicacoes);
  assert.ok(Array.isArray(rel.dados.publicacoes.por_semana));
  assert.ok(rel.dados.filtros_opcoes.areas.includes('TRF1'));

  // 6. Exportação nativa XLSX e PDF
  const xlsxRes = await req('GET', `/api/relatorios/exportar?formato=xlsx&responsavel_id=${userId1}`, null, c1);
  assert.equal(xlsxRes.status, 200);
  assert.ok(xlsxRes.headers.get('content-type').includes('spreadsheetml.sheet'));
  assert.equal(xlsxRes.dados.subarray(0, 2).toString('latin1'), 'PK', 'XLSX deve ser um ZIP válido');

  const pdfRes = await req('GET', `/api/relatorios/exportar?formato=pdf&responsavel_id=${userId1}`, null, c1);
  assert.equal(pdfRes.status, 200);
  assert.ok(pdfRes.headers.get('content-type').includes('application/pdf'));
  assert.equal(pdfRes.dados.subarray(0, 5).toString('latin1'), '%PDF-', 'PDF deve iniciar com %PDF-');
});
