import { useEffect, useState, type FormEvent } from 'react';
import { FileDown, Plus } from 'lucide-react';
import {
  criarOcorrenciaProcesso,
  listarOcorrenciasProcesso,
  type OcorrenciaProcesso,
} from '../lib/api-controladoria';
import { dataBr } from '../ui/kit';

const TIPOS: Array<{ id: OcorrenciaProcesso['tipo']; rotulo: string }> = [
  { id: 'suspensao', rotulo: 'Suspensão de prazo' },
  { id: 'indisponibilidade_sistema', rotulo: 'Indisponibilidade do sistema' },
  { id: 'republicacao', rotulo: 'Republicação / termo inicial' },
  { id: 'domicilio_eletronico', rotulo: 'Domicílio Judicial Eletrônico' },
  { id: 'devolucao_prazo', rotulo: 'Devolução de prazo' },
  { id: 'outro', rotulo: 'Outro' },
];

export function SecaoOcorrencias({
  processoId,
  prazosAbertos,
  podeEditar,
  aoAlterarPrazo,
}: {
  processoId: number;
  prazosAbertos: Array<{ id: number; descricao: string; vencimento: string }>;
  podeEditar: boolean;
  aoAlterarPrazo: () => void;
}) {
  const [lista, setLista] = useState<OcorrenciaProcesso[]>([]);
  const [tipo, setTipo] = useState<OcorrenciaProcesso['tipo']>('suspensao');
  const [dataOc, setDataOc] = useState(new Date().toISOString().slice(0, 10));
  const [prazoId, setPrazoId] = useState('');
  const [novoTermo, setNovoTermo] = useState('');
  const [motivo, setMotivo] = useState('');
  const [doc, setDoc] = useState<{ nome: string; mime: string; base64: string } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function carregar() {
    try {
      const r = await listarOcorrenciasProcesso(processoId);
      setLista(r.ocorrencias);
    } catch {
      /* silencioso */
    }
  }

  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [processoId]);

  function lerArquivo(file: File | undefined) {
    if (!file) { setDoc(null); return; }
    const reader = new FileReader();
    reader.onload = () => {
      setDoc({ nome: file.name, mime: file.type || 'application/pdf', base64: String(reader.result || '') });
    };
    reader.readAsDataURL(file);
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!motivo.trim()) return;
    setSalvando(true);
    setErro(null);
    try {
      const r = await criarOcorrenciaProcesso(processoId, {
        prazo_id: prazoId ? Number(prazoId) : null,
        tipo,
        data_ocorrencia: dataOc,
        novo_termo_inicial: novoTermo || undefined,
        motivo: motivo.trim(),
        documento_nome: doc?.nome,
        documento_mime: doc?.mime,
        documento_base64: doc?.base64,
      });
      setMotivo('');
      setNovoTermo('');
      setDoc(null);
      await carregar();
      if (r.prazo_atualizado) aoAlterarPrazo();
    } catch (err: unknown) {
      setErro(err instanceof Error ? err.message : 'Erro ao registrar ocorrência.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="space-y-4">
      {erro && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{erro}</div>}
      {podeEditar && (
        <form onSubmit={enviar} className="rounded-2xl bg-[#faf9f7] border border-black/[0.06] p-3.5 space-y-2.5">
          <div className="text-xs font-semibold text-[#1c2026]">Registrar ocorrência processual</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select value={tipo} onChange={(e) => setTipo(e.target.value as OcorrenciaProcesso['tipo'])} className="rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs">
              {TIPOS.map((t) => <option key={t.id} value={t.id}>{t.rotulo}</option>)}
            </select>
            <input type="date" required value={dataOc} onChange={(e) => setDataOc(e.target.value)} className="rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
            <select value={prazoId} onChange={(e) => setPrazoId(e.target.value)} className="rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs">
              <option value="">Prazo afetado (opcional)...</option>
              {prazosAbertos.map((p) => <option key={p.id} value={p.id}>{p.descricao} ({dataBr(p.vencimento.slice(0, 10))})</option>)}
            </select>
            <input type="date" placeholder="Novo termo inicial" title="Novo termo inicial (recalcula prazo)" value={novoTermo} onChange={(e) => setNovoTermo(e.target.value)} className="rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs" />
          </div>
          <textarea
            required
            rows={2}
            placeholder="Motivo / detalhamento (ex.: certidão de indisponibilidade do PJe ou republicação)"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input type="file" accept=".pdf,image/*" onChange={(e) => lerArquivo(e.target.files?.[0])} className="text-[11px] text-neutral-600" />
            <button type="submit" disabled={salvando} className="inline-flex items-center gap-1 rounded-full bg-[#1c2026] text-white px-3.5 py-1.5 text-xs font-medium cursor-pointer">
              <Plus className="w-3.5 h-3.5" />
              {salvando ? 'Salvando...' : 'Registrar'}
            </button>
          </div>
        </form>
      )}

      <div className="divide-y divide-black/[0.06] rounded-2xl border border-black/[0.07] bg-white">
        {lista.length === 0 && <div className="p-3 text-xs text-neutral-500">Nenhuma ocorrência registrada neste processo.</div>}
        {lista.map((o) => (
          <div key={o.id} className="p-3 text-xs space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[#1c2026]">
                {TIPOS.find((t) => t.id === o.tipo)?.rotulo || o.tipo} · {dataBr(o.data_ocorrencia.slice(0, 10))}
              </span>
              {o.tem_documento && (
                <a href={`/api/ocorrencias/${o.id}/documento`} className="inline-flex items-center gap-1 text-[#1c2026] hover:underline">
                  <FileDown className="w-3.5 h-3.5" /> {o.documento_nome || 'Documento'}
                </a>
              )}
            </div>
            <p className="text-neutral-600">{o.motivo}</p>
            {o.novo_termo_inicial && (
              <div className="text-[11px] text-amber-800">Novo termo inicial aplicado: {dataBr(o.novo_termo_inicial.slice(0, 10))}</div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
