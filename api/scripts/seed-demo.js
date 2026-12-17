// Deixa o escritório de exemplo completo para apresentações. Tudo fictício, com datas relativas a hoje.
// Rode depois de `npm run seed`, com a API no ar (PostgreSQL de verdade, RITO_CHAVE_SEGREDOS preenchida e
// RATE_LIMIT_ESCRITA=1000 durante a carga):
//   npm run seed:demo
// Cada bloco é independente: uma falha é registrada no fim e não interrompe os outros.
import pg from 'pg';
import { validarAmbienteSeed } from './seed.js';

validarAmbienteSeed();
const API = `http://127.0.0.1:${process.env.PORT || 3000}`;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const q = async (sql, v = []) => (await db.query(sql, v)).rows;
const um = async (sql, v) => (await q(sql, v))[0];

const agora = new Date();
const dia = (n) => new Date(agora.getTime() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const hora = (n, h) => `${dia(n)}T${h}:00-03:00`;
// próximo dia útil a partir de n (agenda não marca nada no fim de semana)
const util = (n) => { while ([0, 6].includes(new Date(`${dia(n)}T12:00:00-03:00`).getUTCDay())) n += n < 0 ? -1 : 1; return n; };

const cookies = {};
async function api(quem, metodo, caminho, corpo) {
  const r = await fetch(API + caminho, { method: metodo, headers: { 'content-type': 'application/json', origin: API, cookie: cookies[quem] || '' }, body: corpo && JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${metodo} ${caminho} ${r.status} ${j.erro || ''}`);
  if (caminho === '/api/auth/entrar') cookies[quem] = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return j;
}
const pdf = (titulo) => {
  const txt = titulo.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/[()\\]/g, '');
  const conteudo = `BT /F1 16 Tf 60 760 Td (${txt}) Tj 0 -30 Td /F1 11 Tf (Documento ficticio de demonstracao.) Tj ET`;
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${conteudo.length}>>stream\n${conteudo}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let s = '%PDF-1.4\n'; const pos = [];
  objs.forEach((o, i) => { pos.push(s.length); s += `${i + 1} 0 obj${o}endobj\n`; });
  const x = s.length;
  s += `xref\n0 6\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(s).toString('base64');
};
const falhas = [];
async function bloco(nome, fn) { try { await fn(); } catch (e) { falhas.push(`${nome}: ${e.message}`); } }

for (let i = 0; i < 60; i++) { try { if ((await fetch(`${API}/api/saude`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 1000)); }
await db.connect();
const conta = (await um(`SELECT conta_id FROM usuarios WHERE email = 'marina@exemplo.test'`)).conta_id;
await q(`SELECT set_config('app.conta_id', $1, false), set_config('app.ve_todos', '1', false)`, [String(conta)]);
if ((await um('SELECT count(*)::int n FROM compromissos WHERE conta_id = $1', [conta])).n) { console.log('Demonstração já preenchida.'); await db.end(); process.exit(0); }

for (const p of ['marina', 'lucas', 'camila']) await api(p, 'POST', '/api/auth/entrar', { email: `${p}@exemplo.test`, senha: 'RitoDemo2026' });
const U = Object.fromEntries((await q('SELECT id, split_part(email, $2, 1) k FROM usuarios WHERE conta_id = $1', [conta, '@'])).map((x) => [x.k, x.id]));

await bloco('nomes', async () => {
  for (const t of ['clientes', 'leads']) await q(`UPDATE ${t} SET nome = replace(nome, ' (teste)', '') WHERE conta_id = $1`, [conta]);
  await q(`UPDATE clientes SET observacoes = NULL WHERE conta_id = $1`, [conta]);
  await q(`UPDATE contas SET nome = 'Nogueira & Vasconcelos Advocacia' WHERE id = $1`, [conta]);
  await q(`UPDATE prazos SET descricao = replace(descricao, ' (ATRASADO)', '') WHERE conta_id = $1`, [conta]);
  await q(`UPDATE clientes SET criado_em = now() - ((id * 37) % 400 + 12) * interval '1 day' WHERE conta_id = $1`, [conta]);
});
const C = (await q('SELECT id, nome, telefone FROM clientes WHERE conta_id = $1 ORDER BY id', [conta]));

// processos: números com cara atual (sequencial 99999xx nunca é emitido), valores, datas e mais 6 casos
const cnj = (seq, ano, j, tr) => {
  const base = `${seq}${ano}${j}${tr}010000`; let r = 0; for (const c of base) r = (r * 10 + Number(c)) % 97;
  const dv = String(98 - r).padStart(2, '0');
  return [`${seq}-${dv}.${ano}.${j}.${tr}.0100`, `${seq}${dv}${ano}${j}${tr}0100`];
};
await bloco('processos', async () => {
  const atuais = await q('SELECT id FROM processos WHERE conta_id = $1 ORDER BY id', [conta]);
  const extras = [
    ['tjsp', '8', 'Procedimento Comum Cível', '7ª Vara Cível de Santana', 8], ['trt2', '5', 'Ação Trabalhista - Rito Ordinário', '3ª Vara do Trabalho de Guarulhos', 9],
    ['tjsp', '8', 'Cumprimento de Sentença', '5ª Vara Cível de Pinheiros', 11], ['tjsp', '8', 'Divórcio Consensual', '2ª Vara da Família de Santo André', 6],
    ['tjmg', '8', 'Monitória', '4ª Vara Cível de Contagem', 10], ['tjsp', '8', 'Execução Fiscal', 'Vara das Execuções Fiscais SP', 9],
  ];
  for (const [i, [trib, seg, classe, orgao, cli]] of extras.entries()) {
    const [f, l] = cnj(String(9999909 + i), '2026', seg, { tjsp: '26', trt2: '02', tjmg: '13' }[trib]);
    const p = await um(`INSERT INTO processos (conta_id, numero_cnj, numero_limpo, tribunal, segmento, classe, orgao_julgador, grau, encontrado, sincronizado_em, responsavel_id, monitorar)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'G1',true,now(),$8,false) RETURNING id`, [conta, f, l, trib, seg, classe, orgao, i % 2 ? U.lucas : U.marina]);
    await q(`INSERT INTO processo_clientes (processo_id, cliente_id, polo) VALUES ($1,$2,'ativo')`, [p.id, C[cli].id]);
  }
  for (const [i, p] of atuais.entries()) {
    const at = await um('SELECT tribunal, segmento FROM processos WHERE id = $1', [p.id]);
    const [f, l] = cnj(String(9999901 + i), i % 3 ? '2026' : '2025', at.segmento, { tjsp: '26', trt2: '02', trf3: '03', tjmg: '13' }[at.tribunal]);
    await q('UPDATE processos SET numero_cnj = $2, numero_limpo = $3, anotacoes = NULL, responsavel_id = $4 WHERE id = $1', [p.id, f, l, i % 3 === 2 ? U.lucas : U.marina]);
  }
  const valores = [48500, 24000, 132000, 67800, 31200, 15000, 52000, 410000, 89000, 58400, 76300, 12000, 44100, 203000];
  const codigos = { 'Procedimento Comum Cível': 7, 'Ação de Alimentos': 69, 'Execução de Título Extrajudicial': 159, 'Ação Trabalhista - Rito Ordinário': 985, 'Ação Trabalhista - Rito Sumaríssimo': 1125, 'Mandado de Segurança Cível': 120, 'Procedimento do Juizado Especial Cível': 436, 'Inventário': 39, 'Cumprimento de Sentença': 156, 'Divórcio Consensual': 98, 'Monitória': 40, 'Execução Fiscal': 1116 };
  for (const [i, p] of (await q('SELECT id, classe FROM processos WHERE conta_id = $1 ORDER BY id', [conta])).entries()) {
    await q(`UPDATE processos SET valor_causa = $2, data_ajuizamento = current_date - $3::int, criado_em = now() - $3::int * interval '1 day', classe_codigo = $4 WHERE id = $1`,
      [p.id, valores[i % valores.length], 60 + ((i * 97) % 560), codigos[p.classe] || null]);
  }
});
const P = await q(`SELECT p.id, p.numero_cnj, p.numero_limpo, p.tribunal, p.classe, p.orgao_julgador orgao, p.responsavel_id resp, pc.cliente_id cli
  FROM processos p JOIN processo_clientes pc ON pc.processo_id = p.id WHERE p.conta_id = $1 ORDER BY p.id`, [conta]);

await bloco('andamentos', async () => {
  await q('DELETE FROM movimentacoes WHERE conta_id = $1', [conta]);
  const linha = ['Distribuição por sorteio', 'Conclusão para despacho', 'Despacho de mero expediente', 'Expedição de carta de citação', 'Juntada de petição de contestação', 'Publicação no Diário de Justiça', 'Juntada de petição de réplica', 'Decisão de saneamento'];
  for (const [i, p] of P.entries()) {
    const n = 4 + (i % 5);
    for (let k = 0; k < n; k++) {
      const atras = (n - k) * (11 + (i % 4) * 5) + (i % 6);
      await q(`INSERT INTO movimentacoes (conta_id, processo_id, impressao, grau, data_hora, nome, orgao, relevante, vista_em)
        VALUES ($1,$2,$3,'G1', now() - $4::int * interval '1 day', $5,$6,$7, now())`, [conta, p.id, `demo-${p.id}-${k}`, atras, linha[k], p.orgao, k === 7 || k === 4]);
    }
    if (i < 3) await q(`INSERT INTO movimentacoes (conta_id, processo_id, impressao, grau, data_hora, nome, orgao, relevante)
      VALUES ($1,$2,$3,'G1', now() - $4::int * interval '1 hour', 'Intimação para manifestação nos autos', $5, true)`, [conta, p.id, `demo-novo-${p.id}`, 3 + i * 5, p.orgao]);
  }
});

await bloco('casos, horas e despesas', async () => {
  const areas = ['Cível', 'Família', 'Cível', 'Trabalhista', 'Trabalhista', 'Previdenciário', 'Previdenciário', 'Sucessões', 'Cível', 'Trabalhista', 'Cível', 'Família', 'Cível', 'Tributário'];
  const casos = [];
  for (const [i, p] of P.entries()) {
    const { caso } = await api('marina', 'POST', '/api/casos', { cliente_id: p.cli, titulo: p.classe.replace(/ - .*/, ''), codigo: `NV-${String(101 + i)}`, area: areas[i % areas.length], responsavel_id: p.resp, aberto_em: dia(-(60 + ((i * 97) % 560))) });
    casos.push(caso);
    await q('UPDATE processos SET caso_id = $2 WHERE id = $1', [p.id, caso.id]);
  }
  const atividades = ['Análise dos autos e estratégia', 'Redação de petição', 'Reunião com o cliente', 'Audiência', 'Pesquisa de jurisprudência', 'Acompanhamento no cartório', 'Revisão de documentos'];
  const ids = [];
  for (let k = 0; k < 60; k++) {
    const i = k % casos.length, quem = k % 3 === 2 ? 'lucas' : 'marina';
    const { apontamento } = await api(quem, 'POST', '/api/apontamentos', { caso_id: casos[i].id, data: dia(util(-1 - k)), minutos: 30 + ((k * 7) % 8) * 15, descricao: atividades[k % atividades.length], faturavel: true });
    ids.push(apontamento.id);
  }
  await q('UPDATE apontamentos SET valor_hora_centavos = 32000 WHERE conta_id = $1', [conta]);
  for (const id of ids.slice(8)) await api('marina', 'POST', `/api/apontamentos/${id}/aprovar`, {});
  const gastos = ['Custas de distribuição', 'Cópias e autenticações', 'Deslocamento até o fórum', 'Diligência do oficial de justiça', 'Perícia contábil', 'Correios'];
  for (let k = 0; k < 16; k++) {
    await api('marina', 'POST', '/api/despesas', { caso_id: casos[(k * 3) % casos.length].id, data: dia(-2 - k * 9), descricao: gastos[k % gastos.length], valor_centavos: [23800, 4590, 6200, 9870, 85000, 2790][k % 6], pago_por: 'escritorio' });
  }
});

await bloco('honorários', async () => {
  const lista = [[1, 'Honorários de ação de alimentos', 360000, 3], [2, 'Execução de título extrajudicial', 720000, 4], [4, 'Reclamação trabalhista', 540000, 3], [5, 'Mandado de segurança previdenciário', 480000, 2],
    [6, 'Ação no juizado especial', 250000, 1], [7, 'Inventário e partilha', 1800000, 6], [8, 'Consultivo empresarial anual', 2400000, 6], [10, 'Contrato de assessoria mensal', 900000, 6], [11, 'Ação monitória', 420000, 2]];
  for (const [n, [cli, descricao, total, parcelas]] of lista.entries()) {
    const { honorario } = await api('marina', 'POST', '/api/honorarios', { cliente_id: C[cli].id, descricao, modalidade: parcelas > 1 ? 'parcelado' : 'fixo', valor_total_centavos: total, parcelas, vencimento: dia(8 + n * 3) });
    const parte = Math.round(total / parcelas), pagas = parcelas === 1 ? (n % 2) : Math.max(1, parcelas - 1 - (n % 2));
    for (let k = 0; k < pagas; k++) await api('marina', 'POST', `/api/honorarios/${honorario.id}/pagamentos`, { valor_centavos: parte, forma: ['pix', 'transferencia', 'boleto'][(k + n) % 3], data_pagamento: dia(-(k * 30 + 3 + n * 2)) });
  }
});

await bloco('prazos', async () => {
  const feitos = ['Contestação protocolada', 'Réplica protocolada', 'Recolhimento de custas', 'Manifestação sobre documentos', 'Especificação de provas', 'Alegações finais'];
  for (let k = 0; k < 30; k++) {
    const p = P[k % P.length], venc = util(-4 - k * 5);
    await q(`INSERT INTO prazos (conta_id, processo_id, cliente_id, descricao, vencimento, situacao, responsavel_id, criado_por, cumprido_em, cumprido_por, criado_em)
      VALUES ($1,$2,$3,$4,$5,'cumprido',$6,$6,$7,$6,$8)`, [conta, p.id, p.cli, feitos[k % feitos.length], dia(venc), k % 3 === 1 ? U.lucas : U.marina, hora(venc - 1, '15:00'), hora(venc - 12, '10:00')]);
  }
  for (const [n, desc, d, quem] of [[8, 'Apresentar réplica', 2, 'lucas'], [9, 'Juntar rol de testemunhas', 5, 'lucas'], [10, 'Impugnar cálculos', 9, 'marina'], [12, 'Recolher custas complementares', 14, 'marina']]) {
    await api('marina', 'POST', '/api/prazos', { processo_id: P[n].id, cliente_id: P[n].cli, descricao: desc, vencimento: dia(util(d)), responsavel_id: U[quem] });
  }
});

await bloco('agenda', async () => {
  const itens = [
    [-12, '10:00', 'atendimento', 0, 'Primeira consulta', 'presencial', 'realizado'], [-6, '14:30', 'audiencia', 3, 'Audiência inicial', 'presencial', 'realizado'], [-2, '11:00', 'atendimento', 7, 'Assinatura do inventário', 'presencial', 'realizado'],
    [0, '10:00', 'atendimento', 1, 'Alinhamento antes da audiência', 'online', 'confirmado'], [0, '16:00', 'audiencia', 3, 'Audiência de instrução', 'presencial', 'confirmado'], [1, '09:30', 'atendimento', 8, 'Revisão do contrato de assessoria', 'online', 'agendado'],
    [1, '14:00', 'pericia', 5, 'Perícia médica do INSS', 'presencial', 'confirmado'], [2, '11:00', 'atendimento', 4, 'Retorno sobre o processo', 'telefone', 'agendado'], [4, '15:00', 'audiencia', 1, 'Audiência de conciliação', 'online', 'agendado'],
    [6, '10:30', 'atendimento', 9, 'Reunião de diretoria', 'presencial', 'agendado'], [8, '13:30', 'audiencia', 4, 'Audiência trabalhista', 'presencial', 'agendado'], [11, '09:00', 'atendimento', 2, 'Entrega de documentos', 'presencial', 'agendado'],
  ];
  for (const [d, h, tipo, cli, titulo, modalidade, situacao] of itens) {
    const n = d === 0 ? 0 : util(d), p = P.find((x) => x.cli === C[cli].id);
    await q(`INSERT INTO compromissos (conta_id, tipo, titulo, cliente_id, processo_id, responsavel_id, inicio, modalidade, situacao, criado_por)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$6)`, [conta, tipo, titulo, C[cli].id, p?.id || null, p?.resp || U.marina, hora(n, h), modalidade, situacao]);
  }
  for (const [titulo, d, quem, cli] of [['Ligar para confirmar presença na audiência', 0, 'camila', 3], ['Separar documentos do inventário', 2, 'beatriz', 7], ['Enviar proposta de honorários', 1, 'marina', 10]]) {
    await api('marina', 'POST', '/api/tarefas', { titulo, vencimento: dia(util(d)), responsavel_id: U[quem], cliente_id: C[cli].id });
  }
});

await bloco('equipes, contatos e WhatsApp', async () => {
  const { setores } = await api('marina', 'GET', '/api/whatsapp/setores');
  const S = (n) => setores.find((s) => s.nome.startsWith(n))?.id;
  for (const [nome, quem] of [['Recepção', ['camila']], ['Cível', ['marina', 'beatriz']], ['Trabalhista', ['lucas']], ['Financeiro', ['marina']]]) {
    if (S(nome)) await api('marina', 'PUT', `/api/equipes/${S(nome)}/membros`, { usuarios: quem.map((k) => U[k]) });
  }
  for (const [i, p] of P.entries()) await q('UPDATE processos SET setor_id = $2 WHERE id = $1', [p.id, S(p.tribunal === 'trt2' ? 'Trabalhista' : 'Cível') || null]);
  for (const [nome, tel, mensagem, origem, funil, temperatura, area, h] of [
    ['Ricardo Peixoto', '(11) 90000-8803', 'Fui demitido e acho que não recebi tudo. Vocês atendem?', 'whatsapp', 'triagem', 'quente', 'Trabalhista', 2],
    ['Larissa Coutinho', '(11) 90000-8804', 'Quero dar entrada no divórcio, é consensual.', 'indicacao', 'qualificado', 'quente', 'Família', 20],
    ['Sérgio Antunes', '(11) 90000-8805', 'Tive um benefício negado no INSS.', 'site', 'reuniao', 'morno', 'Previdenciário', 49],
    ['Mariana Lopes', '(11) 90000-8806', 'Preciso revisar um contrato de aluguel comercial.', 'instagram', 'novo', 'frio', 'Cível', 75],
  ]) {
    await q(`INSERT INTO leads (conta_id, nome, telefone, mensagem, origem, funil, temperatura, area, criado_em, ultima_entrada_em)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now() - $9::int * interval '1 hour', now() - $9::int * interval '1 hour')`, [conta, nome, tel, mensagem, origem, funil, temperatura, area, h]);
  }
  const conversas = [
    [C[0], 'Cível', 2, 'marina', 'aberta', [['contato', 'Bom dia, doutora. Saiu alguma coisa no meu processo?'], ['equipe', 'Bom dia, Clara! Saiu uma intimação hoje. Estamos preparando a manifestação.'], ['contato', 'Preciso mandar algum documento?'], ['contato', 'Posso levar os extratos amanhã?']]],
    [C[3], 'Trabalhista', 1, 'lucas', 'aberta', [['equipe', 'Marcos, lembrando da audiência de hoje às 16h no fórum.'], ['contato', 'Confirmado. Chego 30 minutos antes.']]],
    [C[7], 'Cível', 0, 'marina', 'aberta', [['contato', 'Os herdeiros já assinaram. Envio por aqui?'], ['equipe', 'Pode enviar, Thiago. Conferimos hoje.']]],
    [{ nome: 'Ricardo Peixoto', telefone: '(11) 90000-8803' }, 'Recepção', 1, null, 'aberta', [['contato', 'Fui demitido e acho que não recebi tudo. Vocês atendem?']]],
    [C[9], 'Financeiro', 0, 'marina', 'resolvida', [['contato', 'Pode mandar os dados do pagamento deste mês?'], ['equipe', 'Enviado por e-mail. Obrigada!']]],
  ];
  for (const [i, [cli, setor, naoLidas, resp, status, msgs]] of conversas.entries()) {
    const numero = '55' + cli.telefone.replace(/\D/g, ''), inicio = 20 + i * 45 + msgs.length * 6;
    const fim = inicio - (msgs.length - 1) * 6, ultEnt = msgs.at(-1)[0] === 'contato';
    const conv = await um(`INSERT INTO wa_conversas (conta_id, jid, numero, nome, cliente_id, setor_id, responsavel_id, status, nao_lidas, canal, criado_em, ultima_entrada_em, ultima_saida_em, aguardando_equipe_desde)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'whatsapp', now() - $10::int * interval '1 minute', now() - $11::int * interval '1 minute', now() - $11::int * interval '1 minute', $12) RETURNING id`,
      [conta, `${numero}@s.whatsapp.net`, numero, cli.nome, cli.id || null, S(setor) || null, resp ? U[resp] : null, status, ultEnt ? naoLidas : 0, inicio, fim, ultEnt && !resp ? new Date(agora - fim * 60000) : null]);
    for (const [k, [autor, texto]] of msgs.entries()) {
      await q(`INSERT INTO wa_mensagens (conta_id, conversa_id, direcao, autor, usuario_id, texto, criado_em) VALUES ($1,$2,$3,$4,$5,$6, now() - $7::int * interval '1 minute')`,
        [conta, conv.id, autor === 'contato' ? 'entrada' : 'saida', autor, autor === 'contato' ? null : U[resp || 'camila'], texto, inicio - k * 6]);
    }
  }
});

await bloco('chat', async () => {
  for (const [quem, texto] of [['camila', 'Bom dia! Audiência do Marcos confirmada para as 16h.'], ['lucas', 'Obrigado, Camila. Já estou com a pasta.'], ['marina', 'Beatriz, separa os documentos do inventário até quinta, por favor.'], ['camila', 'Chegou contato novo pelo WhatsApp sobre rescisão trabalhista.'], ['lucas', 'Pode passar para mim.']]) {
    await api(quem, 'POST', '/api/chat/salas/escritorio/mensagens', { texto });
  }
});

await bloco('documentos', async () => {
  for (const [titulo, n, assinado] of [['Procuração assinada', 0, true], ['Contrato de honorários', 1, true], ['Extratos bancários', 0, false], ['Carteira de trabalho', 3, false], ['Certidão de óbito', 7, false], ['Contrato social', 9, true], ['Laudo médico', 5, false], ['Comprovante de residência', 4, false]]) {
    const p = P.find((x) => x.cli === C[n].id);
    await api('marina', 'POST', '/api/documentos', { titulo, nome_arquivo: `${titulo.normalize('NFD').replace(/[^\w ]/g, '').replace(/ /g, '-').toLowerCase()}.pdf`, conteudo_base64: pdf(titulo), cliente_id: C[n].id, processo_id: p?.id, assinado });
  }
});

await bloco('peças', async () => {
  for (const [modelo, n, titulo, situacao] of [['padrao:inicial', 2, 'Inicial de execução', 'protocolada'], ['padrao:contestacao', 3, 'Contestação trabalhista', 'revisao'], ['padrao:replica', 0, 'Réplica à contestação bancária', 'rascunho'], ['padrao:procuracao', 1, 'Procuração', 'pronta'], ['padrao:apelacao', 4, 'Apelação', 'rascunho']]) {
    const { peca } = await api('marina', 'POST', '/api/pecas', { modelo, titulo, processo_id: P[n].id, cliente_id: P[n].cli });
    await q(`UPDATE pecas SET situacao = $2, atualizado_em = now() - $3::int * interval '1 day' WHERE id = $1`, [peca.id, situacao, n]);
  }
});

await bloco('acervo', async () => {
  for (const [titulo, tipo, n, texto] of [
    ['Exemplo: horas extras sem controle de ponto', 'sentenca', 3, 'Decisão fictícia para demonstração. A ausência dos controles de jornada gera presunção relativa da jornada indicada na inicial. Pedido de horas extras julgado procedente em parte, com reflexos em férias, décimo terceiro e FGTS.'],
    ['Exemplo: revisão de juros em contrato bancário', 'acordao', 0, 'Decisão fictícia para demonstração. Juros remuneratórios muito acima da média de mercado autorizam a revisão do contrato, com devolução simples dos valores pagos a mais. Recurso provido em parte.'],
    ['Exemplo: alimentos e mudança de renda', 'sentenca', 1, 'Decisão fictícia para demonstração. Comprovada a alteração da capacidade financeira, os alimentos são ajustados ao binômio necessidade e possibilidade. Pedido julgado procedente.'],
    ['Exemplo: benefício por incapacidade', 'acordao', 5, 'Decisão fictícia para demonstração. Laudo pericial que aponta incapacidade temporária garante o restabelecimento do benefício desde a cessação indevida.'],
  ]) await api('marina', 'POST', '/api/acervo', { titulo, tipo, texto, numero_cnj: P[n].numero_cnj, data: dia(-40 - n * 30) });
});

await bloco('intimações', async () => {
  const oab = {};
  // consulta marcada para 2099: a demo nunca consulta o DJEN com OAB fictícia
  for (const [k, num] of [['marina', '123456'], ['lucas', '234567']]) {
    oab[k] = (await um(`INSERT INTO oabs_monitoradas (conta_id, usuario_id, numero, uf, consultado_em, proxima_consulta) VALUES ($1,$2,$3,'SP', now(), '2099-01-01') RETURNING id`, [conta, U[k], num])).id;
  }
  for (let i = 0; i < 9; i++) {
    const p = P[i], d = -Math.floor(i / 2);
    await q(`INSERT INTO intimacoes (conta_id, djen_id, processo_id, oab_id, numero_limpo, numero_cnj, sigla_tribunal, tipo_comunicacao, nome_orgao, nome_classe, data_disponibilizacao, data_publicacao, texto, lida_em)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'Intimação',$8,$9,$10,$10,$11,$12)`, [conta, 900000 + i, p.id, p.resp === U.lucas ? oab.lucas : oab.marina, p.numero_limpo, p.numero_cnj, p.tribunal.toUpperCase(), p.orgao, p.classe, dia(d),
      'Comunicação fictícia de demonstração. Fica a parte intimada para se manifestar sobre os documentos juntados, no prazo de 15 (quinze) dias úteis.', i < 3 ? null : new Date()]);
  }
});

await bloco('cargos', async () => {
  for (const [nome, papel_base, cor] of [['Recepcionista', 'secretaria', '#2563eb'], ['Advogado associado', 'advogado', '#059669'], ['Estagiário de Direito', 'estagiario', '#d97706']]) {
    await api('marina', 'POST', '/api/cargos', { nome, papel_base, cor });
  }
});

await bloco('acabamento', async () => {
  const nomes = ['Custas', 'Cópias', 'Deslocamento', 'Diligência', 'Perícia', 'Correios'];
  const tipos = [];
  for (const [i, nome] of nomes.entries()) {
    const t = await um('SELECT id FROM tipos_despesa WHERE conta_id = $1 AND nome ILIKE $2', [conta, `${nome}%`])
      || await um('INSERT INTO tipos_despesa (conta_id, nome, ordem) VALUES ($1,$2,$3) RETURNING id', [conta, nome, i + 1]);
    tipos.push(t.id);
  }
  for (const [i, d] of (await q('SELECT id FROM despesas WHERE conta_id = $1 ORDER BY id', [conta])).entries()) await q('UPDATE despesas SET tipo_despesa_id = $2 WHERE id = $1', [d.id, tipos[i % 6]]);
  await q(`UPDATE intimacoes SET tipo_documento = 'Despacho' WHERE conta_id = $1`, [conta]);
  await q(`UPDATE documentos_arquivos SET criado_em = now() - (id * 6) * interval '1 day' WHERE conta_id = $1`, [conta]);
});

await bloco('faturas', async () => {
  const casos = await q(`SELECT caso_id id FROM apontamentos WHERE conta_id = $1 AND situacao = 'aprovado' GROUP BY 1 ORDER BY sum(minutos) DESC, 1 LIMIT 3`, [conta]);
  for (const [i, c] of casos.entries()) {
    await api('marina', 'PUT', `/api/casos/${c.id}/cobranca`, { regime: 'por_hora' });
    await api('marina', 'POST', '/api/faturas', { caso_id: c.id, de: dia(-90), ate: dia(0), vencimento: dia(10 + i * 5) });
  }
});

// certidão fictícia nas intimações (o DJEN não tem certidão de comunicação inventada)
await bloco('certidões', async () => {
  const doc = Buffer.from(pdf('Certidao de publicacao'), 'base64');
  await q(`UPDATE intimacoes SET certidao = $2, certidao_mime = 'application/pdf', certidao_sha256 = encode(sha256($2), 'hex'),
    certidao_bytes = $3, certidao_baixada_em = now() WHERE conta_id = $1`, [conta, doc, doc.length]);
});

// WhatsApp de exemplo "conectado" (simulador: nada é enviado de verdade)
await bloco('WhatsApp', async () => {
  await api('marina', 'POST', '/api/whatsapp/qr/iniciar', {});
  await new Promise((r) => setTimeout(r, 4000));
  const { conectado } = await api('marina', 'POST', '/api/whatsapp/qr/consultar', {});
  if (!conectado) throw new Error('o simulador não conectou');
});

await db.end();
console.log(falhas.length ? `Falhas:\n  ${falhas.join('\n  ')}` : 'Demonstração completa.');
if (falhas.length) process.exitCode = 1;
