import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BellRing, CheckCircle2, History, Scale, ShieldAlert } from 'lucide-react';
import { ErroApi } from '../lib/api';
import {
  contingenciasApi,
  type CicloReavaliacao,
  type ContingenciaHistorico,
  type ContingenciaProcesso,
  type GatilhoReavaliacao,
  type RiscoContingencia,
} from '../lib/api-fase4';
import { hojeIso } from '../lib/format';
import { dataBr } from '../ui/kit';

const reais = (centavos: number | null | undefined) =>
  `R$ ${(Number(centavos || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const paraCentavos = (reaisTxt: string) => {
  const limpo = reaisTxt.replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.');
  const num = Number(limpo);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) : 0;
};

const deCentavos = (c: number | null | undefined) =>
  ((Number(c || 0) / 100).toFixed(2)).replace('.', ',');

const ROTULO_RISCO: Record<RiscoContingencia, { nome: string; cor: string }> = {
  provavel: { nome: 'Provável', cor: 'bg-red-100 text-red-800 border-red-200' },
  possivel: { nome: 'Possível', cor: 'bg-amber-100 text-amber-800 border-amber-200' },
  remota: { nome: 'Remota', cor: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
};

export function SecaoContingencia({ processoId, podeEditar }: { processoId: number; podeEditar: boolean }) {
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [existente, setExistente] = useState<ContingenciaProcesso | null>(null);
  const [historico, setHistorico] = useState<ContingenciaHistorico[]>([]);

  const [risco, setRisco] = useState<RiscoContingencia>('possivel');
  const [valorAtualizado, setValorAtualizado] = useState('0,00');
  const [exposicao, setExposicao] = useState('0,00');
  const [provisao, setProvisao] = useState('0,00');
  const [condenacao, setCondenacao] = useState('0,00');
  const [depositos, setDepositos] = useState('0,00');
  const [estimativaAcordo, setEstimativaAcordo] = useState('0,00');
  const [tipoGarantia, setTipoGarantia] = useState('');
  const [carteira, setCarteira] = useState('');
  const [objeto, setObjeto] = useState('');
  const [perspectiva, setPerspectiva] = useState('');
  const [dataBase, setDataBase] = useState(hojeIso());
  const [ciclo, setCiclo] = useState<CicloReavaliacao>('trimestral');
  const [justificativa, setJustificativa] = useState('');
  const [motivo, setMotivo] = useState('');
  const [gatilho, setGatilho] = useState<GatilhoReavaliacao>('sentenca');

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const r = await contingenciasApi.doProcesso(processoId);
      setExistente(r.contingencia);
      setHistorico(r.historico || []);
      if (r.contingencia) {
        const c = r.contingencia;
        setRisco(c.risco);
        setValorAtualizado(deCentavos(c.valor_atualizado_centavos));
        setExposicao(deCentavos(c.exposicao_centavos));
        setProvisao(deCentavos(c.provisao_centavos));
        setCondenacao(deCentavos(c.condenacao_centavos));
        setDepositos(deCentavos(c.depositos_centavos));
        setEstimativaAcordo(deCentavos(c.estimativa_acordo_centavos));
        setTipoGarantia(c.tipo_garantia || '');
        setCarteira(c.carteira || '');
        setObjeto(c.objeto || '');
        setPerspectiva(c.perspectiva_encerramento || '');
        setDataBase(c.data_base ? String(c.data_base).slice(0, 10) : hojeIso());
        setCiclo(c.ciclo_reavaliacao || 'trimestral');
        setJustificativa(c.justificativa || '');
      } else if (r.processo?.valor_causa_centavos) {
        setValorAtualizado(deCentavos(r.processo.valor_causa_centavos));
        setExposicao(deCentavos(r.processo.valor_causa_centavos));
      }
      setErro(null);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar contingência.');
    } finally {
      setCarregando(false);
    }
  }, [processoId]);

  useEffect(() => { void carregar(); }, [carregar]);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro(null);
    setAviso(null);
    try {
      await contingenciasApi.salvar(processoId, {
        risco,
        valor_atualizado_centavos: paraCentavos(valorAtualizado),
        exposicao_centavos: paraCentavos(exposicao),
        provisao_centavos: paraCentavos(provisao),
        condenacao_centavos: paraCentavos(condenacao),
        depositos_centavos: paraCentavos(depositos),
        estimativa_acordo_centavos: paraCentavos(estimativaAcordo),
        tipo_garantia: tipoGarantia || null,
        carteira: carteira || null,
        objeto: objeto || null,
        perspectiva_encerramento: perspectiva || null,
        data_base: dataBase,
        ciclo_reavaliacao: ciclo,
        justificativa: justificativa || null,
        motivo: motivo || (existente ? '' : 'Avaliação inicial CPC 25'),
      });
      setMotivo('');
      setAviso('Ficha de contingência (CPC 25) salva com histórico registrado.');
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível salvar a contingência.');
    } finally {
      setSalvando(false);
    }
  }

  async function solicitarReavaliacao() {
    setSalvando(true);
    setErro(null);
    setAviso(null);
    try {
      const r = await contingenciasApi.solicitarReavaliacao(processoId, { gatilho });
      setAviso(`Tarefa de revisão criada: ${r.tarefa.titulo}`);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao criar tarefa de reavaliação.');
    } finally {
      setSalvando(false);
    }
  }

  if (carregando) return <p className="text-xs text-neutral-500">Carregando ficha de contingência…</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-[#1c2026] flex items-center gap-1.5">
            <Scale className="w-4 h-4" /> Ficha de Contingência (CPC 25)
          </h4>
          <p className="text-xs text-neutral-500">
            Provisão contábil independente da exposição bruta; depósitos e garantias contabilizados em separado.
          </p>
        </div>
        {existente && (
          <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${ROTULO_RISCO[existente.risco].cor}`}>
            Risco {ROTULO_RISCO[existente.risco].nome}
          </span>
        )}
      </div>

      {erro && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5" /> {erro}</div>}
      {aviso && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" /> {aviso}</div>}

      <form onSubmit={salvar} className="space-y-3 rounded-2xl border border-black/[0.06] bg-[#faf9f7] p-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Classificação de risco</span>
            <select value={risco} onChange={(e) => setRisco(e.target.value as RiscoContingencia)} disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs">
              <option value="remota">Remota</option>
              <option value="possivel">Possível</option>
              <option value="provavel">Provável</option>
            </select>
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Data-base</span>
            <input type="date" value={dataBase} onChange={(e) => setDataBase(e.target.value)} disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Ciclo de reavaliação</span>
            <select value={ciclo} onChange={(e) => setCiclo(e.target.value as CicloReavaliacao)} disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs">
              <option value="nenhum">Sem ciclo automático</option>
              <option value="mensal">Mensal</option>
              <option value="trimestral">Trimestral</option>
              <option value="semestral">Semestral</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Valor atualizado (R$)</span>
            <input value={valorAtualizado} onChange={(e) => setValorAtualizado(e.target.value)} disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Exposição financeira (R$)</span>
            <input value={exposicao} onChange={(e) => setExposicao(e.target.value)} disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Provisão CPC 25 (R$)</span>
            <input value={provisao} onChange={(e) => setProvisao(e.target.value)} disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Condenação (R$)</span>
            <input value={condenacao} onChange={(e) => setCondenacao(e.target.value)} disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Depósitos / Garantias (R$)</span>
            <input value={depositos} onChange={(e) => setDepositos(e.target.value)} disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Estimativa de acordo (R$)</span>
            <input value={estimativaAcordo} onChange={(e) => setEstimativaAcordo(e.target.value)} disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Carteira</span>
            <input value={carteira} onChange={(e) => setCarteira(e.target.value)} placeholder="Ex.: Trabalhista RJ" disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Tipo de garantia</span>
            <input value={tipoGarantia} onChange={(e) => setTipoGarantia(e.target.value)} placeholder="Depósito recursal, seguro…" disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Perspectiva de encerramento</span>
            <input value={perspectiva} onChange={(e) => setPerspectiva(e.target.value)} placeholder="Ex.: 2027-Q2" disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
          </label>
        </div>

        <label className="block text-xs space-y-1">
          <span className="font-medium text-neutral-700">Objeto / Tese principal</span>
          <input value={objeto} onChange={(e) => setObjeto(e.target.value)} placeholder="Resumo do pedido ou tese avaliada" disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
        </label>

        <label className="block text-xs space-y-1">
          <span className="font-medium text-neutral-700">Justificativa jurídica (CPC 25)</span>
          <textarea rows={2} value={justificativa} onChange={(e) => setJustificativa(e.target.value)} disabled={!podeEditar} className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
        </label>

        {existente && podeEditar && (
          <label className="block text-xs space-y-1">
            <span className="font-medium text-neutral-700">Motivo da revisão (obrigatório ao alterar)</span>
            <input required value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: Sentença parcialmente procedente reduziu exposição" className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
          </label>
        )}

        {podeEditar && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button type="submit" disabled={salvando} className="rounded-xl bg-[#1c2026] px-4 py-2 text-xs font-medium text-white hover:bg-black cursor-pointer disabled:opacity-50">
              {salvando ? 'Salvando…' : existente ? 'Registrar revisão de risco' : 'Salvar avaliação inicial'}
            </button>

            <div className="flex items-center gap-1.5">
              <select value={gatilho} onChange={(e) => setGatilho(e.target.value as GatilhoReavaliacao)} className="rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs">
                <option value="sentenca">Gatilho: Sentença</option>
                <option value="recurso">Gatilho: Recurso</option>
                <option value="pericia">Gatilho: Perícia</option>
                <option value="instrucao">Gatilho: Fim da instrução</option>
                <option value="ciclo">Gatilho: Ciclo periódico</option>
              </select>
              <button type="button" onClick={solicitarReavaliacao} disabled={salvando} className="rounded-xl border border-black/15 bg-white px-3 py-1.5 text-xs font-medium text-[#1c2026] hover:bg-neutral-100 inline-flex items-center gap-1 cursor-pointer">
                <BellRing className="w-3.5 h-3.5" /> Gerar tarefa de revisão
              </button>
            </div>
          </div>
        )}
      </form>

      {historico.length > 0 && (
        <div className="space-y-2">
          <h5 className="text-xs font-semibold text-neutral-700 flex items-center gap-1.5">
            <History className="w-3.5 h-3.5" /> Histórico de avaliações ({historico.length})
          </h5>
          <ul className="space-y-1.5 max-h-48 overflow-y-auto">
            {historico.map((h) => (
              <li key={h.id} className="rounded-xl border border-black/[0.06] bg-white px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-medium text-[#1c2026]">
                    {h.risco_anterior ? `${h.risco_anterior} → ${h.risco_novo}` : `Inicial: ${h.risco_novo}`}
                  </span>
                  <span className="text-[11px] text-neutral-400">{dataBr(h.criado_em)} · {h.usuario_nome || 'Equipe'}</span>
                </div>
                <p className="text-neutral-600 mt-0.5">{h.motivo}</p>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Exposição: {reais(h.exposicao_nova_centavos)} · Provisão: {reais(h.provisao_nova_centavos)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!existente && (
        <p className="text-[11px] text-neutral-500 flex items-center gap-1">
          <ShieldAlert className="w-3.5 h-3.5" /> Nenhuma avaliação de risco registrada ainda para este processo.
        </p>
      )}
    </div>
  );
}
