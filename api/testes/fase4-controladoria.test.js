// Testes da Fase 4 (Controladoria Jurídica — Contingências CPC 25, Acordos e Relatórios Externos):
//   - Ficha CPC 25 com provisão contábil independente, garantias sem dupla contagem e histórico imutável
//   - Painel consolidado de contingências e gatilho de reavaliação de risco (cria tarefa, não altera risco automaticamente)
//   - Gestão de acordos: propostas, alçada de aprovação, parcelas, comprovante, obrigações e encerramento do processo
//   - Relatórios externos personalizáveis (.xlsx e .pdf) com seleção de colunas, sigilo, histórico e isolamento RLS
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

test('Fase 4: contingências CPC 25, acordos, relatórios externos e RLS', async () => {
  const cad1 = await req('POST', '/api/auth/cadastro', {
    escritorio: 'Controladoria Fase 4',
    nome: 'Dr. Bruno',
    email: 'bruno@fase4.test',
    senha: 'SenhaForte!123',
  });
  assert.equal(cad1.status, 201);
  const c1 = cad1.cookie;

  const cad2 = await req('POST', '/api/auth/cadastro', {
    escritorio: 'Outro Escritório 4',
    nome: 'Dra. Carla',
    email: 'carla@outro4.test',
    senha: 'SenhaForte!123',
  });
  assert.equal(cad2.status, 201);
  const c2 = cad2.cookie;

  const cl = await req('POST', '/api/clientes', { nome: 'Empresa Alfa Ltda', tipo_pessoa: 'PJ' }, c1);
  assert.equal(cl.status, 201);
  const clienteId = cl.dados.cliente.id;

  const p1 = await req('POST', '/api/processos', {
    numero_cnj: '0000832-35.2018.4.01.3202',
    tribunal: 'TJSP',
    area: 'Trabalhista',
    fase: 'Instrução',
    nivel_sigilo: 0,
    clientes: [{ cliente_id: clienteId, papel: 'reu' }],
  }, c1);
  assert.equal(p1.status, 201);
  const procId1 = p1.dados.processo.id;

  const p2 = await req('POST', '/api/processos', {
    numero_cnj: '0000833-20.2018.4.01.3202',
    tribunal: 'TRT2',
    area: 'Trabalhista',
    fase: 'Recurso',
    nivel_sigilo: 1,
    clientes: [{ cliente_id: clienteId, papel: 'reu' }],
  }, c1);
  assert.equal(p2.status, 201);
  const procId2 = p2.dados.processo.id;
  await pglite.exec('RESET ROLE');
  await pglite.query('UPDATE processos SET nivel_sigilo = 1 WHERE id = $1', [procId2]);
  await pglite.exec('SET ROLE rito_app');

  // 1. Contingência CPC 25: provisão independente da exposição + garantias separadas
  const cont1 = await req('PUT', `/api/processos/${procId1}/contingencia`, {
    risco: 'provavel',
    valor_atualizado_centavos: 12000000,
    exposicao_centavos: 10000000,
    provisao_centavos: 6000000,
    depositos_centavos: 2000000,
    tipo_garantia: 'Depósito recursal',
    carteira: 'Trabalhista Corporativo',
    objeto: 'Horas extras e reflexos',
    perspectiva_encerramento: '2027-Q2',
    data_base: '2026-12-26',
    ciclo_reavaliacao: 'trimestral',
    justificativa: 'Jurisprudência desfavorável na turma',
  }, c1);
  assert.equal(cont1.status, 200);
  assert.equal(Number(cont1.dados.contingencia.provisao_centavos), 6000000);

  // Atualização sem motivo deve falhar (400)
  const semMotivo = await req('PUT', `/api/processos/${procId1}/contingencia`, {
    risco: 'provavel',
    exposicao_centavos: 10000000,
    provisao_centavos: 7000000,
    depositos_centavos: 2000000,
  }, c1);
  assert.equal(semMotivo.status, 400);

  // Atualização com motivo grava histórico
  const comMotivo = await req('PUT', `/api/processos/${procId1}/contingencia`, {
    risco: 'provavel',
    exposicao_centavos: 10000000,
    provisao_centavos: 7000000,
    depositos_centavos: 2000000,
    carteira: 'Trabalhista Corporativo',
    motivo: 'Ajuste pós-laudo pericial',
  }, c1);
  assert.equal(comMotivo.status, 200);

  const hist = await req('GET', `/api/processos/${procId1}/contingencia`, null, c1);
  assert.equal(hist.status, 200);
  assert.equal(hist.dados.historico.length, 2);

  await req('PUT', `/api/processos/${procId2}/contingencia`, {
    risco: 'possivel',
    exposicao_centavos: 5000000,
    provisao_centavos: 0,
    depositos_centavos: 0,
    carteira: 'Trabalhista Corporativo',
  }, c1);

  // Painel consolidado sem dupla contagem
  const painel = await req('GET', '/api/contingencias', null, c1);
  assert.equal(painel.status, 200);
  assert.equal(painel.dados.resumo.exposicao_provavel_centavos, 10000000);
  assert.equal(painel.dados.resumo.exposicao_possivel_centavos, 5000000);
  assert.equal(painel.dados.resumo.provisao_contabil_centavos, 7000000);
  assert.equal(painel.dados.resumo.depositos_garantias_centavos, 2000000);
  assert.equal(painel.dados.resumo.exposicao_liquida_provavel_centavos, 8000000);

  // Gatilho de reavaliação cria tarefa e mantém risco inalterado
  const gat = await req('POST', `/api/processos/${procId1}/contingencia/reavaliar`, { gatilho: 'sentenca' }, c1);
  assert.equal(gat.status, 201);
  assert.ok(gat.dados.tarefa.titulo.includes('sentença'));

  // 2. Gestão de Acordos: alçada, proposta, aprovação, parcela, obrigação e encerramento do processo
  const ac = await req('POST', '/api/acordos', {
    processo_id: procId1,
    cliente_id: clienteId,
    titulo: 'Acordo Global Trabalhista',
    parte_contraria: 'João Silva',
    valor_proposto_centavos: 4000000,
    alcada_aprovacao_centavos: 3000000,
    encerrar_processo_ao_cumprir: true,
  }, c1);
  assert.equal(ac.status, 201);
  assert.equal(ac.dados.acordo.status, 'aguardando_aprovacao');
  const acordoId = ac.dados.acordo.id;

  const prop = await req('POST', `/api/acordos/${acordoId}/propostas`, {
    tipo: 'contraproposta',
    origem: 'parte_contraria',
    valor_centavos: 3500000,
    condicoes: 'Entrada + 1 parcela',
  }, c1);
  assert.equal(prop.status, 201);

  const aprov = await req('POST', `/api/acordos/${acordoId}/aprovar`, {
    aprovar: true,
    valor_final_centavos: 3500000,
  }, c1);
  assert.equal(aprov.status, 200);
  assert.equal(aprov.dados.acordo.status, 'aprovado');

  const hoje = new Date().toISOString().slice(0, 10);
  const parcs = await req('POST', `/api/acordos/${acordoId}/parcelas`, {
    parcelas: [{ numero: 1, vencimento: hoje, valor_centavos: 3500000 }],
  }, c1);
  assert.equal(parcs.status, 201);
  const parcelaId = parcs.dados.parcelas[0].id;

  const ob = await req('POST', `/api/acordos/${acordoId}/obrigacoes`, {
    descricao: 'Entregar PPP retificado',
    prazo: hoje,
  }, c1);
  assert.equal(ob.status, 201);
  const obrigId = ob.dados.obrigacao.id;

  const listaAc = await req('GET', '/api/acordos', null, c1);
  assert.equal(listaAc.status, 200);
  assert.equal(listaAc.dados.alertas_parcelas.length, 1);

  const pag = await req('POST', `/api/acordos/parcelas/${parcelaId}/pagar`, {
    pago_em: hoje,
    comprovante_nome: 'comprovante-ted.pdf',
  }, c1);
  assert.equal(pag.status, 200);
  assert.equal(pag.dados.acordo.status, 'em_cumprimento'); // falta obrigação

  const cumpOb = await req('POST', `/api/acordos/obrigacoes/${obrigId}/cumprir`, {}, c1);
  assert.equal(cumpOb.status, 200);
  assert.equal(cumpOb.dados.acordo.status, 'cumprido');

  // Verifica que o processo foi encerrado (arquivado_em preenchido)
  const procDepois = await req('GET', `/api/processos/${procId1}`, null, c1);
  assert.equal(procDepois.status, 200);
  assert.equal(procDepois.dados.processo.arquivado, true);

  // 3. Relatórios externos (.xlsx e .pdf) com sigilo e histórico
  const xlsx = await req('GET', '/api/relatorios/externos/exportar?formato=xlsx&apenas_ativos=false&ocultar_sigilo=true&colunas=numero_cnj,risco,provisao', null, c1);
  assert.equal(xlsx.status, 200);
  assert.equal(xlsx.dados.subarray(0, 2).toString(), 'PK');

  const pdf = await req('GET', '/api/relatorios/externos/exportar?formato=pdf&apenas_ativos=false&ocultar_sigilo=false', null, c1);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.dados.subarray(0, 5).toString(), '%PDF-');

  const cfgExt = await req('GET', '/api/relatorios/externos', null, c1);
  assert.equal(cfgExt.status, 200);
  assert.equal(cfgExt.dados.emissoes.length, 2);
  assert.equal(cfgExt.dados.emissoes[0].total_processos, 2); // sigiloso incluído no PDF
  assert.equal(cfgExt.dados.emissoes[1].total_processos, 1); // sigiloso ocultado no XLSX

  // 4. Isolamento RLS: escritório 2 não vê nada do escritório 1
  const painel2 = await req('GET', '/api/contingencias', null, c2);
  assert.equal(painel2.status, 200);
  assert.equal(painel2.dados.resumo.total_processos, 0);
  const ac2 = await req('GET', '/api/acordos', null, c2);
  assert.equal(ac2.status, 200);
  assert.equal(ac2.dados.acordos.length, 0);
  const ext2 = await req('GET', '/api/relatorios/externos', null, c2);
  assert.equal(ext2.status, 200);
  assert.equal(ext2.dados.emissoes.length, 0);
});
