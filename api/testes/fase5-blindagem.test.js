// Testes da Fase 5 — Blindagem Jurídica, Integridade da Captura e Confiabilidade Operacional:
//   1. Motor único de cálculo (prévia, cadastro, ocorrência) + comarca + memória completa + versão da regra
//   2. Dupla conferência bloqueia autoconferência no modo Escritórios (403) e permite no modo Individual
//   3. Invalidação automática de conferência ao alterar parâmetros de cálculo + histórico de parâmetros
//   4. Locking otimista (versao) contra edições simultâneas (409 Conflict)
//   5. Auditoria retroativa de prazos ativos sem alteração automática + validação jurídica
//   6. Integridade da captura (fontes automáticas vs manual, lacunas, reprocessamento) e alertas de auditoria diária
//   7. Isolamento multi-tenant (RLS)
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
    PORTA: '0',
    APP_ORIGEM: 'http://127.0.0.1',
    RITO_CHAVE_SEGREDOS: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  });

  const { abrirBanco } = await import('../src/db.js');
  const { migrar } = await import('../src/migrar.js');
  abrirBanco();
  await migrar(path.join(AQUI, '../migracoes'));
  const { criarServidor } = await import('../server.js');
  api = criarServidor();
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${api.address().port}`;
});

after(async () => {
  await new Promise((ok) => api?.close(ok));
  await (await import('../src/db.js')).fecharBanco();
  if (socket) await socket.stop();
  if (pglite) await pglite.close();
});

test('Fase 5 — Motor único, travas de conferência, concorrência, auditoria retroativa, captura e RLS', async () => {
  // 1. Cadastro do Escritório A (dono + advogado 2) e Escritório B (isolamento)
  const cadA = await req('POST', '/api/auth/cadastro', {
    escritorio: 'Escritório Blindagem A',
    nome: 'Dra. Alice',
    email: 'alice@blindagem.test',
    senha: 'SenhaForte!123',
    oab: '100001/SP',
  });
  assert.equal(cadA.status, 201);
  const cAlice = cadA.cookie;

  const adv2 = await req('POST', '/api/equipe', {
    nome: 'Dr. Bruno',
    email: 'bruno@blindagem.test',
    senha: 'SenhaForte!123',
    papel: 'advogado',
    oab: '100002/SP',
  }, cAlice);
  assert.equal(adv2.status, 201);
  const entBruno = await req('POST', '/api/auth/entrar', {
    email: 'bruno@blindagem.test',
    senha: adv2.dados.senha_provisoria,
  });
  assert.equal(entBruno.status, 200);
  const cBruno = entBruno.cookie;

  const cadB = await req('POST', '/api/auth/cadastro', {
    escritorio: 'Escritório Isolado B',
    nome: 'Dr. Carlos',
    email: 'carlos@isolado.test',
    senha: 'SenhaForte!123',
  });
  assert.equal(cadB.status, 201);
  const cCarlos = cadB.cookie;

  // Processo no TJSP
  const procRes = await req('POST', '/api/processos', {
    numero_cnj: '0000832-35.2018.4.01.3202',
    tribunal: 'tjsp',
    classe: 'Procedimento Comum Cível',
  }, cAlice);
  assert.equal(procRes.status, 201);
  const procId = procRes.dados.processo.id;

  // 2. Motor único: prévia vs criação vs ocorrência devem bater exatamente e trazer memória completa + regra_versao
  const previa = await req('POST', '/api/prazos/calcular', {
    inicio: '2026-05-04',
    dias: 5,
    dias_uteis: true,
    processo_id: procId,
    comarca: 'São Paulo',
  }, cAlice);
  assert.equal(previa.status, 200);
  assert.equal(previa.dados.regra_versao, 'CPC-2015-v1');
  assert.equal(previa.dados.calendario_origem.tribunal, 'trf1');
  assert.ok(Array.isArray(previa.dados.memoria_calculo));
  assert.ok(previa.dados.memoria_calculo.some((m) => m.status === 'computado' && m.ordem_dia === 5));

  const criado = await req('POST', '/api/prazos', {
    descricao: 'Contestação Cível',
    processo_id: procId,
    inicio: '2026-05-04',
    dias: 5,
    dias_uteis: true,
    comarca: 'São Paulo',
    prazo_interno: '2026-01-10', // já vencido para testar auditoria diária
  }, cAlice);
  assert.equal(criado.status, 201);
  const z = criado.dados.prazo;
  assert.equal(String(z.vencimento).slice(0, 10), previa.dados.vencimento);
  assert.equal(z.regra_versao, 'CPC-2015-v1');
  assert.equal(z.versao, 1);

  // 3. Dupla conferência no modo Escritórios: bloqueia autoconferência (403) e permite outro advogado (200)
  const autoConf = await req('POST', `/api/prazos/${z.id}/conferir`, { acao: 'conferido' }, cAlice);
  assert.equal(autoConf.status, 403);

  const duplaConf = await req('POST', `/api/prazos/${z.id}/conferir`, { acao: 'conferido' }, cBruno);
  assert.equal(duplaConf.status, 200);
  assert.ok(duplaConf.dados.prazo.conferido_em);
  const versaoAposConf = duplaConf.dados.prazo.versao;

  // 4. Locking otimista: PATCH com versão antiga retorna 409 Conflict
  const conflito = await req('PATCH', `/api/prazos/${z.id}`, {
    versao: 1,
    observacoes: 'Sobrescrita indevida',
  }, cAlice);
  assert.equal(conflito.status, 409);

  // 5. Alteração relevante de parâmetro (dias) invalida conferência anterior e grava histórico de parâmetros
  const edParam = await req('PATCH', `/api/prazos/${z.id}`, {
    versao: versaoAposConf,
    dias: 10,
    motivo: 'Ajuste de prazo legal',
  }, cAlice);
  assert.equal(edParam.status, 200);
  assert.equal(edParam.dados.prazo.conferido_em, null);
  assert.equal(edParam.dados.prazo.versao, versaoAposConf + 1);

  const confHist = await req('GET', `/api/prazos/${z.id}/conferencias`, undefined, cAlice);
  assert.equal(confHist.status, 200);
  assert.ok(confHist.dados.conferencias.some((c) => c.acao === 'invalidacao_parametros'));

  // 6. Modo Individual permite conferência própria
  await req('PUT', '/api/ajustes', { modo_operacao: 'individual' }, cAlice);
  const indConf = await req('POST', `/api/prazos/${z.id}/conferir`, { acao: 'conferido' }, cAlice);
  assert.equal(indConf.status, 200);
  await req('PUT', '/api/ajustes', { modo_operacao: 'escritorio' }, cAlice);

  // 7. Auditoria retroativa: criar prazo com vencimento divergente manual e verificar detecção sem auto-alteração
  const divPrazo = await req('POST', '/api/prazos', {
    descricao: 'Prazo com vencimento divergente',
    processo_id: procId,
    inicio: '2026-05-04',
    dias: 5,
    dias_uteis: true,
    vencimento: '2026-05-20',
  }, cAlice);
  assert.equal(divPrazo.status, 201);
  const zDiv = divPrazo.dados.prazo;

  const audRetro = await req('GET', '/api/prazos/auditoria-retroativa', undefined, cAlice);
  assert.equal(audRetro.status, 200);
  assert.ok(audRetro.dados.total_divergencias >= 1);
  const itemDiv = audRetro.dados.divergencias.find((d) => d.prazo_id === zDiv.id);
  assert.ok(itemDiv);
  assert.equal(itemDiv.vencimento_atual, '2026-05-20');
  assert.equal(itemDiv.data_mais_proxima, itemDiv.vencimento_calculado);

  // Validar aplicando cálculo oficial
  const valRetro = await req('POST', `/api/prazos/${zDiv.id}/validar-auditoria-retroativa`, {
    acao: 'aplicar_calculado',
    motivo: 'Homologado cálculo do motor unificado',
  }, cAlice);
  assert.equal(valRetro.status, 200);
  assert.equal(String(valRetro.dados.prazo.vencimento).slice(0, 10), itemDiv.vencimento_calculado);

  // 8. Integridade da captura de publicações (fontes automáticas vs manual) + reprocessamento
  const sit = await req('GET', '/api/intimacoes/situacao', undefined, cAlice);
  assert.equal(sit.status, 200);
  assert.ok(sit.dados.integridade);
  const dom = sit.dados.integridade.fontes.find((f) => f.chave === 'domicilio_eletronico');
  assert.equal(dom.monitoramento_automatico, false);
  assert.equal(dom.status, 'consulta_manual');

  const reproc = await req('POST', '/api/intimacoes/reprocessar', {}, cAlice);
  assert.equal(reproc.status, 202);

  // 9. Desligamento de advogado com prazo aberto gera aviso de pendências + alerta na auditoria diária
  await req('PATCH', `/api/prazos/${z.id}`, { responsavel_id: adv2.dados.usuario.id }, cAlice);
  const desat = await req('PATCH', `/api/equipe/${adv2.dados.usuario.id}`, { ativo: false }, cAlice);
  assert.equal(desat.status, 200);
  assert.ok(desat.dados.pendencias.prazos_abertos >= 1);
  assert.ok(desat.dados.aviso);

  const audDiaria = await req('GET', '/api/auditoria/diaria', undefined, cAlice);
  assert.equal(audDiaria.status, 200);
  assert.ok(audDiaria.dados.resumo.prazos_internos_vencidos >= 1);
  assert.ok(audDiaria.dados.resumo.responsavel_inativo >= 1);

  // 10. Isolamento multi-tenant: Escritório B não vê divergências nem prazos do Escritório A
  const audRetroB = await req('GET', '/api/prazos/auditoria-retroativa', undefined, cCarlos);
  assert.equal(audRetroB.status, 200);
  assert.equal(audRetroB.dados.total_analisados, 0);

  // 11. Onboarding no primeiro acesso de novo escritório
  assert.equal(cadA.dados.conta.onboarding_pendente, true);
  const onb = await req('POST', '/api/auth/onboarding', {
    escritorio: 'Escritório Blindagem A Atualizado',
    nome: 'Dra. Alice Silva',
    oab: '100001/RJ',
    uf: 'RJ',
    modo_operacao: 'escritorio',
    nova_senha: 'NovaSenhaForte!2026',
  }, cAlice);
  assert.equal(onb.status, 200);
  assert.equal(onb.dados.conta.onboarding_pendente, false);
  assert.equal(onb.dados.conta.nome, 'Escritório Blindagem A Atualizado');
  const loginNovo = await req('POST', '/api/auth/entrar', {
    email: 'alice@blindagem.test',
    senha: 'NovaSenhaForte!2026',
  });
  assert.equal(loginNovo.status, 200);
  assert.equal(loginNovo.dados.conta.onboarding_pendente, false);
});
