import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileCheck2, Handshake, Plus } from 'lucide-react';
import { ErroApi } from '../lib/api';
import {
  acordosApi,
  type AcordoObrigacao,
  type AcordoParcela,
  type AcordoProposta,
  type AcordoResumo,
  type StatusAcordo,
} from '../lib/api-fase4';
import { hojeIso } from '../lib/format';
import { dataBr } from '../ui/kit';

const reais = (centavos: number | null | undefined) =>
  `R$ ${(Number(centavos || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const paraCentavos = (txt: string) => {
  const limpo = txt.replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.');
  const n = Number(limpo);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
};

const ROTULO_STATUS: Record<StatusAcordo, string> = {
  em_negociacao: 'Em negociação',
  aguardando_aprovacao: 'Aguardando alçada',
  aprovado: 'Aprovado',
  em_cumprimento: 'Em cumprimento',
  cumprido: 'Cumprido',
  descumprido: 'Descumprido',
  cancelado: 'Cancelado',
};

export function SecaoAcordos({
  processoId,
  podeEditar,
  onAlterado,
}: {
  processoId: number;
  podeEditar: boolean;
  onAlterado?: () => void;
}) {
  const [acordos, setAcordos] = useState<AcordoResumo[]>([]);
  const [selecionado, setSelecionado] = useState<{
    acordo: AcordoResumo;
    propostas: AcordoProposta[];
    parcelas: AcordoParcela[];
    obrigacoes: AcordoObrigacao[];
  } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [novoAberto, setNovoAberto] = useState(false);

  // Novo acordo
  const [titulo, setTitulo] = useState('');
  const [parteContraria, setParteContraria] = useState('');
  const [valorProposto, setValorProposto] = useState('0,00');
  const [alcada, setAlcada] = useState('');
  const [encerrarProc, setEncerrarProc] = useState(true);

  // Proposta / parcela / obrigação
  const [propValor, setPropValor] = useState('0,00');
  const [propOrigem, setPropOrigem] = useState<'escritorio' | 'cliente' | 'parte_contraria'>('parte_contraria');
  const [propCond, setPropCond] = useState('');
  const [parcVenc, setParcVenc] = useState(hojeIso());
  const [parcValor, setParcValor] = useState('0,00');
  const [obrigDesc, setObrigDesc] = useState('');
  const [obrigPrazo, setObrigPrazo] = useState('');

  const carregar = useCallback(async () => {
    try {
      const r = await acordosApi.listar({ processo_id: processoId });
      setAcordos(r.acordos);
      if (r.acordos.length) {
        const alvo = selecionado?.acordo.id && r.acordos.some((a: AcordoResumo) => a.id === selecionado.acordo.id)
          ? selecionado.acordo.id
          : r.acordos[0].id;
        setSelecionado(await acordosApi.obter(alvo));
      } else {
        setSelecionado(null);
      }
      setErro(null);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar acordos.');
    }
  }, [processoId, selecionado?.acordo.id]);

  useEffect(() => { void carregar(); }, [processoId]);

  async function abrirDetalhes(id: number) {
    try {
      setSelecionado(await acordosApi.obter(id));
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao abrir acordo.');
    }
  }

  async function criarAcordo(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await acordosApi.criar({
        processo_id: processoId,
        titulo,
        parte_contraria: parteContraria || null,
        valor_proposto_centavos: paraCentavos(valorProposto),
        alcada_aprovacao_centavos: alcada.trim() ? paraCentavos(alcada) : null,
        encerrar_processo_ao_cumprir: encerrarProc,
      });
      setTitulo('');
      setParteContraria('');
      setNovoAberto(false);
      setAviso('Acordo criado.');
      await carregar();
      await abrirDetalhes(r.acordo.id);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao criar acordo.');
    }
  }

  async function registrarProposta(e: React.FormEvent) {
    e.preventDefault();
    if (!selecionado) return;
    try {
      await acordosApi.novaProposta(selecionado.acordo.id, {
        tipo: 'contraproposta',
        origem: propOrigem,
        valor_centavos: paraCentavos(propValor),
        condicoes: propCond || undefined,
      });
      setPropCond('');
      setAviso('Proposta registrada na negociação.');
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao registrar proposta.');
    }
  }

  async function aprovar(aprovarFlag: boolean) {
    if (!selecionado) return;
    try {
      await acordosApi.aprovar(selecionado.acordo.id, { aprovar: aprovarFlag });
      setAviso(aprovarFlag ? 'Acordo aprovado.' : 'Proposta rejeitada; retornou para negociação.');
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro na alçada.');
    }
  }

  async function adicionarParcela(e: React.FormEvent) {
    e.preventDefault();
    if (!selecionado) return;
    try {
      const proxNum = selecionado.parcelas.length + 1;
      await acordosApi.adicionarParcelas(selecionado.acordo.id, [{
        numero: proxNum,
        vencimento: parcVenc,
        valor_centavos: paraCentavos(parcValor),
      }]);
      setAviso(`Parcela #${proxNum} adicionada.`);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao adicionar parcela.');
    }
  }

  async function pagarParcela(parcelaId: number) {
    try {
      const r = await acordosApi.pagarParcela(parcelaId, {
        pago_em: hojeIso(),
        comprovante_nome: `Comprovante-${hojeIso()}.pdf`,
      });
      setAviso(r.acordo.status === 'cumprido' ? 'Parcela paga e acordo concluído!' : 'Parcela marcada como paga.');
      await carregar();
      onAlterado?.();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao registrar pagamento.');
    }
  }

  async function adicionarObrigacao(e: React.FormEvent) {
    e.preventDefault();
    if (!selecionado || !obrigDesc.trim()) return;
    try {
      await acordosApi.adicionarObrigacao(selecionado.acordo.id, {
        descricao: obrigDesc.trim(),
        prazo: obrigPrazo || undefined,
      });
      setObrigDesc('');
      setObrigPrazo('');
      setAviso('Obrigação não financeira adicionada.');
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao adicionar obrigação.');
    }
  }

  async function cumprirObrigacao(id: number) {
    try {
      await acordosApi.cumprirObrigacao(id);
      setAviso('Obrigação cumprida.');
      await carregar();
      onAlterado?.();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao cumprir obrigação.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-[#1c2026] flex items-center gap-1.5">
            <Handshake className="w-4 h-4" /> Gestão de Acordos ({acordos.length})
          </h4>
          <p className="text-xs text-neutral-500">Propostas, alçadas de aprovação, parcelamentos e obrigações de fazer.</p>
        </div>
        {podeEditar && (
          <button type="button" onClick={() => setNovoAberto((v) => !v)} className="rounded-xl bg-[#1c2026] px-3 py-1.5 text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> Novo acordo
          </button>
        )}
      </div>

      {erro && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5" /> {erro}</div>}
      {aviso && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" /> {aviso}</div>}

      {novoAberto && podeEditar && (
        <form onSubmit={criarAcordo} className="space-y-3 rounded-2xl border border-black/[0.06] bg-[#faf9f7] p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs space-y-1">
              <span className="font-medium">Título do acordo</span>
              <input required value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Ex.: Acordo trabalhista" className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
            </label>
            <label className="text-xs space-y-1">
              <span className="font-medium">Parte contrária</span>
              <input value={parteContraria} onChange={(e) => setParteContraria(e.target.value)} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
            </label>
            <label className="text-xs space-y-1">
              <span className="font-medium">Valor proposto (R$)</span>
              <input value={valorProposto} onChange={(e) => setValorProposto(e.target.value)} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
            </label>
            <label className="text-xs space-y-1">
              <span className="font-medium">Alçada de aprovação (R$, opcional)</span>
              <input value={alcada} onChange={(e) => setAlcada(e.target.value)} placeholder="Acima exige aprovação" className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
            </label>
          </div>
          <label className="flex items-center gap-2 text-xs text-neutral-700">
            <input type="checkbox" checked={encerrarProc} onChange={(e) => setEncerrarProc(e.target.checked)} />
            Encerrar (arquivar) o processo automaticamente ao cumprir todas as parcelas e obrigações
          </label>
          <button type="submit" className="rounded-xl bg-[#1c2026] px-4 py-1.5 text-xs font-medium text-white cursor-pointer">Criar acordo</button>
        </form>
      )}

      {acordos.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {acordos.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => void abrirDetalhes(a.id)}
              className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer border ${selecionado?.acordo.id === a.id ? 'bg-[#1c2026] text-white border-[#1c2026]' : 'bg-white text-neutral-700 border-black/10'}`}
            >
              {a.titulo} · {ROTULO_STATUS[a.status]}
            </button>
          ))}
        </div>
      )}

      {selecionado ? (
        <div className="space-y-4 rounded-2xl border border-black/[0.06] bg-[#faf9f7] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h5 className="text-sm font-semibold text-[#1c2026]">{selecionado.acordo.titulo}</h5>
              <p className="text-xs text-neutral-500">
                Status: <b>{ROTULO_STATUS[selecionado.acordo.status]}</b> · Proposto: {reais(selecionado.acordo.valor_proposto_centavos)}
                {selecionado.acordo.valor_final_centavos > 0 && ` · Final: ${reais(selecionado.acordo.valor_final_centavos)}`}
              </p>
            </div>
            {podeEditar && (selecionado.acordo.status === 'em_negociacao' || selecionado.acordo.status === 'aguardando_aprovacao') && (
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => void aprovar(true)} className="rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white cursor-pointer">Aprovar acordo</button>
                <button type="button" onClick={() => void aprovar(false)} className="rounded-xl border border-black/15 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 cursor-pointer">Rejeitar</button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Propostas */}
            <div className="space-y-2 rounded-xl bg-white p-3 border border-black/[0.06]">
              <h6 className="text-xs font-semibold text-[#1c2026]">Histórico de negociação ({selecionado.propostas.length})</h6>
              {podeEditar && (
                <form onSubmit={registrarProposta} className="flex flex-wrap gap-1.5">
                  <select value={propOrigem} onChange={(e) => setPropOrigem(e.target.value as 'escritorio' | 'cliente' | 'parte_contraria')} className="rounded-lg border border-black/10 px-2 py-1 text-xs">
                    <option value="parte_contraria">Parte contrária</option>
                    <option value="cliente">Cliente</option>
                    <option value="escritorio">Escritório</option>
                  </select>
                  <input value={propValor} onChange={(e) => setPropValor(e.target.value)} placeholder="Valor R$" className="w-24 rounded-lg border border-black/10 px-2 py-1 text-xs" />
                  <input value={propCond} onChange={(e) => setPropCond(e.target.value)} placeholder="Condições" className="flex-1 min-w-[100px] rounded-lg border border-black/10 px-2 py-1 text-xs" />
                  <button type="submit" className="rounded-lg bg-[#1c2026] px-2.5 py-1 text-xs text-white cursor-pointer">Registrar</button>
                </form>
              )}
              <ul className="space-y-1 max-h-36 overflow-y-auto text-xs">
                {selecionado.propostas.map((p) => (
                  <li key={p.id} className="border-b border-black/[0.04] pb-1">
                    <b>{p.tipo}</b> ({p.origem}) · {reais(p.valor_centavos)} {p.condicoes ? `— ${p.condicoes}` : ''}
                  </li>
                ))}
              </ul>
            </div>

            {/* Parcelas */}
            <div className="space-y-2 rounded-xl bg-white p-3 border border-black/[0.06]">
              <h6 className="text-xs font-semibold text-[#1c2026]">Parcelamento ({selecionado.parcelas.length})</h6>
              {podeEditar && (
                <form onSubmit={adicionarParcela} className="flex flex-wrap gap-1.5">
                  <input type="date" value={parcVenc} onChange={(e) => setParcVenc(e.target.value)} className="rounded-lg border border-black/10 px-2 py-1 text-xs" />
                  <input value={parcValor} onChange={(e) => setParcValor(e.target.value)} placeholder="Valor R$" className="w-24 rounded-lg border border-black/10 px-2 py-1 text-xs" />
                  <button type="submit" className="rounded-lg bg-[#1c2026] px-2.5 py-1 text-xs text-white cursor-pointer">+ Parcela</button>
                </form>
              )}
              <ul className="space-y-1 max-h-36 overflow-y-auto text-xs">
                {selecionado.parcelas.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 border-b border-black/[0.04] pb-1">
                    <span>#{p.numero} · {dataBr(p.vencimento)} · {reais(p.valor_centavos)} · <b>{p.status}</b></span>
                    {p.status !== 'pago' && (
                      <button type="button" onClick={() => void pagarParcela(p.id)} className="rounded-lg border border-black/15 px-2 py-0.5 text-[11px] hover:bg-neutral-100 inline-flex items-center gap-1 cursor-pointer">
                        <FileCheck2 className="w-3 h-3" /> Pagar
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Obrigações não financeiras */}
          <div className="space-y-2 rounded-xl bg-white p-3 border border-black/[0.06]">
            <h6 className="text-xs font-semibold text-[#1c2026]">Obrigações não financeiras ({selecionado.obrigacoes.length})</h6>
            {podeEditar && (
              <form onSubmit={adicionarObrigacao} className="flex flex-wrap gap-1.5">
                <input value={obrigDesc} onChange={(e) => setObrigDesc(e.target.value)} placeholder="Ex.: Retirar restrição cadastral / entregar PPP" className="flex-1 min-w-[180px] rounded-lg border border-black/10 px-2 py-1 text-xs" />
                <input type="date" value={obrigPrazo} onChange={(e) => setObrigPrazo(e.target.value)} className="rounded-lg border border-black/10 px-2 py-1 text-xs" />
                <button type="submit" className="rounded-lg bg-[#1c2026] px-2.5 py-1 text-xs text-white cursor-pointer">+ Obrigação</button>
              </form>
            )}
            <ul className="space-y-1 text-xs">
              {selecionado.obrigacoes.map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-2 border-b border-black/[0.04] pb-1">
                  <span>{o.descricao} {o.prazo ? `(até ${dataBr(o.prazo)})` : ''} · <b>{o.status}</b></span>
                  {o.status === 'pendente' && (
                    <button type="button" onClick={() => void cumprirObrigacao(o.id)} className="rounded-lg border border-black/15 px-2 py-0.5 text-[11px] hover:bg-neutral-100 cursor-pointer">Marcar cumprida</button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <p className="text-xs text-neutral-500">Nenhum acordo cadastrado neste processo.</p>
      )}
    </div>
  );
}
