import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BellRing, CheckCircle2, FileSpreadsheet, FileText, Handshake, Scale, ShieldCheck } from 'lucide-react';
import { ErroApi } from '../lib/api';
import {
  acordosApi,
  contingenciasApi,
  relatoriosExternosApi,
  type AcordoResumo,
  type ColunaRelatorioExterno,
  type EmissaoRelatorioExterno,
  type PainelContingencias,
} from '../lib/api-fase4';
import { hojeIso } from '../lib/format';
import { dataBr, Grupo, Kpi, Pilula, reais, Tabela, Vazio } from '../ui/kit';

export function PainelContingenciasView() {
  const [dados, setDados] = useState<PainelContingencias | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [clienteId, setClienteId] = useState('');
  const [carteira, setCarteira] = useState('');
  const [area, setArea] = useState('');
  const [risco, setRisco] = useState('');
  const [dataBase, setDataBase] = useState('');

  const carregar = useCallback(async () => {
    try {
      const r = await contingenciasApi.painel({
        cliente_id: clienteId || undefined,
        carteira: carteira || undefined,
        area: area || undefined,
        risco: risco || undefined,
        data_base: dataBase || undefined,
      });
      setDados(r);
      setErro(null);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar painel de contingências.');
    }
  }, [clienteId, carteira, area, risco, dataBase]);

  useEffect(() => { void carregar(); }, [carregar]);

  async function solicitarRevisao(processoId: number) {
    try {
      const r = await contingenciasApi.solicitarReavaliacao(processoId, { gatilho: 'ciclo' });
      setAviso(`Tarefa criada: ${r.tarefa.titulo}`);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao solicitar reavaliação.');
    }
  }

  return (
    <div className="space-y-5">
      {dados?.filtros_opcoes && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-black/[0.06] bg-white px-4 py-3">
          <span className="text-xs font-medium text-neutral-500 mr-1">Filtros CPC 25:</span>
          <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} className="rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs">
            <option value="">Todos os clientes</option>
            {dados.filtros_opcoes.clientes.map((c) => <option key={c.id} value={String(c.id)}>{c.nome}</option>)}
          </select>
          <select value={carteira} onChange={(e) => setCarteira(e.target.value)} className="rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs">
            <option value="">Todas as carteiras</option>
            {dados.filtros_opcoes.carteiras.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={area} onChange={(e) => setArea(e.target.value)} className="rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs">
            <option value="">Todas as áreas</option>
            {dados.filtros_opcoes.areas.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <select value={risco} onChange={(e) => setRisco(e.target.value)} className="rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs">
            <option value="">Todos os riscos</option>
            <option value="provavel">Provável</option>
            <option value="possivel">Possível</option>
            <option value="remota">Remota</option>
          </select>
          <input type="date" value={dataBase} onChange={(e) => setDataBase(e.target.value)} aria-label="Data-base" className="rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs" />
        </div>
      )}

      {erro && <div className="k-aviso" data-tom="urgente"><AlertTriangle className="w-4 h-4" />{erro}</div>}
      {aviso && <div className="k-aviso"><CheckCircle2 className="w-4 h-4" />{aviso}</div>}

      <div className="k-grade k-g4">
        <Kpi escuro icone={Scale} rotulo="Exposição Provável" valor={reais(dados?.resumo.exposicao_provavel_centavos ?? 0)}
          nota={`Líquida: ${reais(dados?.resumo.exposicao_liquida_provavel_centavos ?? 0)}`} />
        <Kpi icone={ShieldCheck} rotulo="Provisão Contábil (CPC 25)" valor={reais(dados?.resumo.provisao_contabil_centavos ?? 0)}
          nota="Independente da exposição bruta" />
        <Kpi icone={AlertTriangle} rotulo="Exposição Possível / Remota" valor={reais((dados?.resumo.exposicao_possivel_centavos ?? 0) + (dados?.resumo.exposicao_remota_centavos ?? 0))}
          nota={`Possível: ${reais(dados?.resumo.exposicao_possivel_centavos ?? 0)}`} />
        <Kpi icone={BellRing} rotulo="Depósitos e Garantias" valor={reais(dados?.resumo.depositos_garantias_centavos ?? 0)}
          nota={`${dados?.resumo.pendentes_reavaliacao ?? 0} revisões vencidas`} />
      </div>

      <Grupo titulo="Processos com Contingência Avaliada">
        {dados?.itens.length ? (
          <Tabela
            chave={(it) => it.id}
            colunas={[
              {
                id: 'cnj',
                titulo: 'Processo / Cliente',
                celula: (it) => (
                  <div>
                    <div className="font-medium">{it.numero_cnj}</div>
                    <div className="text-[11px] text-neutral-500">{it.cliente_nome || 'Sem cliente'} {it.carteira ? `· ${it.carteira}` : ''}</div>
                  </div>
                ),
              },
              {
                id: 'risco',
                titulo: 'Risco',
                celula: (it) => <Pilula tom={it.risco === 'provavel' ? 'urgente' : it.risco === 'possivel' ? 'alerta' : 'ok'}>{it.risco}</Pilula>,
              },
              { id: 'exposicao', titulo: 'Exposição', celula: (it) => reais(it.exposicao_centavos), classe: 'text-right tabular-nums' },
              { id: 'provisao', titulo: 'Provisão CPC 25', celula: (it) => reais(it.provisao_centavos), classe: 'text-right tabular-nums' },
              { id: 'depositos', titulo: 'Depósitos', celula: (it) => reais(it.depositos_centavos), classe: 'text-right tabular-nums' },
              {
                id: 'acoes',
                titulo: 'Revisão',
                celula: (it) => (
                  <button type="button" onClick={() => void solicitarRevisao(it.processo_id)} className="sl-btn-claro sl-btn-mini">
                    <BellRing className="w-3 h-3" /> Revisar
                  </button>
                ),
              },
            ]}
            linhas={dados.itens}
          />
        ) : (
          <Vazio icone={Scale} titulo="Nenhuma contingência cadastrada">
            <p className="text-xs text-neutral-500">Abra um processo na aba Contingência para registrar risco e provisão CPC 25.</p>
          </Vazio>
        )}
      </Grupo>
    </div>
  );
}

export function PainelAcordosView() {
  const [acordos, setAcordos] = useState<AcordoResumo[]>([]);
  const [alertas, setAlertas] = useState<Array<{ id: number; acordo_id: number; numero: number; vencimento: string; valor_centavos: number; acordo_titulo: string; processo_cnj: string; atrasada: boolean }>>([]);
  const [status, setStatus] = useState('');
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const r = await acordosApi.listar({ status: status || undefined });
      setAcordos(r.acordos);
      setAlertas(r.alertas_parcelas);
      setErro(null);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar acordos.');
    }
  }, [status]);

  useEffect(() => { void carregar(); }, [carregar]);

  return (
    <div className="space-y-5">
      {erro && <div className="k-aviso" data-tom="urgente"><AlertTriangle className="w-4 h-4" />{erro}</div>}

      {alertas.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-2">
          <div className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" /> Alertas de parcelas de acordos ({alertas.length})
          </div>
          <ul className="space-y-1 text-xs text-amber-900">
            {alertas.slice(0, 8).map((a) => (
              <li key={a.id}>
                <b>{a.atrasada ? 'ATRASADA' : 'Próxima'}</b> · {a.acordo_titulo} ({a.processo_cnj}) — Parcela #{a.numero} em {dataBr(a.vencimento)} ({reais(a.valor_centavos)})
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-black/[0.06] bg-white px-4 py-3">
        <span className="text-xs font-medium text-neutral-500">Status do acordo:</span>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs">
          <option value="">Todos</option>
          <option value="em_negociacao">Em negociação</option>
          <option value="aguardando_aprovacao">Aguardando alçada</option>
          <option value="aprovado">Aprovado</option>
          <option value="em_cumprimento">Em cumprimento</option>
          <option value="cumprido">Cumprido</option>
          <option value="descumprido">Descumprido</option>
        </select>
      </div>

      <Grupo titulo="Carteira de Acordos">
        {acordos.length ? (
          <Tabela
            chave={(a) => a.id}
            colunas={[
              {
                id: 'titulo',
                titulo: 'Acordo / Processo',
                celula: (a) => (
                  <div>
                    <div className="font-medium">{a.titulo}</div>
                    <div className="text-[11px] text-neutral-500">{a.processo_cnj} {a.cliente_nome ? `· ${a.cliente_nome}` : ''}</div>
                  </div>
                ),
              },
              {
                id: 'status',
                titulo: 'Status',
                celula: (a) => <Pilula tom={a.status === 'cumprido' ? 'ok' : a.status === 'aguardando_aprovacao' || a.status === 'descumprido' ? 'urgente' : 'alerta'}>{a.status}</Pilula>,
              },
              { id: 'valor', titulo: 'Valor', celula: (a) => reais(a.valor_final_centavos || a.valor_proposto_centavos), classe: 'text-right tabular-nums' },
              { id: 'parcelas', titulo: 'Parcelas', celula: (a) => `${a.parcelas_pagas || 0}/${a.parcelas_total || 0}${(a.parcelas_atrasadas || 0) > 0 ? ` (${a.parcelas_atrasadas} atrasadas)` : ''}` },
              { id: 'pago', titulo: 'Pago', celula: (a) => reais(a.valor_pago_centavos || 0), classe: 'text-right tabular-nums' },
            ]}
            linhas={acordos}
          />
        ) : (
          <Vazio icone={Handshake} titulo="Nenhum acordo registrado">
            <p className="text-xs text-neutral-500">Acesse a aba Acordos dentro de um processo para iniciar uma negociação.</p>
          </Vazio>
        )}
      </Grupo>
    </div>
  );
}

export function RelatoriosExternosView() {
  const [colunasDisp, setColunasDisp] = useState<ColunaRelatorioExterno[]>([]);
  const [selecionadas, setSelecionadas] = useState<string[]>([]);
  const [clientes, setClientes] = useState<Array<{ id: number; nome: string }>>([]);
  const [clienteId, setClienteId] = useState('');
  const [emissoes, setEmissoes] = useState<EmissaoRelatorioExterno[]>([]);
  const [podeValores, setPodeValores] = useState(true);
  const [titulo, setTitulo] = useState('Relatório de Carteira para Cliente / Auditoria');
  const [dataBase, setDataBase] = useState(hojeIso());
  const [carteira, setCarteira] = useState('');
  const [area, setArea] = useState('');
  const [risco, setRisco] = useState('');
  const [ocultarSigilo, setOcultarSigilo] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const r = await relatoriosExternosApi.config();
      setColunasDisp(r.colunas_disponiveis);
      setSelecionadas((cur) => (cur.length ? cur : r.colunas_padrao));
      setClientes(r.clientes || []);
      setEmissoes(r.emissoes);
      setPodeValores(r.pode_ver_valores);
      setErro(null);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar gerador externo.');
    }
  }, []);

  useEffect(() => { void carregar(); }, [carregar]);

  const toggleCol = (id: string) => {
    setSelecionadas((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const filtros = {
    titulo,
    cliente_id: clienteId || undefined,
    data_base: dataBase,
    carteira: carteira || undefined,
    area: area || undefined,
    risco: risco || undefined,
    colunas: selecionadas,
    ocultar_sigilo: ocultarSigilo,
  };

  return (
    <div className="space-y-5">
      {erro && <div className="k-aviso" data-tom="urgente"><AlertTriangle className="w-4 h-4" />{erro}</div>}

      <div className="rounded-2xl border border-black/[0.06] bg-white p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-[#1c2026]">Gerador de Relatório para Clientes e Auditoria Externa</h3>
          <p className="text-xs text-neutral-500">
            Selecione colunas, data-base e controle de sigilo antes de emitir em Excel (.xlsx) ou PDF.
            {!podeValores && ' Seu perfil não inclui visualização de valores financeiros.'}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <label className="text-xs space-y-1 sm:col-span-2">
            <span className="font-medium text-neutral-700">Título do relatório</span>
            <input value={titulo} onChange={(e) => setTitulo(e.target.value)} className="w-full rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs" />
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Data-base</span>
            <input type="date" value={dataBase} onChange={(e) => setDataBase(e.target.value)} className="w-full rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs" />
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Risco</span>
            <select value={risco} onChange={(e) => setRisco(e.target.value)} className="w-full rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs">
              <option value="">Todos</option>
              <option value="provavel">Provável</option>
              <option value="possivel">Possível</option>
              <option value="remota">Remota</option>
            </select>
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Cliente específico</span>
            <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} className="w-full rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs">
              <option value="">Todos os clientes</option>
              {clientes.map((c) => <option key={c.id} value={String(c.id)}>{c.nome}</option>)}
            </select>
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Carteira</span>
            <input value={carteira} onChange={(e) => setCarteira(e.target.value)} placeholder="Opcional" className="w-full rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs" />
          </label>
          <label className="text-xs space-y-1">
            <span className="font-medium text-neutral-700">Área</span>
            <input value={area} onChange={(e) => setArea(e.target.value)} placeholder="Opcional" className="w-full rounded-xl border border-black/10 bg-[#faf9f7] px-3 py-1.5 text-xs" />
          </label>
          <label className="flex items-center gap-2 text-xs text-neutral-700 sm:col-span-2 pt-4">
            <input type="checkbox" checked={ocultarSigilo} onChange={(e) => setOcultarSigilo(e.target.checked)} />
            Ocultar processos com segredo de justiça / sigilo
          </label>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs font-medium text-neutral-700">Colunas incluídas ({selecionadas.length})</span>
          <div className="flex flex-wrap gap-2">
            {colunasDisp.map((c) => {
              const ativa = selecionadas.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => toggleCol(c.id)}
                  className={`rounded-full border px-3 py-1 text-xs cursor-pointer transition ${ativa ? 'bg-[#1c2026] text-white border-[#1c2026]' : 'bg-[#faf9f7] text-neutral-700 border-black/10'}`}
                >
                  {c.rotulo}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <a href={relatoriosExternosApi.exportarUrl({ ...filtros, formato: 'xlsx' })} download onClick={() => setTimeout(() => void carregar(), 1200)} className="sl-btn-claro sl-btn-mini">
            <FileSpreadsheet className="w-3.5 h-3.5" /> Emitir Excel (.xlsx)
          </a>
          <a href={relatoriosExternosApi.exportarUrl({ ...filtros, formato: 'pdf' })} download onClick={() => setTimeout(() => void carregar(), 1200)} className="sl-btn-escuro sl-btn-mini">
            <FileText className="w-3.5 h-3.5" /> Emitir PDF
          </a>
        </div>
      </div>

      <Grupo titulo="Histórico de Emissões">
        {emissoes.length ? (
          <Tabela
            chave={(e) => e.id}
            colunas={[
              { id: 'titulo', titulo: 'Relatório', celula: (e) => e.titulo },
              { id: 'formato', titulo: 'Formato', celula: (e) => <Pilula tom="ok">{e.formato.toUpperCase()}</Pilula> },
              { id: 'data_base', titulo: 'Data-base', celula: (e) => dataBr(e.data_base) },
              { id: 'processos', titulo: 'Processos', celula: (e) => e.total_processos, classe: 'text-right tabular-nums' },
              { id: 'emissor', titulo: 'Emitido por', celula: (e) => `${e.emitido_por_nome || 'Sistema'} · ${dataBr(e.criado_em)}` },
            ]}
            linhas={emissoes}
          />
        ) : (
          <Vazio icone={FileText} titulo="Nenhuma emissão registrada">
            <p className="text-xs text-neutral-500">Emita um relatório acima para registrar no histórico.</p>
          </Vazio>
        )}
      </Grupo>
    </div>
  );
}
