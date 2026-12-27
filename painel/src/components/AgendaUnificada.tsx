import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  Gavel,
  RefreshCw,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { ErroApi, type Cliente, type MembroEquipe } from '../lib/api';
import {
  agendaInteligenteApi,
  type AgendaConexao,
  type CategoriaAgendaUnificada,
  type ItemAgendaUnificada,
} from '../lib/api-agenda';
import { formatarDataCurta, hojeIso, somarDiasIso } from '../lib/format';

type ModoVisao = 'dia' | 'semana' | 'mes';

const ROTULO_CAT: Record<CategoriaAgendaUnificada, string> = {
  audiencia: 'Audiência',
  compromisso: 'Compromisso',
  prazo_fatal: 'Prazo fatal',
  prazo_interno: 'Prazo interno',
  tarefa: 'Tarefa',
};

const ESTILO_CAT: Record<CategoriaAgendaUnificada, { badge: string; borda: string; ponto: string }> = {
  audiencia: {
    badge: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    borda: 'border-l-4 border-l-indigo-600',
    ponto: 'bg-indigo-600',
  },
  compromisso: {
    badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    borda: 'border-l-4 border-l-emerald-600',
    ponto: 'bg-emerald-600',
  },
  prazo_fatal: {
    badge: 'bg-rose-50 text-rose-800 border-rose-200',
    borda: 'border-l-4 border-l-rose-600',
    ponto: 'bg-rose-600',
  },
  prazo_interno: {
    badge: 'bg-amber-50 text-amber-800 border-amber-200',
    borda: 'border-l-4 border-l-amber-500',
    ponto: 'bg-amber-500',
  },
  tarefa: {
    badge: 'bg-slate-100 text-slate-800 border-slate-300',
    borda: 'border-l-4 border-l-slate-500',
    ponto: 'bg-slate-500',
  },
};

const DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MESES_PT = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

function inicioDoMes(iso: string) {
  return `${iso.slice(0, 7)}-01`;
}
function somarMeses(iso: string, delta: number) {
  const [y, m] = iso.slice(0, 7).split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 10);
}

export function AgendaUnificadaView({
  equipe,
  clientes,
  onAbrirConexoes,
}: {
  equipe: MembroEquipe[];
  clientes: Cliente[];
  onAbrirConexoes: () => void;
}) {
  const hoje = hojeIso();
  const [visao, setVisao] = useState<ModoVisao>('semana');
  const [dataRef, setDataRef] = useState(hoje);
  const [responsavelId, setResponsavelId] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [categoria, setCategoria] = useState<'' | CategoriaAgendaUnificada>('');
  const [incluirConcluidos, setIncluirConcluidos] = useState(false);
  const [itens, setItens] = useState<ItemAgendaUnificada[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [selecionado, setSelecionado] = useState<ItemAgendaUnificada | null>(null);

  const intervalo = useMemo(() => {
    if (visao === 'dia') return { de: dataRef, ate: dataRef };
    if (visao === 'semana') {
      const dt = new Date(`${dataRef}T12:00:00Z`);
      const ini = somarDiasIso(dataRef, -dt.getUTCDay());
      return { de: ini, ate: somarDiasIso(ini, 6) };
    }
    const iniMes = inicioDoMes(dataRef);
    const dtIni = new Date(`${iniMes}T12:00:00Z`);
    const gradeIni = somarDiasIso(iniMes, -dtIni.getUTCDay());
    return { de: gradeIni, ate: somarDiasIso(gradeIni, 41), mesAtual: dataRef.slice(0, 7) };
  }, [visao, dataRef]);

  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    agendaInteligenteApi.unificada({
      de: intervalo.de,
      ate: intervalo.ate,
      responsavel_id: responsavelId ? Number(responsavelId) : undefined,
      cliente_id: clienteId ? Number(clienteId) : undefined,
      incluir_concluidos: incluirConcluidos,
    })
      .then((r) => { if (vivo) { setItens(r.itens); setErro(null); } })
      .catch((e) => { if (vivo) setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar a agenda unificada.'); })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, [intervalo.de, intervalo.ate, responsavelId, clienteId, incluirConcluidos]);

  const filtrados = useMemo(
    () => (categoria ? itens.filter((i) => i.categoria === categoria) : itens),
    [itens, categoria],
  );

  const porDia = useMemo(() => {
    const mapa = new Map<string, ItemAgendaUnificada[]>();
    for (const it of filtrados) {
      const arr = mapa.get(it.data) || [];
      arr.push(it);
      mapa.set(it.data, arr);
    }
    return mapa;
  }, [filtrados]);

  const diasGrade = useMemo(() => {
    const out: string[] = [];
    let cur = intervalo.de;
    while (cur <= intervalo.ate && out.length < 42) {
      out.push(cur);
      cur = somarDiasIso(cur, 1);
    }
    return out;
  }, [intervalo.de, intervalo.ate]);

  const navegar = (dir: -1 | 1) => {
    if (visao === 'dia') setDataRef(somarDiasIso(dataRef, dir));
    else if (visao === 'semana') setDataRef(somarDiasIso(dataRef, dir * 7));
    else setDataRef(somarMeses(dataRef, dir));
  };

  const tituloPeriodo = useMemo(() => {
    if (visao === 'dia') return formatarDataCurta(dataRef);
    if (visao === 'semana') return `${formatarDataCurta(intervalo.de)} – ${formatarDataCurta(intervalo.ate)}`;
    const [y, m] = dataRef.split('-').map(Number);
    return `${MESES_PT[(m || 1) - 1]} de ${y}`;
  }, [visao, dataRef, intervalo.de, intervalo.ate]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/[0.06] bg-white p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="sl-segmento">
            {(['dia', 'semana', 'mes'] as ModoVisao[]).map((v) => (
              <button key={v} type="button" data-ativo={visao === v} onClick={() => setVisao(v)}>
                {v === 'dia' ? 'Dia' : v === 'semana' ? 'Semana' : 'Mês'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 ml-1">
            <button type="button" onClick={() => navegar(-1)} aria-label="Anterior" className="p-1.5 rounded-full border border-black/10 hover:bg-neutral-50 cursor-pointer">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => setDataRef(hoje)} className="px-3 py-1 rounded-full border border-black/10 text-xs font-medium hover:bg-neutral-50 cursor-pointer">
              Hoje
            </button>
            <button type="button" onClick={() => navegar(1)} aria-label="Próximo" className="p-1.5 rounded-full border border-black/10 hover:bg-neutral-50 cursor-pointer">
              <ChevronRight className="w-4 h-4" />
            </button>
            <span className="text-sm font-semibold text-[#1c2026] ml-2">{tituloPeriodo}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onAbrirConexoes}
          className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-[#faf9f7] hover:border-[#1c2026] px-3.5 py-1.5 text-xs font-medium text-[#1c2026] cursor-pointer"
        >
          <CalendarIcon className="w-3.5 h-3.5" /> Google / Outlook
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-black/[0.06] bg-white px-4 py-3">
        <select
          aria-label="Filtrar por responsável"
          value={responsavelId}
          onChange={(e) => setResponsavelId(e.target.value)}
          className="rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs"
        >
          <option value="">Todos os responsáveis</option>
          {equipe.map((m) => (
            <option key={m.id} value={String(m.id)}>{m.nome}</option>
          ))}
        </select>

        <select
          aria-label="Filtrar por cliente"
          value={clienteId}
          onChange={(e) => setClienteId(e.target.value)}
          className="rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs max-w-[200px]"
        >
          <option value="">Todos os clientes</option>
          {clientes.map((c) => (
            <option key={c.id} value={String(c.id)}>{c.nome}</option>
          ))}
        </select>

        <select
          aria-label="Filtrar por categoria"
          value={categoria}
          onChange={(e) => setCategoria(e.target.value as '' | CategoriaAgendaUnificada)}
          className="rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs"
        >
          <option value="">Todas as categorias</option>
          {(Object.keys(ROTULO_CAT) as CategoriaAgendaUnificada[]).map((k) => (
            <option key={k} value={k}>{ROTULO_CAT[k]}</option>
          ))}
        </select>

        <label className="inline-flex items-center gap-1.5 text-xs text-neutral-600 ml-1 cursor-pointer">
          <input type="checkbox" checked={incluirConcluidos} onChange={(e) => setIncluirConcluidos(e.target.checked)} />
          Mostrar concluídos/cancelados
        </label>

        <div className="flex flex-wrap items-center gap-2 ml-auto">
          {(Object.keys(ROTULO_CAT) as CategoriaAgendaUnificada[]).map((k) => (
            <span key={k} className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${ESTILO_CAT[k].badge}`}>
              <span className={`w-2 h-2 rounded-full ${ESTILO_CAT[k].ponto}`} />
              {ROTULO_CAT[k]}
            </span>
          ))}
        </div>
      </div>

      {erro && (
        <div className="flex items-start gap-2 rounded-2xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      {carregando ? (
        <div className="rounded-2xl border border-black/[0.06] bg-white p-8 text-center text-sm text-neutral-500">
          Carregando agenda unificada…
        </div>
      ) : visao === 'dia' ? (
        <div className="rounded-2xl border border-black/[0.06] bg-white p-4 space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-neutral-500 mb-2">
            {formatarDataCurta(dataRef)} · {(porDia.get(dataRef) || []).length} item(ns)
          </div>
          {(porDia.get(dataRef) || []).length === 0 ? (
            <p className="text-sm text-neutral-500 py-6 text-center">Nenhum compromisso, prazo ou tarefa neste dia.</p>
          ) : (
            (porDia.get(dataRef) || []).map((it) => (
              <button
                key={it.uid}
                type="button"
                onClick={() => setSelecionado(it)}
                className={`w-full text-left rounded-xl border border-black/10 bg-[#faf9f7] hover:bg-white p-3 transition cursor-pointer ${ESTILO_CAT[it.categoria].borda}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${ESTILO_CAT[it.categoria].badge}`}>
                      {ROTULO_CAT[it.categoria]}
                    </span>
                    <span className="font-medium text-sm text-[#1c2026] truncate">{it.titulo}</span>
                  </div>
                  <span className="text-xs text-neutral-500 shrink-0">
                    {it.dia_inteiro ? 'Dia todo' : new Date(it.inicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <div className="text-xs text-neutral-500 mt-1 flex flex-wrap gap-x-3">
                  {it.cliente_nome && <span>Cliente: {it.cliente_nome}</span>}
                  {it.numero_cnj && <span>Processo: {it.numero_cnj}</span>}
                  {it.responsavel_nome && <span>Resp.: {it.responsavel_nome}</span>}
                  {it.atrasado && <span className="text-rose-700 font-medium">Atrasado</span>}
                </div>
              </button>
            ))
          )}
        </div>
      ) : visao === 'semana' ? (
        <div className="grid grid-cols-1 md:grid-cols-7 gap-2">
          {diasGrade.map((dia, idx) => {
            const listaDia = porDia.get(dia) || [];
            const ehHoje = dia === hoje;
            return (
              <div key={dia} className={`rounded-2xl border p-2.5 min-h-[180px] flex flex-col gap-1.5 ${ehHoje ? 'border-[#1c2026] bg-white' : 'border-black/[0.06] bg-white/80'}`}>
                <div className="flex items-center justify-between pb-1 border-b border-black/[0.05]">
                  <span className="text-[11px] font-semibold text-neutral-500">{DIAS_CURTOS[idx % 7]}</span>
                  <span className={`text-xs font-semibold px-1.5 py-0.5 rounded-full ${ehHoje ? 'bg-[#1c2026] text-white' : 'text-[#1c2026]'}`}>
                    {dia.slice(8, 10)}/{dia.slice(5, 7)}
                  </span>
                </div>
                {listaDia.length === 0 ? (
                  <span className="text-[11px] text-neutral-400 py-2">Livre</span>
                ) : (
                  listaDia.map((it) => (
                    <button
                      key={it.uid}
                      type="button"
                      onClick={() => setSelecionado(it)}
                      className={`w-full text-left rounded-xl border border-black/10 bg-[#faf9f7] hover:bg-white p-2 text-xs transition cursor-pointer ${ESTILO_CAT[it.categoria].borda}`}
                    >
                      <div className="font-medium text-[#1c2026] line-clamp-2">{it.titulo}</div>
                      <div className="text-[10px] text-neutral-500 mt-0.5 flex items-center justify-between">
                        <span>{ROTULO_CAT[it.categoria]}</span>
                        {!it.dia_inteiro && <span>{new Date(it.inicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>}
                      </div>
                    </button>
                  ))
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-black/[0.06] bg-white p-3">
          <div className="grid grid-cols-7 gap-1 mb-1">
            {DIAS_CURTOS.map((d) => (
              <div key={d} className="text-center text-[11px] font-semibold text-neutral-500 py-1">{d}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {diasGrade.map((dia) => {
              const listaDia = porDia.get(dia) || [];
              const mesmoMes = dia.slice(0, 7) === dataRef.slice(0, 7);
              const ehHoje = dia === hoje;
              return (
                <div
                  key={dia}
                  className={`min-h-[96px] rounded-xl border p-1.5 flex flex-col gap-1 ${ehHoje ? 'border-[#1c2026] bg-neutral-50' : 'border-black/[0.06]'} ${mesmoMes ? 'bg-white' : 'bg-neutral-50/50 opacity-60'}`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`text-[11px] font-semibold ${ehHoje ? 'bg-[#1c2026] text-white px-1.5 rounded-full' : 'text-neutral-700'}`}>
                      {Number(dia.slice(8, 10))}
                    </span>
                    {listaDia.length > 0 && <span className="text-[10px] text-neutral-400">{listaDia.length}</span>}
                  </div>
                  {listaDia.slice(0, 3).map((it) => (
                    <button
                      key={it.uid}
                      type="button"
                      onClick={() => setSelecionado(it)}
                      className={`w-full text-left truncate rounded px-1.5 py-0.5 text-[10px] font-medium border cursor-pointer ${ESTILO_CAT[it.categoria].badge}`}
                      title={`${ROTULO_CAT[it.categoria]}: ${it.titulo}`}
                    >
                      {it.titulo}
                    </button>
                  ))}
                  {listaDia.length > 3 && (
                    <button type="button" onClick={() => { setDataRef(dia); setVisao('dia'); }} className="text-[10px] text-neutral-600 underline text-left cursor-pointer">
                      +{listaDia.length - 3} mais
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {selecionado && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-3">
            <div className="flex items-center justify-between">
              <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${ESTILO_CAT[selecionado.categoria].badge}`}>
                {selecionado.categoria === 'audiencia' ? <Gavel className="w-3.5 h-3.5" /> : selecionado.categoria === 'tarefa' ? <ClipboardList className="w-3.5 h-3.5" /> : <CalendarClock className="w-3.5 h-3.5" />}
                {ROTULO_CAT[selecionado.categoria]}
              </span>
              <button type="button" onClick={() => setSelecionado(null)} className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <h3 className="text-base font-semibold text-[#1c2026]">{selecionado.titulo}</h3>
            <div className="text-xs text-neutral-600 space-y-1.5 border-t border-black/[0.06] pt-3">
              <div><b>Data:</b> {formatarDataCurta(selecionado.data)}{!selecionado.dia_inteiro ? ` às ${new Date(selecionado.inicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}</div>
              {selecionado.cliente_nome && <div><b>Cliente:</b> {selecionado.cliente_nome}</div>}
              {selecionado.numero_cnj && <div><b>Processo:</b> {selecionado.numero_cnj}</div>}
              {selecionado.responsavel_nome && <div><b>Responsável:</b> {selecionado.responsavel_nome}</div>}
              {selecionado.local && <div><b>Local / Link:</b> {selecionado.local}</div>}
              <div><b>Situação:</b> {selecionado.situacao}{selecionado.atrasado ? ' (atrasado)' : ''}</div>
              {selecionado.sigiloso && <div className="text-amber-800"><b>Sigilo:</b> processo marcado como sigiloso.</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ModalConexoesAgenda({ onFechar }: { onFechar: () => void }) {
  const [conexoes, setConexoes] = useState<AgendaConexao[]>([]);
  const [provedor, setProvedor] = useState<'google' | 'outlook'>('google');
  const [emailExterno, setEmailExterno] = useState('');
  const [fuso, setFuso] = useState('America/Sao_Paulo');
  const [ocultarSigilo, setOcultarSigilo] = useState(true);
  const [incluirPrazos, setIncluirPrazos] = useState(true);
  const [incluirAudiencias, setIncluirAudiencias] = useState(true);
  const [incluirTarefas, setIncluirTarefas] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [copiadoId, setCopiadoId] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = async () => {
    setCarregando(true);
    try {
      const r = await agendaInteligenteApi.conexoes();
      setConexoes(r.conexoes);
      setErro(null);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar integrações.');
    } finally {
      setCarregando(false);
    }
  };

  useEffect(() => { carregar(); }, []);

  const criar = async (e: React.FormEvent) => {
    e.preventDefault();
    setSalvando(true);
    setErro(null);
    setMsg(null);
    try {
      await agendaInteligenteApi.conectar({
        provedor,
        email_externo: emailExterno || undefined,
        fuso,
        ocultar_sigilo: ocultarSigilo,
        incluir_prazos: incluirPrazos,
        incluir_audiencias: incluirAudiencias,
        incluir_tarefas: incluirTarefas,
      });
      setEmailExterno('');
      setMsg('Integração criada. Copie o link iCal abaixo para assinar no Google Agenda ou Outlook.');
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Falha ao criar integração.');
    } finally {
      setSalvando(false);
    }
  };

  const sincronizar = async (id: number) => {
    setMsg(null);
    setErro(null);
    try {
      const r = await agendaInteligenteApi.sincronizar(id);
      setMsg(`Sincronização concluída (${r.sincronizados} evento(s) mapeado(s) sem duplicidade).`);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Falha ao sincronizar.');
    }
  };

  const remover = async (id: number) => {
    try {
      await agendaInteligenteApi.removerConexao(id);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Falha ao remover.');
    }
  };

  const copiarUrl = (c: AgendaConexao) => {
    const abs = `${window.location.origin}${c.ical_url}`;
    navigator.clipboard?.writeText(abs).catch(() => {});
    setCopiadoId(c.id);
    setTimeout(() => setCopiadoId(null), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-[#1c2026]">Integração Google Agenda e Outlook</h3>
          <button type="button" onClick={onFechar} className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex items-start gap-2.5 rounded-2xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
          <Shield className="w-4 h-4 mt-0.5 shrink-0" />
          <span>A sincronização externa é apenas espelho de apoio e <b>nunca substitui</b> o controle oficial de prazos dentro do Rito.</span>
        </div>

        {erro && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">{erro}</div>}
        {msg && <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-900">{msg}</div>}

        <form onSubmit={criar} className="rounded-2xl border border-black/10 bg-[#faf9f7] p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 mb-1">Provedor</label>
              <select value={provedor} onChange={(e) => setProvedor(e.target.value as 'google' | 'outlook')} className="w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs">
                <option value="google">Google Agenda</option>
                <option value="outlook">Outlook / Microsoft 365</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 mb-1">E-mail da agenda (opcional)</label>
              <input value={emailExterno} onChange={(e) => setEmailExterno(e.target.value)} placeholder="nome@escritorio.com" className="w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 mb-1">Fuso horário</label>
              <select value={fuso} onChange={(e) => setFuso(e.target.value)} className="w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs">
                <option value="America/Sao_Paulo">Brasília (America/Sao_Paulo)</option>
                <option value="America/Manaus">Manaus (America/Manaus)</option>
                <option value="America/Fortaleza">Fortaleza (America/Fortaleza)</option>
                <option value="America/Cuiaba">Cuiabá (America/Cuiaba)</option>
                <option value="UTC">UTC</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-neutral-700">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={ocultarSigilo} onChange={(e) => setOcultarSigilo(e.target.checked)} />
              Ocultar dados de processos sigilosos
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={incluirAudiencias} onChange={(e) => setIncluirAudiencias(e.target.checked)} />
              Audiências e compromissos
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={incluirPrazos} onChange={(e) => setIncluirPrazos(e.target.checked)} />
              Prazos fatais e internos
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={incluirTarefas} onChange={(e) => setIncluirTarefas(e.target.checked)} />
              Tarefas
            </label>
          </div>

          <button type="submit" disabled={salvando} className="rounded-full bg-[#1c2026] hover:bg-black text-white px-4 py-2 text-xs font-medium cursor-pointer disabled:opacity-50">
            {salvando ? 'Gerando conexão…' : 'Adicionar conexão'}
          </button>
        </form>

        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Conexões ativas</h4>
          {carregando ? (
            <p className="text-xs text-neutral-500">Carregando…</p>
          ) : conexoes.length === 0 ? (
            <p className="text-xs text-neutral-500">Nenhuma agenda externa conectada ainda.</p>
          ) : (
            conexoes.map((c) => (
              <div key={c.id} className="rounded-2xl border border-black/10 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-semibold text-[#1c2026]">{c.provedor === 'google' ? 'Google Agenda' : 'Outlook'}</span>
                    {c.email_externo && <span className="text-xs text-neutral-500 ml-2">{c.email_externo}</span>}
                    <div className="text-[11px] text-neutral-500">
                      Fuso: {c.fuso} · Sigilo: {c.ocultar_sigilo ? 'protegido' : 'visível'}
                      {c.ultima_sincronizacao && ` · Última sinc.: ${new Date(c.ultima_sincronizacao).toLocaleString('pt-BR')}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => copiarUrl(c)} className="inline-flex items-center gap-1 rounded-full border border-black/10 px-2.5 py-1 text-[11px] font-medium hover:bg-neutral-50 cursor-pointer">
                      {copiadoId === c.id ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3" />}
                      {copiadoId === c.id ? 'Copiado' : 'Link iCal'}
                    </button>
                    <button type="button" onClick={() => sincronizar(c.id)} className="inline-flex items-center gap-1 rounded-full border border-black/10 px-2.5 py-1 text-[11px] font-medium hover:bg-neutral-50 cursor-pointer">
                      <RefreshCw className="w-3 h-3" /> Sincronizar
                    </button>
                    <button type="button" onClick={() => remover(c.id)} aria-label="Remover" className="p-1.5 rounded-full hover:bg-red-50 text-red-700 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
