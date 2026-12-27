// Relatórios: prazos, produtividade, publicações, carteira e dinheiro — com filtros e exportação em CSV, Excel (.xlsx) e PDF.
import { useEffect, useState } from 'react';
import { AlertTriangle, Briefcase, CalendarClock, Clock, Download, FileSpreadsheet, FileText, MailOpen, ShieldCheck, TrendingUp, UserPlus, Users, Wallet } from 'lucide-react';
import { ErroApi, type SessaoRito } from '../lib/api';
import { relatoriosApi, type Relatorios } from '../lib/api-relatorios';
import { PainelAcordosView, PainelContingenciasView, RelatoriosExternosView } from '../components/RelatoriosFase4';
import { hojeIso } from '../lib/format';
import {
  baixarCsv, dataBr, GraficoHastes, Grupo, horasMin, Kpi, Legenda, Pagina, Pilula, Ranking, reais, rotuloMes, Tabela, Topo, Vazio,
} from '../ui/kit';

type Periodo = '3' | '6' | '12';
const inicio = (meses: number) => {
  const d = new Date(`${hojeIso().slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - (meses - 1));
  return d.toISOString().slice(0, 10);
};
const ORIGEM: Record<string, string> = { site: 'Site', whatsapp: 'WhatsApp', indicacao: 'Indicação', outro: 'Outro', meta_ads: 'Anúncio (Meta)', instagram: 'Instagram' };
const csvBtn = (onClick: () => void) => (
  <button type="button" className="sl-btn-claro sl-btn-mini" onClick={onClick}><Download className="w-3.5 h-3.5" /> CSV</button>
);
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '—');
const rotuloSemana = (iso: string) => {
  const [, m, d] = iso.split('-');
  return m && d ? `${d}/${m}` : iso;
};

export function PaginaRelatorios(_: { sessao: SessaoRito }) {
  const [abaRel, setAbaRel] = useState<'gerenciais' | 'contingencias' | 'acordos' | 'externos'>('gerenciais');
  const [periodo, setPeriodo] = useState<Periodo>('6');
  const [responsavelId, setResponsavelId] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [area, setArea] = useState('');
  const [r, setR] = useState<Relatorios | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const de = inicio(Number(periodo));

  useEffect(() => {
    let vivo = true;
    relatoriosApi.relatorios(de, undefined, {
      responsavel_id: responsavelId || undefined,
      cliente_id: clienteId || undefined,
      area: area || undefined,
    })
      .then((d) => { if (vivo) { setR(d); setErro(null); } })
      .catch((e) => { if (vivo) setErro(e instanceof ErroApi ? e.message : 'Não foi possível carregar os relatórios.'); });
    return () => { vivo = false; };
  }, [de, responsavelId, clienteId, area]);

  const mesAtual = rotuloMes(hojeIso().slice(0, 7));
  const sufixo = `${r?.periodo.de || ''}_${r?.periodo.ate || ''}`;
  const totalHoras = r?.produtividade?.por_pessoa.reduce((s, p) => s + p.minutos, 0) || 0;
  const entradas = r?.financeiro?.entradas_por_mes.reduce((s, m) => s + m.valor, 0) || 0;
  const saidas = r?.financeiro?.saidas_por_mes.reduce((s, m) => s + m.valor, 0) || 0;
  const leads = r?.clientes.leads_por_origem || [];
  const totLeads = leads.reduce((s, l) => s + l.total, 0);
  const convLeads = leads.reduce((s, l) => s + l.convertidos, 0);

  const filtrosExport = {
    de,
    responsavel_id: responsavelId || undefined,
    cliente_id: clienteId || undefined,
    area: area || undefined,
  };

  return (
    <Pagina>
      <Topo
        lado={<span className="k-suave text-[14px]">{r ? `${dataBr(r.periodo.de)} a ${dataBr(r.periodo.ate)}` : 'carregando…'}</span>}
        titulo="Relatórios"
        sub="Indicadores gerenciais de prazos, publicações, equipe, carteira e financeiro."
        acoes={
          abaRel === 'gerenciais' ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="sl-segmento">
                {(['3', '6', '12'] as Periodo[]).map((p) => (
                  <button key={p} type="button" data-ativo={periodo === p} onClick={() => setPeriodo(p)}>{p} meses</button>
                ))}
              </div>
              <a
                href={relatoriosApi.exportarUrl('xlsx', filtrosExport)}
                className="sl-btn-claro sl-btn-mini"
                download
              >
                <FileSpreadsheet className="w-3.5 h-3.5" /> Excel (.xlsx)
              </a>
              <a
                href={relatoriosApi.exportarUrl('pdf', filtrosExport)}
                className="sl-btn-escuro sl-btn-mini"
                download
              >
                <FileText className="w-3.5 h-3.5" /> PDF
              </a>
            </div>
          ) : undefined
        }
      />

      <div className="inline-flex flex-wrap rounded-full border border-black/[0.07] bg-white p-1 text-xs font-medium">
        {([
          ['gerenciais', 'Indicadores gerenciais'],
          ['contingencias', 'Contingências (CPC 25)'],
          ['acordos', 'Acordos'],
          ['externos', 'Relatórios externos'],
        ] as const).map(([id, rotulo]) => (
          <button
            key={id}
            type="button"
            onClick={() => setAbaRel(id)}
            className={`rounded-full px-3.5 py-1.5 transition cursor-pointer ${abaRel === id ? 'bg-[#1c2026] text-white' : 'text-neutral-600 hover:text-[#1c2026]'}`}
          >
            {rotulo}
          </button>
        ))}
      </div>

      {abaRel === 'contingencias' && <PainelContingenciasView />}
      {abaRel === 'acordos' && <PainelAcordosView />}
      {abaRel === 'externos' && <RelatoriosExternosView />}

      {abaRel === 'gerenciais' && <>

      {r?.filtros_opcoes && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-black/[0.06] bg-white px-4 py-3">
          <span className="text-xs font-medium text-neutral-500 mr-1">Filtros:</span>
          <select
            aria-label="Filtrar por responsável"
            value={responsavelId}
            onChange={(e) => setResponsavelId(e.target.value)}
            className="rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs"
          >
            <option value="">Todos os responsáveis</option>
            {r.filtros_opcoes.responsaveis.map((u) => (
              <option key={u.id} value={String(u.id)}>{u.nome}</option>
            ))}
          </select>
          <select
            aria-label="Filtrar por cliente"
            value={clienteId}
            onChange={(e) => setClienteId(e.target.value)}
            className="rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs max-w-[220px]"
          >
            <option value="">Todos os clientes</option>
            {r.filtros_opcoes.clientes.map((c) => (
              <option key={c.id} value={String(c.id)}>{c.nome}</option>
            ))}
          </select>
          <select
            aria-label="Filtrar por área"
            value={area}
            onChange={(e) => setArea(e.target.value)}
            className="rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs"
          >
            <option value="">Todas as áreas</option>
            {r.filtros_opcoes.areas.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          {(responsavelId || clienteId || area) && (
            <button
              type="button"
              onClick={() => { setResponsavelId(''); setClienteId(''); setArea(''); }}
              className="text-xs font-medium text-neutral-600 hover:text-black underline ml-1 cursor-pointer"
            >
              Limpar filtros
            </button>
          )}
        </div>
      )}

      {erro && <div className="k-aviso" data-tom="urgente"><AlertTriangle className="w-4 h-4 mt-0.5" />{erro}</div>}

      <div className="k-grade k-g4">
        {r?.prazos ? (
          <Kpi escuro icone={CalendarClock} rotulo="Cumpridos no prazo fatal" valor={r.prazos.taxa_no_prazo == null ? '—' : `${r.prazos.taxa_no_prazo.toLocaleString('pt-BR')}%`}
            nota={`${r.prazos.cumpridos} cumpridos · ${r.prazos.perdidos} perdidos`} />
        ) : <Kpi escuro icone={Users} rotulo="Clientes ativos" valor={r?.clientes.ativos ?? '—'} nota={`${r?.clientes.todos ?? 0} no total`} />}
        <Kpi icone={ShieldCheck} rotulo="Cumpridos no prazo interno" valor={r?.prazos?.taxa_prazo_interno == null ? '—' : `${r.prazos.taxa_prazo_interno.toLocaleString('pt-BR')}%`}
          nota={r?.prazos ? `${r.prazos.no_prazo_interno ?? 0}/${r.prazos.total_com_prazo_interno ?? 0} com meta interna` : 'sem acesso ao jurídico'}
          tom={r?.prazos?.taxa_prazo_interno != null && r.prazos.taxa_prazo_interno >= 80 ? 'ok' : undefined} />
        <Kpi icone={AlertTriangle} rotulo="Fila revisão / sem conferência" valor={r?.prazos ? `${r.prazos.aguardando_revisao ?? 0} / ${r.prazos.sem_conferencia ?? 0}` : '—'}
          tom={r?.prazos?.atrasados ? 'urgente' : 'ok'}
          nota={r?.prazos ? `${r.prazos.atrasados} atrasados · ${r.prazos.abertos} abertos` : 'sem acesso ao jurídico'} />
        <Kpi icone={MailOpen} rotulo="Publicações não tratadas" valor={r?.publicacoes ? r.publicacoes.nao_tratadas : '—'}
          tom={r?.publicacoes?.nao_tratadas ? 'urgente' : 'ok'}
          nota={r?.publicacoes ? `${r.publicacoes.tratadas} tratadas · ${r.publicacoes.ciencia_simples} ciência` : 'sem acesso ao jurídico'} />
      </div>

      {r?.prazos && (
        <div className="k-grade k-g4">
          <Kpi icone={Clock} rotulo="Horas lançadas" valor={r?.produtividade ? horasMin(totalHoras) : '—'}
            nota={r?.produtividade ? `${r.produtividade.por_pessoa.length} pessoa${r.produtividade.por_pessoa.length === 1 ? '' : 's'}` : 'só para quem fatura'} />
          <Kpi icone={Wallet} rotulo="Recebido no período" valor={r?.financeiro ? reais(entradas, true) : '—'}
            nota={r?.financeiro ? `${reais(saidas, true)} em despesas` : 'só para quem fatura'} tom={r?.financeiro ? 'ok' : undefined} />
          <Kpi icone={Briefcase} rotulo="Processos ativos" valor={r.processos?.ativos ?? 0} nota={`${r.processos?.total ?? 0} cadastrados`} />
          <Kpi icone={Users} rotulo="Clientes ativos" valor={r.clientes.ativos} nota={`${r.clientes.todos} no total`} />
        </div>
      )}

      {r?.publicacoes && (
        <div className="k-grade k-g-2-1">
          <Grupo cartao icone={MailOpen} titulo="Publicações por semana" extra={<Legenda series={[{ nome: 'Recebidas' }, { nome: 'Tratadas', tom: '2' }]} />}>
            <GraficoHastes
              series={[{ nome: 'Recebidas' }, { nome: 'Tratadas', tom: '2' }]}
              atual={r.publicacoes.por_semana.length ? rotuloSemana(r.publicacoes.por_semana[r.publicacoes.por_semana.length - 1].semana) : ''}
              dados={r.publicacoes.por_semana.map((s) => ({ rotulo: rotuloSemana(s.semana), valores: [s.recebidas, s.tratadas] }))}
            />
          </Grupo>
          <Grupo cartao icone={MailOpen} titulo="Tratamento de publicações" destaque={<>{r.publicacoes.no_periodo}<small>no período</small></>}>
            <Ranking itens={[
              { nome: 'Não tratadas (fila)', valor: r.publicacoes.nao_tratadas },
              { nome: 'Tratadas com atividades', valor: r.publicacoes.tratadas },
              { nome: 'Ciência simples', valor: r.publicacoes.ciencia_simples },
            ]} />
          </Grupo>
        </div>
      )}

      {r?.prazos && (
        <div className="k-grade k-g-2-1">
          <Grupo cartao icone={CalendarClock} titulo="Prazos por mês" extra={<Legenda series={[{ nome: 'Cumpridos' }, { nome: 'Perdidos ou atrasados', tom: 'urgente' }]} />}>
            <GraficoHastes series={[{ nome: 'Cumpridos' }, { nome: 'Perdidos', tom: 'urgente' }]} atual={mesAtual}
              dados={r.prazos.por_mes.map((m) => ({ rotulo: rotuloMes(m.mes), valores: [m.cumpridos, m.perdidos] }))} />
          </Grupo>
          <Grupo cartao icone={Briefcase} titulo="Processos por tribunal" destaque={<>{r.processos?.ativos ?? 0}<small>ativos</small></>}>
            <Ranking itens={(r.processos?.por_tribunal || []).map((p) => ({ nome: p.tribunal, valor: p.total, nota: `${p.ativos} ativos` }))} />
          </Grupo>
        </div>
      )}

      {r?.prazos && (
        <Grupo cartao icone={Users} titulo="Prazos por responsável" extra={csvBtn(() => baixarCsv(`prazos-por-responsavel_${sufixo}.csv`,
          ['Responsável', 'Cumpridos', 'Em aberto', 'Atrasados', 'Perdidos', 'Aguardando revisão'],
          r.prazos!.por_pessoa.map((p) => [p.nome, p.cumpridos, p.abertos, p.atrasados, p.perdidos, p.aguardando_revisao ?? 0])))}>
          <Tabela
            linhas={r.prazos.por_pessoa}
            chave={(p) => p.nome}
            rotulo="pessoas"
            vazio={<Vazio icone={CalendarClock} titulo="Sem prazos no período" />}
            colunas={[
              { id: 'nome', titulo: 'Responsável', celula: (p) => <b className="font-medium">{p.nome}</b> },
              { id: 'cump', titulo: 'Cumpridos', classe: 'k-num', celula: (p) => p.cumpridos },
              { id: 'ab', titulo: 'Em aberto', classe: 'k-num', celula: (p) => p.abertos },
              { id: 'rev', titulo: 'Revisão', classe: 'k-num', celula: (p) => p.aguardando_revisao ?? 0 },
              { id: 'atr', titulo: 'Atrasados', classe: 'k-num', celula: (p) => (p.atrasados ? <span className="k-texto-urgente">{p.atrasados}</span> : 0) },
              { id: 'perd', titulo: 'Perdidos', classe: 'k-num', celula: (p) => (p.perdidos ? <span className="k-texto-urgente">{p.perdidos}</span> : 0) },
              { id: 'sit', titulo: '', classe: 'k-acao', celula: (p) => (p.atrasados ? <Pilula tom="urgente">Atenção</Pilula> : <Pilula tom="ok">Em dia</Pilula>) },
            ]}
          />
        </Grupo>
      )}

      {r?.produtividade && (
        <div className="k-grade k-g-2-1">
          <Grupo cartao icone={Clock} titulo="Horas por pessoa" extra={csvBtn(() => baixarCsv(`horas-por-pessoa_${sufixo}.csv`,
            ['Pessoa', 'Horas', 'Faturáveis', 'Aprovadas'],
            r.produtividade!.por_pessoa.map((p) => [p.nome, (p.minutos / 60).toFixed(2).replace('.', ','), (p.faturaveis / 60).toFixed(2).replace('.', ','), (p.aprovados / 60).toFixed(2).replace('.', ',')])))}>
            <Tabela
              linhas={r.produtividade.por_pessoa}
              chave={(p) => p.nome}
              rotulo="pessoas"
              vazio={<Vazio icone={Clock} titulo="Nenhuma hora lançada no período" />}
              colunas={[
                { id: 'nome', titulo: 'Pessoa', celula: (p) => <b className="font-medium">{p.nome}</b> },
                { id: 'h', titulo: 'Horas', classe: 'k-num', celula: (p) => horasMin(p.minutos) },
                { id: 'f', titulo: 'Faturáveis', classe: 'k-num', celula: (p) => `${horasMin(p.faturaveis)} · ${pct(p.faturaveis, p.minutos)}` },
                { id: 'a', titulo: 'Aprovadas', classe: 'k-num', celula: (p) => horasMin(p.aprovados) },
              ]}
            />
          </Grupo>
          <Grupo cartao icone={TrendingUp} titulo="Horas por mês" destaque={horasMin(totalHoras)}>
            <GraficoHastes series={[{ nome: 'Horas' }]} atual={mesAtual} formatar={horasMin}
              dados={r.produtividade.por_mes.map((m) => ({ rotulo: rotuloMes(m.mes), valores: [m.valor] }))} />
          </Grupo>
        </div>
      )}

      {r?.financeiro && (
        <div className="k-grade k-g-2-1">
          <Grupo cartao icone={Wallet} titulo="Recebido e gasto por mês" destaque={<>{reais(entradas, true)}<small>recebido · {reais(saidas, true)} em despesas</small></>} extra={<>
            <Legenda series={[{ nome: 'Recebido' }, { nome: 'Despesas', tom: '2' }]} />
            {csvBtn(() => baixarCsv(`financeiro-por-mes_${sufixo}.csv`, ['Mês', 'Recebido (R$)', 'Despesas (R$)'],
              r.financeiro!.entradas_por_mes.map((m, i) => [m.mes, (m.valor / 100).toFixed(2).replace('.', ','), (r.financeiro!.saidas_por_mes[i].valor / 100).toFixed(2).replace('.', ',')])))}
          </>}>
            <GraficoHastes series={[{ nome: 'Recebido' }, { nome: 'Despesas', tom: '2' }]} atual={mesAtual} formatar={(n) => reais(n)}
              dados={r.financeiro.entradas_por_mes.map((m, i) => ({ rotulo: rotuloMes(m.mes), valores: [m.valor, r.financeiro!.saidas_por_mes[i].valor] }))} />
          </Grupo>
          <Grupo cartao icone={Users} titulo="Quem mais pagou" destaque={reais(r.financeiro.receita_por_cliente.reduce((t, c) => t + c.total, 0), true)}>
            <Ranking itens={r.financeiro.receita_por_cliente.map((c) => ({ nome: c.nome, valor: c.total }))} formatar={(n) => reais(n, true)} />
          </Grupo>
        </div>
      )}

      <div className="k-grade k-g2">
        <Grupo cartao icone={Users} titulo="Clientes novos por mês" destaque={<>{r?.clientes.ativos ?? 0}<small>ativos</small></>}>
          {r ? (
            <GraficoHastes series={[{ nome: 'Novos clientes' }]} atual={mesAtual}
              dados={r.clientes.novos_por_mes.map((m) => ({ rotulo: rotuloMes(m.mes), valores: [m.valor] }))} />
          ) : <div className="k-grafico"><div className="k-vazio">Carregando…</div></div>}
        </Grupo>
        <Grupo cartao icone={UserPlus} titulo="Contatos por origem" destaque={<>{totLeads}<small>{convLeads} viraram cliente</small></>}>
          <Ranking itens={leads.map((l) => ({ nome: ORIGEM[l.origem] || l.origem, valor: l.total, nota: `${l.convertidos} convertidos` }))} />
        </Grupo>
      </div>
      </>}
    </Pagina>
  );
}
