import { useState, type FormEvent } from 'react';
import { authApi, ErroApi, type SessaoRito } from '../lib/api';

const UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG',
  'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SE', 'SP', 'TO',
];

export function TelaOnboarding({
  sessao,
  onConcluido,
  onSair,
}: {
  sessao: SessaoRito;
  onConcluido: (s: SessaoRito) => void;
  onSair: () => void;
}) {
  const [etapa, setEtapa] = useState<1 | 2>(1);
  const [nome, setNome] = useState(sessao.usuario.nome);
  const [email, setEmail] = useState(sessao.usuario.email);
  const [oab, setOab] = useState(sessao.usuario.oab || '');
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmaSenha, setConfirmaSenha] = useState('');

  const [escritorio, setEscritorio] = useState(sessao.conta.nome);
  const [uf, setUf] = useState('SP');
  const [modoOperacao, setModoOperacao] = useState<'escritorio' | 'individual'>('escritorio');

  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  function avancar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!nome.trim()) return setErro('Informe o seu nome completo.');
    if (!email.trim() || !email.includes('@')) return setErro('Informe um e-mail válido.');
    if (novaSenha) {
      if (novaSenha.length < 8) return setErro('A nova senha deve ter pelo menos 8 caracteres.');
      if (novaSenha !== confirmaSenha) return setErro('A confirmação da senha não confere.');
    }
    setEtapa(2);
  }

  async function concluir(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!escritorio.trim()) return setErro('Informe o nome do escritório.');
    setSalvando(true);
    try {
      const atualizado = await authApi.onboarding({
        nome: nome.trim(),
        email: email.trim(),
        oab: oab.trim() || undefined,
        ...(novaSenha ? { nova_senha: novaSenha } : {}),
        escritorio: escritorio.trim(),
        uf,
        modo_operacao: modoOperacao,
      });
      onConcluido(atualizado);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível concluir o onboarding.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#f5f5f3] flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 sm:p-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <span className="inline-block text-xs font-medium px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 mb-2">
              Primeiro acesso · Etapa {etapa} de 2
            </span>
            <h1 className="text-xl font-semibold text-neutral-900">
              Boas-vindas ao Rito
            </h1>
            <p className="text-sm text-neutral-500 mt-0.5">
              Confirme seus dados de acesso e personalize seu escritório antes de começar.
            </p>
          </div>
          <button
            type="button"
            onClick={onSair}
            className="text-xs text-neutral-500 hover:text-neutral-800 underline"
          >
            Sair
          </button>
        </div>

        {erro && (
          <div className="mb-4 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
            {erro}
          </div>
        )}

        {etapa === 1 ? (
          <form onSubmit={avancar} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Nome completo</label>
              <input
                type="text"
                required
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">E-mail de login</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">OAB (opcional)</label>
                <input
                  type="text"
                  placeholder="Ex.: 123456/SP"
                  value={oab}
                  onChange={(e) => setOab(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-neutral-100">
              <p className="text-xs font-medium text-neutral-700 mb-2">
                Definir nova senha definitiva (opcional se já estiver usando sua senha)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="password"
                  placeholder="Nova senha (mín. 8 caracteres)"
                  value={novaSenha}
                  onChange={(e) => setNovaSenha(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
                />
                <input
                  type="password"
                  placeholder="Confirmar nova senha"
                  value={confirmaSenha}
                  onChange={(e) => setConfirmaSenha(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                className="rounded-lg bg-neutral-900 text-white px-4 py-2 text-sm font-medium hover:bg-neutral-800"
              >
                Continuar
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={concluir} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Nome do escritório</label>
              <input
                type="text"
                required
                value={escritorio}
                onChange={(e) => setEscritorio(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Estado (UF) — fuso horário e feriados</label>
              <select
                value={uf}
                onChange={(e) => setUf(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-neutral-900"
              >
                {UFS.map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1.5">Modo de operação</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setModoOperacao('escritorio')}
                  className={`text-left rounded-xl border p-3 transition ${
                    modoOperacao === 'escritorio'
                      ? 'border-neutral-900 bg-neutral-50 ring-1 ring-neutral-900'
                      : 'border-neutral-200 hover:border-neutral-300'
                  }`}
                >
                  <div className="text-sm font-medium text-neutral-900">Escritório</div>
                  <div className="text-xs text-neutral-500 mt-0.5">
                    Equipe com distribuição de prazos e dupla conferência por outro advogado.
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setModoOperacao('individual')}
                  className={`text-left rounded-xl border p-3 transition ${
                    modoOperacao === 'individual'
                      ? 'border-neutral-900 bg-neutral-50 ring-1 ring-neutral-900'
                      : 'border-neutral-200 hover:border-neutral-300'
                  }`}
                >
                  <div className="text-sm font-medium text-neutral-900">Individual</div>
                  <div className="text-xs text-neutral-500 mt-0.5">
                    Advocacia autônoma com fluxo simplificado e conferência própria.
                  </div>
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setEtapa(1)}
                className="text-sm text-neutral-600 hover:text-neutral-900"
              >
                Voltar
              </button>
              <button
                type="submit"
                disabled={salvando}
                className="rounded-lg bg-neutral-900 text-white px-5 py-2 text-sm font-medium hover:bg-neutral-800 disabled:opacity-50"
              >
                {salvando ? 'Salvando...' : 'Concluir e acessar o Rito'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
