# Rito

**Sistema para escritórios de advocacia.** Prazos, processos, clientes, WhatsApp, agenda e financeiro num lugar só, com o site do escritório junto.

## Instalação rápida

Para testar no seu computador. Precisa só do **Node.js 24+**: não precisa de PostgreSQL nem Docker.

```bash
git clone https://github.com/HROSHEY/rito-sistema-advocacia.git
cd rito-sistema-advocacia/api && npm ci && cp .env.example .env
npm run banco-local        # terminal 1: banco local em arquivo
npm start                  # terminal 2: API em http://127.0.0.1:3000
cd ../painel && npm ci && npm run dev   # terminal 3: painel em http://127.0.0.1:5173
```

Antes do `npm start`, preencha no `api/.env` as duas linhas do banco local:

```bash
DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres?sslmode=disable
DB_PAPEL=rito_app
```

Abra <http://127.0.0.1:5173> e siga o passo a passo para criar o escritório. Para pôr no ar num servidor, com domínio e
HTTPS, siga o **[INSTALAR.md](./INSTALAR.md)**.

## O que o sistema reúne

- **Radar:** o dia do escritório numa tela: prazos, audiências, intimações a ler, andamentos novos e o que está atrasado.
- **Processos:** acompanhamento pelo DataJud (CNJ), intimações do DJEN, prazos contados com o calendário forense de cada
  tribunal, cronograma do processo e acesso ao PJe pelo MNI.
- **Peças e petições:** editor de peças, modelos, legislação e jurisprudência, conferência de citações.
- **Clientes:** ficha completa, CPF/CNPJ validados (inclusive o CNPJ alfanumérico), leads e campanhas.
- **WhatsApp:** caixa de atendimento por setores, vários números, fila, notas internas, respostas rápidas e o Assistente
  Virtual (opcional).
- **Agenda:** semana em grade de horas, audiências, perícias e lembretes ao cliente.
- **Financeiro:** contratos e recebimentos, horas, despesas, faturas e relatórios.
- **Equipe:** cargos com permissão por módulo, chat da equipe e notificações.
- **Site do escritório:** landing pronta dentro das regras da OAB (Provimento 205/2021), editada pelo painel.

## WhatsApp

O jeito de conectar fica no `.env` da API, em `WHATSAPP_PROVEDOR`:

| Modo | Como funciona | Quando usar |
| --- | --- | --- |
| **`simulador`** (padrão) | Nada sai do servidor: um painel de teste faz o papel do celular do cliente. | Conhecer o Rito e testar o atendimento. |
| **`painel`** | O número fica conectado num painel de WhatsApp (WAHA) e o Rito recebe e envia por ele, com uma chave de integração. | Operação com um gateway que você já usa. |
| **`qr`** — não oficial | Login por QR Code, como o WhatsApp Web (`npm install baileys qrcode`). | Teste com número secundário. |

> ⚠️ **O modo `qr` não é a API oficial da Meta.** Os termos do WhatsApp não permitem e o número pode ser bloqueado. Use um
> número de teste.

**Assistente Virtual.** Atende sozinho o contato novo, com ou sem IA: sem IA, entende pelas regras; com IA, entende e
escreve melhor. A IA de cada escritório se escolhe em **Configurações › WhatsApp › IA**: Ollama no próprio servidor
(grátis), Claude, ChatGPT, Gemini ou nenhuma. A equipe pode assumir qualquer conversa e o assistente para na hora.

## Tecnologias

- **API:** Node.js 24, sem framework, módulos ES.
- **Banco:** PostgreSQL 15+ com Row Level Security. Para desenvolver, um banco local em arquivo (PGlite), sem instalar nada.
- **Painel:** React 19, TypeScript, Vite e Tailwind CSS v4.
- **Site:** HTML e CSS estáticos, ligados à API.
- **Integrações:** DataJud (CNJ), DJEN, MNI do PJe, WhatsApp, Meta (Instagram e Lead Ads) e provedores de IA.

## Requisitos

- Node.js 24 ou superior (o `.nvmrc` já aponta).
- Para produção: PostgreSQL 15+ (no servidor ou gerenciado, como Supabase e Neon) e um domínio com HTTPS.
- Chave pública do DataJud, gratuita, para acompanhar os processos.

## Instalação no servidor

O passo a passo completo está no **[INSTALAR.md](./INSTALAR.md)**:

1. **Servidor:** uma VPS com Node.js 24+ e PostgreSQL 15+.
2. **Banco:** um usuário dono do banco e o papel `rito_app`, que separa os escritórios.
3. **API:** `git clone`, `npm ci` e o `.env` preenchido. As tabelas são criadas sozinhas ao subir.
4. **Painel:** `npm run build` e o Caddy servindo tudo com HTTPS automático.
5. **No ar:** o serviço do systemd mantém a API ligada.

### Como atualizar

```bash
cd api && npm run backup     # backup antes de tudo
git pull
cd api && npm ci
cd ../painel && npm ci && npm run build
# reinicie a API: as migrações novas rodam sozinhas ao subir
```

## Primeiro acesso

Na primeira vez que abre, o painel mostra o passo a passo, e a criação da conta já faz parte dele:

1. **Escritório**, **Você** e **Acesso:** os dados do escritório e a conta do responsável, com e-mail e senha forte.
2. **Revisar** e entrar. Depois disso, o cadastro público se fecha; a equipe você cadastra em **Escritório › Equipe**,
   cada um com o seu cargo.

Para ver o sistema cheio de dados de exemplo no computador: `npm run seed`, na pasta `api`.

Para uma demonstração completa (agenda, financeiro, WhatsApp de exemplo, documentos), rode em seguida, com a API
no ar, um PostgreSQL de verdade (o `banco-local` aceita uma conexão só) e, no `.env`, `RITO_SIMULADOR=1`, `RITO_CHAVE_SEGREDOS`
preenchida e `RATE_LIMIT_ESCRITA=1000`: `npm run seed:demo`. Apague esse limite depois. Não use com dados reais.

## Comandos disponíveis

Na pasta **`api/`**:

| Comando | Uso |
| --- | --- |
| `npm start` | Sobe a API (e roda as migrações pendentes). |
| `npm run banco-local` | Banco de desenvolvimento em arquivo, sem instalar PostgreSQL. |
| `npm test` | Roda os 310 testes, inclusive a bateria de ataque. |
| `npm run seed` | Preenche um escritório de exemplo. |
| `npm run seed:demo` | Completa o escritório de exemplo para apresentações. |
| `npm run backup` / `npm run restaurar` | Backup cifrado do banco e dos documentos, e a volta dele. |
| `npm run legislacao` | Baixa a base de legislação usada pelas peças. |
| `npm run segredos:trocar` | Troca a chave que cifra as chaves de API guardadas no banco. |

Na pasta **`painel/`**:

| Comando | Uso |
| --- | --- |
| `npm run dev` | Painel em desenvolvimento, com o `/api` encaminhado para a API. |
| `npm run build` | Confere os tipos e gera o painel de produção em `dist/`. |
| `npm run typecheck` | Só confere os tipos TypeScript. |

## Estrutura do projeto

```text
api/              API em Node.js, migrações do banco, integrações e testes
api/migracoes/    Evolução do banco, uma migração por arquivo
api/src/          Regras de negócio: radar, processos, WhatsApp, peças, financeiro...
api/testes/       Testes automatizados (node --test)
painel/           Painel em React
painel/src/ui/    Kit visual do painel (componentes e cores)
landing/          Site do escritório
marca/            Símbolo, mascote e cores
```

## Dados e segurança

- **Cada escritório isolado no banco:** Row Level Security no PostgreSQL. A aplicação roda com um papel sem privilégios e
  se recusa a subir se o usuário do banco passar por cima da RLS.
- **Permissão no servidor:** esconder um menu no painel é só conveniência; quem decide o que cada cargo vê e faz é a API.
- **Segredos cifrados:** chaves de API guardadas pelo painel ficam cifradas com a `RITO_CHAVE_SEGREDOS`.
- **Backup cifrado** (AES-256-GCM) do banco e dos documentos, com conferência de cada arquivo na restauração.
- **LGPD e auditoria:** registro de quem fez o quê e ficha completa do cliente para entregar a ele, só para quem tem o cargo.
- **Não publique** `.env`, a pasta do banco local, os documentos privados, sessões do WhatsApp nem prints com dados de
  clientes em commits, issues ou PRs.

## Documentação relacionada

- [INSTALAR.md](./INSTALAR.md): instalar no servidor do escritório.
- [api/README.md](./api/README.md): rotas, monitoramento, DJEN, WhatsApp, MNI, backup.
- [painel/README.md](./painel/README.md): rodar o painel e os erros comuns.
- [landing/README.md](./landing/README.md): publicar o site do escritório.
- [CREDITOS.md](./CREDITOS.md): projetos, APIs, fontes e fotos usados.

## Licença

[MIT](./LICENSE).
