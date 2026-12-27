// Testes do Refinamento e Segurança Operacional (Etapa Final):
//   1. Regras configuráveis de transição entre 7 etapas + exceção autorizada com justificativa e auditoria
//   2. Aprovação prévia de recálculo em ocorrências (preserva data fatal até aprovação + alerta preventivo)
//   3. Justificativa obrigatória ao alterar termo inicial em republicações (inclusive na criação do prazo)
//   4. Modo Individual vs Escritórios (adaptação efetiva do fluxo)
//   5. Filtro por cliente específico nos relatórios externos (.xlsx e .pdf)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, api, base;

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

test('Refinamento: etapas configuráveis, recálculo com pré-aprovação, republicação, modo individual e filtro cliente', async () => {
  const cad = await req('POST', '/api/auth/cadastro', {
    escritorio: 'Refinamento Advogados',
    nome: 'Dra. Clara',
    email: 'clara@refinamento.adv.br',
    senha: 'SenhaForte123!',
  });
  assert.equal(cad.status, 201);
  const c1 = cad.cookie;

  // Criar 2 clientes e 2 processos
  const clA = (await req('POST', '/api/clientes', { nome: 'Cliente Alpha Ltda', tipo_pessoa: 'PJ' }, c1)).dados.cliente;
  const clB = (await req('POST', '/api/clientes', { nome: 'Cliente Beta S.A.', tipo_pessoa: 'PJ' }, c1)).dados.cliente;

  const { digitoVerificador } = await import('../src/cnj.js');
  const cnjB = `0000002-${digitoVerificador('0000002', '2024', '1', '00', '0000')}.2024.1.00.0000`;
  const pA = (await req('POST', '/api/processos', { numero_cnj: '0000832-35.2018.4.01.3202', tribunal: 'TJSP', nivel_sigilo: 0, cliente_ids: [clA.id] }, c1)).dados.processo;
  const pB = (await req('POST', '/api/processos', { numero_cnj: cnjB, tribunal: 'TJSP', nivel_sigilo: 0, cliente_ids: [clB.id] }, c1)).dados.processo;

  // 1. Transição de etapas configurável + exceção autorizada com justificativa
  const pz = (await req('POST', '/api/prazos', {
    processo_id: pA.id,
    cliente_id: clA.id,
    descricao: 'Contestação Alpha',
    inicio: '2026-06-01',
    dias: 15,
    dias_uteis: true,
  }, c1)).dados.prazo;
  assert.equal(pz.etapa, 'distribuido');

  // Tentar saltar distribuido -> aprovado sem conferência deve bloquear (409)
  const saltoBloqueado = await req('POST', `/api/prazos/${pz.id}/etapa`, { etapa: 'aprovado' }, c1);
  assert.equal(saltoBloqueado.status, 409);

  // Exceção sem justificativa deve retornar 400
  const excSemJust = await req('POST', `/api/prazos/${pz.id}/etapa`, { etapa: 'aprovado', excecao: true }, c1);
  assert.equal(excSemJust.status, 400);

  // Exceção autorizada com justificativa deve funcionar e registrar auditoria
  const excOk = await req('POST', `/api/prazos/${pz.id}/etapa`, {
    etapa: 'aprovado',
    excecao: true,
    justificativa: 'Urgência judicial comprovada em audiência',
  }, c1);
  assert.equal(excOk.status, 200);
  assert.equal(excOk.dados.excecao_aplicada, true);
  assert.equal(excOk.dados.prazo.etapa, 'aprovado');

  // 2. Recálculo em ocorrência com aprovação prévia e alerta preventivo
  const vencOriginal = String(pz.vencimento).slice(0, 10);
  const ocRes = await req('POST', `/api/processos/${pA.id}/ocorrencias`, {
    prazo_id: pz.id,
    tipo: 'suspensao',
    data_ocorrencia: '2026-06-05',
    novo_termo_inicial: '2026-06-10',
    motivo: 'Suspensão do expediente forense por portaria',
  }, c1);
  assert.equal(ocRes.status, 201);
  assert.equal(ocRes.dados.aguardando_aprovacao, true);
  assert.equal(ocRes.dados.prazo_atualizado, null);
  assert.ok(ocRes.dados.alerta_preventivo.includes('Mantenha controle preventivo'));

  // Data fatal vigente deve permanecer intacta até aprovação
  const pzAntes = (await req('GET', '/api/prazos?situacao=todos', null, c1)).dados.prazos.find((x) => x.id === pz.id);
  assert.equal(String(pzAntes.vencimento).slice(0, 10), vencOriginal);

  // Aprovar recálculo efetiva a nova data fatal
  const ocId = ocRes.dados.ocorrencia.id;
  const aprovar = await req('POST', `/api/ocorrencias/${ocId}/validar-recalculo`, {
    acao: 'aprovar',
    motivo: 'Certidão conferida no PJe',
  }, c1);
  assert.equal(aprovar.status, 200);
  assert.equal(aprovar.dados.ocorrencia.recalculo_status, 'aprovado');
  assert.notEqual(String(aprovar.dados.prazo_atualizado.vencimento).slice(0, 10), vencOriginal);

  // 3. Republicação: exigir justificativa ao alterar manualmente o termo inicial na criação
  const { comConta, linha: linhaDb, query: queryDb } = await import('../src/db.js');
  const contaId = cad.dados.usuario?.conta_id || 1;
  const { int1, int2 } = await comConta(contaId, async () => {
    const i1 = await linhaDb(
      `INSERT INTO intimacoes (conta_id, djen_id, processo_id, numero_limpo, numero_cnj, data_disponibilizacao, data_publicacao, sigla_tribunal, tipo_comunicacao, tipo_documento, texto)
       VALUES ($1, 990001, $2, '00008323520184013202', '0000832-35.2018.4.01.3202', '2026-06-01', '2026-06-02', 'TJSP', 'Intimação', 'Intimação', 'Primeira intimação')
       RETURNING id`,
      [contaId, pA.id],
    );
    const i2 = await linhaDb(
      `INSERT INTO intimacoes (conta_id, djen_id, processo_id, numero_limpo, numero_cnj, data_disponibilizacao, data_publicacao, sigla_tribunal, tipo_comunicacao, tipo_documento, texto)
       VALUES ($1, 990002, $2, '00008323520184013202', '0000832-35.2018.4.01.3202', '2026-06-05', '2026-06-06', 'TJSP', 'Intimação', 'Intimação', 'Republicação da intimação')
       RETURNING id`,
      [contaId, pA.id],
    );
    await queryDb(`UPDATE intimacoes SET principal_id = $1 WHERE id = $2`, [i2.id, i1.id]);
    return { int1: i1, int2: i2 };
  });

  // Alterar termo inicial na republicação sem justificativa deve retornar 400
  const repSemJust = await req('POST', `/api/intimacoes/${int2.id}/prazo`, {
    inicio: '2026-06-06',
    dias: 15,
  }, c1);
  assert.equal(repSemJust.status, 400);

  // Com justificativa deve criar o prazo e salvar justificativa_termo_inicial
  const repComJust = await req('POST', `/api/intimacoes/${int2.id}/prazo`, {
    inicio: '2026-06-06',
    dias: 15,
    justificativa_termo_inicial: 'Republicação sanou omissão do nome do advogado',
  }, c1);
  assert.equal(repComJust.status, 201);
  assert.equal(repComJust.dados.prazo.justificativa_termo_inicial, 'Republicação sanou omissão do nome do advogado');

  // 4. Modo Individual: simplifica etapa inicial e libera transição direta
  const ajInd = await req('PUT', '/api/ajustes', { modo_operacao: 'individual' }, c1);
  assert.equal(ajInd.status, 200);
  assert.equal(ajInd.dados.modo_operacao, 'individual');
  assert.equal(ajInd.dados.regras_etapas.bloquear_saltos, false);

  const pzInd = (await req('POST', '/api/prazos', {
    processo_id: pB.id,
    cliente_id: clB.id,
    descricao: 'Prazo Modo Individual',
    inicio: '2026-06-01',
    dias: 10,
  }, c1)).dados.prazo;
  assert.equal(pzInd.etapa, 'em_elaboracao');

  const conclInd = await req('POST', `/api/prazos/${pzInd.id}/etapa`, { etapa: 'cumprido' }, c1);
  assert.equal(conclInd.status, 200);
  assert.equal(conclInd.dados.prazo.etapa, 'cumprido');

  // 5. Filtro por cliente específico nos relatórios externos
  const extCfg = await req('GET', '/api/relatorios/externos', null, c1);
  assert.equal(extCfg.status, 200);
  assert.ok(extCfg.dados.clientes.some((c) => c.id === clA.id));
  assert.ok(extCfg.dados.clientes.some((c) => c.id === clB.id));

  const pdfClA = await req('GET', `/api/relatorios/externos/exportar?formato=pdf&cliente_id=${clA.id}&ocultar_sigilo=false&colunas=numero_cnj,cliente`, null, c1);
  assert.equal(pdfClA.status, 200);
  const pdfTxt = pdfClA.dados.toString('latin1');
  assert.ok(pdfTxt.startsWith('%PDF-'));
  assert.ok(pdfTxt.includes('0000832-35.2018.4.01.3202'));
  assert.ok(!pdfTxt.includes(cnjB), 'Exportação filtrada não deve incluir processo de outro cliente');
});
