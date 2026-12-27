import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRightLeft, CalendarOff, Trash2, Users, X } from 'lucide-react';
import {
  cargaEquipe,
  criarAusencia,
  listarAusencias,
  reatribuirLote,
  removerAusencia,
  type Ausencia,
  type MembroCarga,
} from '../lib/api-controladoria';

interface Props {
  aberto: boolean;
  ehDono: boolean;
  aoFechar: () => void;
  aoAtualizar: () => void;
}

export function ControladoriaEquipeModal({ aberto, ehDono, aoFechar, aoAtualizar }: Props) {
  const [aba, setAba] = useState<'carga' | 'ausencias'>('carga');
  const [membros, setMembros] = useState<MembroCarga[]>([]);
  const [sugeridoId, setSugeridoId] = useState<number | null>(null);
  const [ausencias, setAusencias] = useState<Ausencia[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  // Reatribuição em lote
  const [deId, setDeId] = useState('');
  const [paraId, setParaId] = useState('');
  const [motivoLote, setMotivoLote] = useState('');
  const [salvandoLote, setSalvandoLote] = useState(false);

  // Nova ausência
  const [ausUsuario, setAusUsuario] = useState('');
  const [ausSub, setAusSub] = useState('');
  const [ausTipo, setAusTipo] = useState<'ferias' | 'licenca' | 'folga' | 'afastamento'>('ferias');
  const [ausInicio, setAusInicio] = useState('');
  const [ausFim, setAusFim] = useState('');
  const [ausMotivo, setAusMotivo] = useState('');
  const [transferir, setTransferir] = useState(true);
  const [salvandoAus, setSalvandoAus] = useState(false);

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const [c, a] = await Promise.all([cargaEquipe(), listarAusencias()]);
      setMembros(c.membros);
      setSugeridoId(c.sugerido_id);
      setAusencias(a.ausencias);
      if (!paraId && c.sugerido_id) setParaId(String(c.sugerido_id));
    } catch (e: unknown) {
      setErro(e instanceof Error ? e.message : 'Erro ao carregar carga da equipe.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    if (aberto) void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  if (!aberto) return null;

  async function enviarLote(e: FormEvent) {
    e.preventDefault();
    if (!deId || !paraId) return;
    setSalvandoLote(true);
    setErro(null);
    setOk(null);
    try {
      const res = await reatribuirLote({
        de_usuario_id: Number(deId),
        para_usuario_id: Number(paraId),
        motivo: motivoLote || undefined,
      });
      const t = res.transferido;
      setOk(`Transferido: ${t.prazos.length} prazo(s), ${t.tarefas.length} tarefa(s) e ${t.compromissos.length} compromisso(s).`);
      setMotivoLote('');
      await carregar();
      aoAtualizar();
    } catch (err: unknown) {
      setErro(err instanceof Error ? err.message : 'Erro na reatribuição em lote.');
    } finally {
      setSalvandoLote(false);
    }
  }

  async function enviarAusencia(e: FormEvent) {
    e.preventDefault();
    if (!ausUsuario || !ausInicio || !ausFim) return;
    setSalvandoAus(true);
    setErro(null);
    setOk(null);
    try {
      await criarAusencia({
        usuario_id: Number(ausUsuario),
        substituto_id: ausSub ? Number(ausSub) : null,
        tipo: ausTipo,
        inicio: ausInicio,
        fim: ausFim,
        motivo: ausMotivo || undefined,
        transferir_pendentes: transferir && Boolean(ausSub),
      });
      setOk('Ausência registrada.');
      setAusMotivo('');
      await carregar();
      aoAtualizar();
    } catch (err: unknown) {
      setErro(err instanceof Error ? err.message : 'Erro ao registrar ausência.');
    } finally {
      setSalvandoAus(false);
    }
  }

  async function excluirAus(id: number) {
    setErro(null);
    try {
      await removerAusencia(id);
      await carregar();
    } catch (err: unknown) {
      setErro(err instanceof Error ? err.message : 'Erro ao remover ausência.');
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#1c2026]" />
            <h3 className="text-lg font-semibold text-[#1c2026]">Carga da equipe e ausências</h3>
          </div>
          <button type="button" onClick={aoFechar} className="rounded-full p-1 hover:bg-neutral-100 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="inline-flex rounded-full bg-[#f3f1ec] p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => setAba('carga')}
            className={`px-3 py-1.5 rounded-full cursor-pointer ${aba === 'carga' ? 'bg-[#1c2026] text-white' : 'text-neutral-600'}`}
          >
            Carga e reatribuição
          </button>
          <button
            type="button"
            onClick={() => setAba('ausencias')}
            className={`px-3 py-1.5 rounded-full cursor-pointer ${aba === 'ausencias' ? 'bg-[#1c2026] text-white' : 'text-neutral-600'}`}
          >
            Férias e ausências ({ausencias.length})
          </button>
        </div>

        {erro && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{erro}</div>}
        {ok && <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-700">{ok}</div>}
        {carregando && <div className="text-xs text-neutral-500">Carregando...</div>}

        {aba === 'carga' && (
          <div className="space-y-4">
            <div className="overflow-x-auto rounded-xl border border-black/[0.08]">
              <table className="w-full text-xs">
                <thead className="bg-[#f8f7f4] text-neutral-500 text-left">
                  <tr>
                    <th className="p-2.5">Membro</th>
                    <th className="p-2.5 text-right">Prazos abertos</th>
                    <th className="p-2.5 text-right">Fatais hoje</th>
                    <th className="p-2.5 text-right">Tarefas</th>
                    <th className="p-2.5 text-right">Agenda 7d</th>
                    <th className="p-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {membros.map((m) => (
                    <tr key={m.id}>
                      <td className="p-2.5 font-medium text-[#1c2026]">
                        {m.nome}
                        {sugeridoId === m.id && (
                          <span className="ml-1.5 rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px]">
                            Menor carga
                          </span>
                        )}
                      </td>
                      <td className="p-2.5 text-right tabular-nums">{m.prazos_abertos}</td>
                      <td className="p-2.5 text-right tabular-nums text-red-700">{m.prazos_fatais_hoje}</td>
                      <td className="p-2.5 text-right tabular-nums">{m.tarefas_pendentes}</td>
                      <td className="p-2.5 text-right tabular-nums">{m.compromissos_7d}</td>
                      <td className="p-2.5">
                        {m.ausencia_ativa ? (
                          <span className="rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px]">
                            Ausente até {m.ausencia_ativa.fim.split('-').reverse().join('/')}
                          </span>
                        ) : (
                          <span className="text-neutral-500">Disponível</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <form onSubmit={enviarLote} className="rounded-xl bg-[#f8f7f4] p-4 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1c2026]">
                <ArrowRightLeft className="w-3.5 h-3.5" />
                Reatribuir atividades abertas em lote
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select required value={deId} onChange={(e) => setDeId(e.target.value)} className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs">
                  <option value="">De (responsável atual)...</option>
                  {membros.map((m) => (
                    <option key={m.id} value={m.id}>{m.nome} ({m.prazos_abertos} prazos)</option>
                  ))}
                </select>
                <select required value={paraId} onChange={(e) => setParaId(e.target.value)} className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs">
                  <option value="">Para (novo responsável)...</option>
                  {membros.map((m) => (
                    <option key={m.id} value={m.id}>{m.nome}{m.ausencia_ativa ? ' [Ausente]' : ''}</option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Motivo (auditoria)"
                  value={motivoLote}
                  onChange={(e) => setMotivoLote(e.target.value)}
                  className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end">
                <button type="submit" disabled={salvandoLote} className="rounded-full bg-[#1c2026] text-white px-4 py-1.5 text-xs font-medium cursor-pointer">
                  {salvandoLote ? 'Transferindo...' : 'Transferir tudo'}
                </button>
              </div>
            </form>
          </div>
        )}

        {aba === 'ausencias' && (
          <div className="space-y-4">
            <form onSubmit={enviarAusencia} className="rounded-xl bg-[#f8f7f4] p-4 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1c2026]">
                <CalendarOff className="w-3.5 h-3.5" />
                Registrar férias ou ausência
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select required value={ausUsuario} onChange={(e) => setAusUsuario(e.target.value)} className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs">
                  <option value="">Membro ausente...</option>
                  {membros.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
                </select>
                <select value={ausSub} onChange={(e) => setAusSub(e.target.value)} className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs">
                  <option value="">Substituto (opcional)...</option>
                  {membros.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
                </select>
                <select value={ausTipo} onChange={(e) => setAusTipo(e.target.value as Ausencia['tipo'])} className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs">
                  <option value="ferias">Férias</option>
                  <option value="licenca">Licença</option>
                  <option value="folga">Folga</option>
                  <option value="afastamento">Afastamento</option>
                </select>
                <input type="text" placeholder="Motivo / observação" value={ausMotivo} onChange={(e) => setAusMotivo(e.target.value)} className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs" />
                <input type="date" required value={ausInicio} onChange={(e) => setAusInicio(e.target.value)} className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs" />
                <input type="date" required value={ausFim} onChange={(e) => setAusFim(e.target.value)} className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs" />
              </div>
              <div className="flex items-center justify-between">
                <label className="inline-flex items-center gap-2 text-xs text-neutral-700">
                  <input type="checkbox" checked={transferir} onChange={(e) => setTransferir(e.target.checked)} />
                  Transferir atividades pendentes para o substituto
                </label>
                <button type="submit" disabled={salvandoAus} className="rounded-full bg-[#1c2026] text-white px-4 py-1.5 text-xs font-medium cursor-pointer">
                  {salvandoAus ? 'Salvando...' : 'Salvar ausência'}
                </button>
              </div>
            </form>

            <div className="divide-y divide-black/[0.06] rounded-xl border border-black/[0.08]">
              {ausencias.length === 0 && <div className="p-4 text-xs text-neutral-500">Nenhuma ausência cadastrada.</div>}
              {ausencias.map((a) => (
                <div key={a.id} className="flex items-center justify-between p-3 text-xs">
                  <div>
                    <div className="font-medium text-[#1c2026]">
                      {a.usuario_nome} · <span className="capitalize">{a.tipo}</span> ({a.inicio.split('-').reverse().join('/')} a {a.fim.split('-').reverse().join('/')})
                    </div>
                    <div className="text-neutral-500">
                      {a.substituto_nome ? `Substituto: ${a.substituto_nome}` : 'Sem substituto definido'}
                      {a.motivo ? ` · ${a.motivo}` : ''}
                    </div>
                  </div>
                  {ehDono && (
                    <button type="button" onClick={() => void excluirAus(a.id)} className="text-red-600 hover:text-red-800 p-1 cursor-pointer" title="Remover">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
