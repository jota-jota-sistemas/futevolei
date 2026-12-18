# futevôlei

Site que lista campeonatos de futevôlei em um feed vertical de fotos, estilo Instagram.

🔗 **Site publicado:** https://jota-jota-sistemas.github.io/futevolei/

> Este README é a **documentação viva** do projeto: toda decisão de produto, arquitetura e design fica registrada aqui conforme a gente discute.

---

## Visão do produto

Uma vitrine de campeonatos de futevôlei. O usuário rola um feed vertical de fotos (como no Instagram), onde cada campeonato é um card com foto em destaque, nome, data e local.

### Escopo por fase

| Fase | O que entrega |
|------|---------------|
| **Fase 1 (atual)** | Vitrine estática. Feed vertical de campeonatos. Só o dono cadastra (editando dados no projeto). Sem login. |
| **Fase 2** | Painel de administração (perfis de admin cadastram campeonatos sem mexer em código). Login de usuários. Salvar/favoritar campeonato. |
| **Fase 3 (futuro)** | Inscrição direta no campeonato pelo site. |

---

## Decisões tomadas

Registro das decisões discutidas, com a data e o porquê.

### 2026-11-07 — Definições iniciais

- **Público / dispositivo:** mobile-first. A maior parte do acesso será pelo celular.
- **Quem cadastra campeonatos:** na Fase 1, apenas o dono (dados versionados no projeto). Na Fase 2, perfis de administrador por um painel.
- **Frequência de atualização:** baixa — cerca de uma atualização por semana.
- **Autenticação:** não há login na Fase 1. Entra na Fase 2 (para admin e para o usuário salvar campeonatos).
- **Layout:** feed **vertical** estilo Instagram — um card de campeonato por vez, foto em destaque, rolagem vertical.
- **Modelo de arquitetura:** começar com a **Opção A (site estático)** para colocar no ar rápido e barato; migrar para a **Opção B (frontend + backend-as-a-service)** na Fase 2.

### Arquitetura — decisão

- **Stack escolhida: [Astro](https://astro.build/).**
  - **Por quê:** Astro gera um site estático muito rápido (ótimo para mobile e para uma vitrine de imagens) e, quando chegar a Fase 2, suporta rotas de servidor e integração com backend **sem reescrever o front**. Isso evita retrabalho na migração Opção A → Opção B.
  - **Alternativa descartada por ora:** HTML/CSS/JS puro — simples hoje, mas a migração para a Fase 2 (login, admin, salvar) seria praticamente um recomeço.
  - **Backend da Fase 2 (planejado):** Supabase (banco Postgres + autenticação + storage de imagens).

---

## Stack e custos

**Astro é um framework web open source (licença MIT), gratuito — não é um serviço de cloud nem tem mensalidade.** Ele fica na mesma categoria de Next.js ou SvelteKit: instala-se via `npm` e roda na própria máquina durante o desenvolvimento. Foi feito para sites focados em conteúdo e imagem: por padrão gera HTML estático leve e só adiciona JavaScript onde é necessário, o que o deixa rápido no celular (nossa prioridade).

> Observação: existe a empresa que mantém o Astro e também vende produtos de hospedagem. O **framework**, porém, pode ser usado com qualquer hospedagem (ou nenhuma, rodando local) sem custo. Não há obrigação de contratar nada para usar o Astro.

| Item | O que é | Custo |
|------|---------|-------|
| **Astro** | Framework usado para construir o site | Grátis (open source) |
| **Hospedagem** (Netlify / Vercel / GitHub Pages) | Onde o site fica no ar para o público | Plano gratuito atende a Fase 1 |
| **Supabase** (só na Fase 2) | Banco Postgres + autenticação + storage de fotos | Plano gratuito para começar |

**Conclusão:** a Fase 1 pode ir ao ar com custo zero (Astro grátis + hospedagem no plano gratuito). Custo só tende a aparecer se o site crescer muito em acessos ou volume de dados.

---

## Arquitetura

### Fase 1 (atual) — site estático

```
┌──────────────────────────────────────────┐
│                 Navegador                  │
│         (feed vertical de campeonatos)     │
└──────────────────────────────────────────┘
                     ▲
                     │  HTML/CSS/JS estático
                     │
┌──────────────────────────────────────────┐
│                   Astro                    │
│  - páginas (.astro)                        │
│  - componentes (CampeonatoCard, Feed...)   │
│  - dados: src/data/campeonatos.json        │  ← fonte da verdade na Fase 1
│  - imagens: public/ ou src/assets          │
└──────────────────────────────────────────┘
                     │
                     ▼
            Deploy estático (Netlify / Vercel / GitHub Pages)
```

**Fonte dos dados:** um arquivo `campeonatos.json` no projeto. Atualizar um campeonato = editar o arquivo e publicar.

> **Histórico:** esta seção descreve a Fase 1. Hoje os eventos vêm da tabela `campeonatos` do Supabase, consultada no build (veja "Eventos no banco de dados" mais abaixo).

**Modelo de dados de um campeonato (rascunho):**

```json
{
  "id": "aberto-de-verao-2026",
  "nome": "Aberto de Verão 2026",
  "data": "2026-12-15",
  "local": "Praia de Copacabana, Rio de Janeiro",
  "foto": "/campeonatos/aberto-de-verao-2026.jpg",
  "descricao": "Campeonato aberto, categorias masculina e feminina.",
  "instagram": "@perfil_do_evento",
  "categorias": ["Open", "Amador", "Feminino"],
  "inscricao": "https://inscricao-do-evento.com/"
}
```

> O campo `instagram` é **opcional**. Aceita `@usuario`, `usuario` ou a URL completa. Quando presente, a página de detalhe exibe um botão "Ver no Instagram"; quando ausente, o botão não aparece.
>
> O campo `categorias` é **opcional** (lista de strings). Quando presente, o card e a página de detalhe exibem chips de categoria; quando ausente, o bloco não aparece — nenhuma categoria é inventada a partir da descrição.
>
> O campo `inscricao` é **opcional**. Deve ser uma URL completa (`http://` ou `https://`) da página de inscrição. Quando presente e válida, a página de detalhe exibe um botão "Inscreva-se"; valores vazios ou sem o esquema http(s) são ignorados e o botão não aparece.
>
> O campo `foto` pode ficar vazio (`""`). Nesse caso o card da home já não exibe imagem e a página de detalhe **omite o bloco de imagem** e mostra só os demais dados — nunca uma imagem quebrada nem um espaço vazio.

### Fase 2 e 3 (planejadas) — backend, autenticação e tempo real

**Decisão de arquitetura:** front estático + Supabase como backend. A hospedagem do site migra do GitHub Pages para a **Vercel** quando forem necessárias funções de servidor. O Supabase **não** hospeda o site — cuida apenas do backend.

**Quem faz o quê**

| Camada | Serviço |
|---|---|
| Site / frontend (páginas, imagens) | Vercel (hoje: GitHub Pages) |
| Funções de servidor (segredos, validações sensíveis) | Vercel (serverless) |
| Banco de dados (usuários, inscrições, resultados) | Supabase (Postgres) |
| Login (Google / e-mail) | Supabase Auth |
| Perfis e permissões (ex.: só organizador altera placar) | Supabase + Row Level Security (RLS) |
| Placar ao vivo (tempo real) | Supabase Realtime |

**Custos (faixas típicas — confirmar nos sites oficiais)**

- Início: **US$ 0/mês** (planos free de Vercel + Supabase).
- Produção com eventos: **~US$ 25–45/mês** (Supabase Pro; Vercel Pro se necessário).
- Entre campeonatos: **~zero** (escala por uso).

**Capacidade alvo: ~200 usuários simultâneos no pico**

- Hospedagem/CDN: aguenta milhares de leitores — nunca é o gargalo.
- Supabase Free: ~até 200 conexões realtime simultâneas (cobre piloto, fica no limite).
- Supabase Pro (~US$ 25): ~500 conexões realtime — folga confortável para os 200.
- Números de ordem de grandeza; confirmar com teste de carga antes de um evento grande.

**Login:** "login com Instagram" foi **descartado** — a API foi descontinuada pela Meta, exige App Review demorado e entrega poucos dados úteis. Caminho adotado: **Google + e-mail** via Supabase Auth.

**Placar ao vivo — por que precisa de backend:** o frontend exibe o placar, mas um navegador não consegue avisar os outros quando o placar muda. O **Supabase Realtime** é o intermediário que empurra a mudança para todos os clientes conectados. A permissão de "só o organizador altera o placar" é garantida por **RLS no banco** (regra no servidor, à prova de burla pelo frontend).

**Sequência de implementação**

1. **Fase 2a — Fundação:** migrar para Supabase, login Google, banco de usuários/perfis.
2. **Fase 2b — Inscrição** em campeonato (pessoa logada se inscreve).
3. **Fase 3 — Chaveamento e placar ao vivo** (realtime), feito por último por ser o mais complexo.

---

## Layout

Mobile-first, feed vertical estilo Instagram.

```
┌─────────────────────┐
│ LOGO futevôlei   ⌕  │  ← header fixo
├─────────────────────┤
│  ┌───────────────┐  │
│  │               │  │
│  │   FOTO grande │  │  ← um card por campeonato
│  │               │  │
│  └───────────────┘  │
│  Nome do campeonato │
│  📅 data  📍 local  │
│  ♡  (salvar - fase2)│
├─────────────────────┤
│  ┌───────────────┐  │
│  │   FOTO grande │  │  ← próximo card
│  └───────────────┘  │
│  Nome do campeonato │
│   ...feed vertical  │
└─────────────────────┘
```

- **Header fixo** com logo e (futuramente) busca.
- **Feed vertical** rolável: um card de campeonato por "tela", foto em destaque.
- **Card:** foto + nome + data + local. Ícone de salvar (♡) aparece já no layout, mas fica **inativo até a Fase 2**.

---

## Como rodar

Pré-requisitos: Node.js 22.23.4+ e npm (exigência do Astro 7).

```bash
npm install     # instala dependências (primeira vez)
npm run dev     # sobe o servidor local em http://localhost:4321
npm run build   # gera o site estático em dist/
npm run preview # visualiza o build de produção localmente
```

## Estrutura do projeto

```
futevolei/
├─ public/
│  ├─ favicon.svg
│  └─ campeonatos/              # imagens dos campeonatos (trocar pelos arquivos reais)
├─ src/
│  ├─ components/
│  │  ├─ Header.astro           # cabeçalho fixo (logo + busca futura)
│  │  ├─ Feed.astro             # lê os dados, ordena por data e monta o feed
│  │  └─ CampeonatoCard.astro   # card clicável (foto, nome, data, local) → leva ao detalhe
│  ├─ data/
│  │  └─ campeonatos.json       # FONTE DA VERDADE na Fase 1
│  ├─ layouts/
│  │  └─ Layout.astro           # HTML base, estilos globais, tema claro/escuro
│  ├─ pages/
│  │  ├─ index.astro            # página inicial (monta o Feed)
│  │  └─ campeonatos/
│  │     └─ [id].astro          # página de detalhe (uma por campeonato, via id)
│  ├─ utils/
│  │  └─ url.ts                 # helpers: comBase, instagramUrl, formatarData
│  └─ types.ts                  # tipo Campeonato
├─ astro.config.mjs
├─ package.json
└─ tsconfig.json
```

## Arquitetura de código / onde mexer

O projeto segue o princípio de **separação de responsabilidades**: dados, apresentação e lógica ficam em lugares distintos, cada um com uma única função. Uma mudança num lugar não causa efeito colateral inesperado em outro.

### Fluxo dos dados

```
campeonatos.json  →  Feed.astro  →  CampeonatoCard.astro  →  HTML na tela
   (dados)           (lógica)        (apresentação)
```

### Camadas e padrões

1. **Dados separados do código** (`src/data/campeonatos.json`) — a *fonte da verdade única* (single source of truth). Os campeonatos não estão escritos dentro do HTML; ficam isolados neste arquivo. Para adicionar um campeonato, mexe-se só aqui.

2. **Componente reutilizável** (`CampeonatoCard.astro`) — *padrão de componentes*. A aparência de "um campeonato" é escrita uma vez e reaproveitada para cada item. Mudar o visual de todos os cards = editar só este arquivo. O card recebe os dados de fora via **props** (`Astro.props`) e não sabe quantos campeonatos existem nem de onde vêm — só sabe desenhar o que recebe.

3. **Composição / orquestração** (`Feed.astro`) — pega os dados, aplica a lógica (ordenar por data) e gera um card por campeonato com `.map()`. Regras de "como a lista se comporta" (ordem, filtros, agrupamento) ficam aqui.

4. **Layout como molde** (`Layout.astro`) — *padrão de template*. Define a estrutura HTML comum (cabeçalho, estilos globais, tema claro/escuro) e deixa um `<slot />` onde cada página encaixa seu conteúdo.

### Onde mexer para cada tipo de mudança

| Você quer... | Mexe em... |
|--------------|-----------|
| Adicionar/editar/remover um campeonato | tabela `campeonatos` (via `supabase/seed-eventos.sql`; ver "Eventos no banco de dados") |
| Mudar a aparência dos cards | `src/components/CampeonatoCard.astro` |
| Mudar a página de detalhe do campeonato | `src/pages/campeonatos/[id].astro` |
| Mudar a ordem ou filtrar a lista | `src/components/Feed.astro` |
| Mudar cabeçalho, logo, cores globais, tema | `src/components/Header.astro` e `src/layouts/Layout.astro` |
| Criar uma nova página (ex.: "Sobre") | novo arquivo em `src/pages/` |

> Esses padrões (componente, props, template, fonte da verdade única) são reconhecidos no mercado e aparecem em praticamente todo framework moderno (React, Vue, Svelte).

## Eventos no banco de dados

A **home, a lista, o detalhe, o perfil de jogador, o organizar e o acompanhar** leem os eventos da tabela `campeonatos` (e `categorias`) do Supabase. A consulta acontece **a cada acesso** (`src/utils/eventos-db.ts`): essas páginas são **sob demanda** (`export const prerender = false`, com o adaptador `@astrojs/vercel`) e o CDN da Vercel as guarda por ~60 s (`src/utils/cache-http.ts`). Só as páginas sem dados de eventos continuam estáticas.

```
coletar:torneios  →  src/data/torneios.json  ┐
                                              ├→  gerar:seed-eventos  →  supabase/seed-eventos.sql  →  SQL Editor  →  banco  →  site (lido a cada acesso)
src/data/campeonatos.json (formato antigo)   ┘
```

```bash
npm run coletar:torneios       # reabre o calendário com Playwright e sobrescreve src/data/torneios.json
npm run gerar:mapa-ids-eventos # (só se mudou o conjunto de eventos) refaz scripts/mapa-ids-eventos.json
npm run gerar:seed-eventos     # gera supabase/seed-eventos.sql a partir dos JSON e do mapa de ids
```

**Para publicar eventos novos:** colete, gere o seed e rode `supabase/seed-eventos.sql` no SQL Editor. Não precisa de deploy: o evento aparece em até ~1 minuto.

### Banco

- `supabase/migracao-eventos.sql` (idempotente; o mesmo bloco está no fim de `schema.sql`) deixa a tabela `campeonatos` no formato do `torneios.json`: `data_fim`, `cidade`, `uf`, `endereco`, `preco`, `preco_texto`, `inscricao`, `fonte`, `id_origem`, `ativo`, `listado` e `atualizado_em`. `local`, `foto` e `descricao` deixam de ser obrigatórios, e `local` fica só como texto de apoio de linhas antigas.
- `ativo = false` arquiva o evento (some de tudo). `listado = false` mantém o evento ativo, mas fora da home e sem página de detalhe: é o caso dos eventos organizados à mão que não vêm do calendário (têm só organizar e acompanhar).
- A leitura pública mostra só eventos `ativo`. A escrita pela API é de administradores (`eh_admin()`) e de **organizadores, só nos eventos em que são donos** (ver "Organizadores"): o conteúdo entra pelo seed (SQL Editor) ou pela área `/gerenciar_campeonatos`.
- **Gerenciar campeonatos:** `supabase/migracao-gerenciar-campeonatos.sql` (idempotente; o mesmo bloco está no fim de `schema.sql`) cria as policies `campeonatos_select_admin` (o admin lê também os arquivados) e `campeonatos_escrita_admin`. **Aplique no SQL Editor do Supabase** antes de usar a área; sem ela a gravação é recusada pelo RLS. Excluir um campeonato apaga em cascata categorias, duplas, chaveamentos e jogos, por isso a tela só exclui quando o campeonato não tem categorias; com categorias, ele é arquivado.
- **Ciclo de vida do campeonato (Iniciar campeonato):** `supabase/migracao-status-campeonato.sql` (idempotente; o mesmo bloco está no fim de `schema.sql`) cria `campeonatos.status` com `rascunho` (padrão de todo campeonato novo), `em_andamento` e `finalizado`. **Aplique no SQL Editor antes do deploy desta versão**: o site passa a ler `status` e a consulta falha sem a coluna. Nos campeonatos que já existem, o backfill roda uma única vez (quando a coluna é criada): todos os jogos concluídos viram `finalizado`, com chaveamento viram `em_andamento` e os demais ficam `rascunho`; assim nada que o público já via some. As regras estão em `src/domain/campeonatos/status.ts` e a escrita em `campeonatoStore` (`iniciar`, `voltarParaRascunho`, `finalizar`, sempre com update condicional ao estado lido).
  - **Rascunho:** o organizador monta e refaz sorteios e chaves; em "Acompanhar partidas" o público vê só "O chaveamento será liberado quando o campeonato começar", e o botão "Acompanhar partidas" some da página do evento.
  - **Em andamento** (botão "Iniciar campeonato" na tela de organizar, exige ao menos um chaveamento): o chaveamento fica visível ao público. O organizador **continua podendo regenerar e editar as chaves**; o estado não trava nada. "Voltar para rascunho" só vale enquanto nenhum placar foi lançado.
  - **Finalizado** (botão "Finalizar campeonato", manual): só vale com **todos os jogos e finais decididos** (inclusive a disputa de 3º lugar). Com pendência, a tela lista as categorias que faltam e nada é gravado. Ao finalizar, uma única escrita grava o estado, `finalizado_em` e o **resumo do campeonato** (`campeonatos.resumo`, jsonb): totais (categorias, duplas, jogos disputados, W.O.), a campeã e o ranking final de cada categoria; as colocações das duplas (`duplas.colocacao`) são regravadas junto. O resumo aparece na tela de organizar e na página pública do evento (`/campeonatos/[id]`). O organizador pode **reabrir** o campeonato (volta a "Em andamento" e o resumo é apagado; ele é gerado de novo ao finalizar). Campeonatos finalizados antes desta versão não têm resumo: reabra e finalize de novo para gerá-lo.
  - **Migração da finalização:** `supabase/migracao-finalizacao-campeonato.sql` (idempotente e aditiva; o mesmo bloco está no fim de `schema.sql`) cria `campeonatos.finalizado_em` e `campeonatos.resumo`. **Aplique no SQL Editor antes do deploy desta versão**: finalizar e reabrir gravam essas colunas e falham sem elas. A leitura pública do resumo tolera a ausência das colunas (o bloco só não aparece). Código: `src/domain/campeonatos/resumo.ts` (cálculo, puro), `campeonatoStore.finalizar`/`reabrir`/`obterResumo` e `src/scripts/resumo-campeonato.ts` (desenho).
  - O bloqueio é só de interface: não há RLS por estado, então chaveamentos e jogos de um rascunho continuam legíveis pela API pública.
- **Ranking no celular e compartilhar no Instagram (story):** o ranking final fica em `src/styles/ranking-final.css` (antes estava duplicado nas duas páginas). Em tela larga continua tabela; **em tela estreita (até 640 px) cada linha vira um cartão** (posição, dupla, resultado, vitórias e pontos, e o botão), sem rolagem lateral e com alvos de toque de 44 px.
  - **Compartilhar:** cada linha do ranking (em "Acompanhar partidas" e na organização) tem o botão "Compartilhar". Ele abre uma prévia com a **imagem de story 1080 × 1920** da dupla (medalha ouro/prata/bronze no pódio, posição, "de N duplas", atletas, categoria, evento, local e data, vitórias e pontos, logo). Tudo é desenhado **no navegador** (canvas): nenhuma imagem sai do aparelho e não há serviço externo.
  - **Entrega:** no celular, "Compartilhar" usa o Web Share com o arquivo; na folha do aparelho a pessoa escolhe **Instagram › Story**. Onde não há Web Share (computador, alguns navegadores) fica "Baixar imagem", com a dica de publicar pelo app. A imagem é gerada **antes** de o botão aparecer, porque o navegador só aceita compartilhar logo depois de um toque.
  - **Código:** `src/domain/ranking/story.ts` (textos, tema, nome do arquivo e quebra de linha, puro), `src/components/ranking/storyCanvas.ts` (desenho; o conteúdo fica na zona segura do Instagram, de y 250 a 1670), `compartilhar.ts` (Web Share, download e o diálogo acessível: foco preso, Esc, foco de volta ao botão) e `abrirStory.ts` (liga tudo). A logo é `public/logo-pingo-ftv-claro.png`; sem ela o story usa o texto "PINGO FTV".
- **Disputa de terceiro lugar:** o chaveamento ganha um jogo entre os **perdedores das duas semifinais** (sem opção de desligar; sem mudança de banco). Existe na **eliminação simples** (inclusive o mata-mata depois da fase de grupos), a partir de 4 duplas, e na **dupla eliminação com semifinais cruzadas** (5+ duplas), onde antes os dois eliminados dividiam o 3º lugar. Nas chaves pequenas de dupla eliminação a final da chave de perdedores já define o 3º, então não há jogo extra. Com 3 duplas um dos lados é bye e o perdedor da única semifinal jogada fica com o 3º.
  - **Modelo:** `src/domain/bracket/terceiro.ts`. O jogo usa o id fixo `terceiro-lugar`, no mesmo lado e rodada da final, na `ordem` 1 (cabe nas colunas atuais). Quem decide "é o 3º lugar?" é só `ehTerceiroLugar`; a progressão encaminha o perdedor da semifinal (qualquer lado) e **nunca** trata esse jogo como a final (não define a campeã).
  - **Ranking e colocação:** quem vence é "Terceira colocada" (3º) e quem perde é "Quarta colocada" (4º); o jogo conta como disputado (vitória e pontos). Enquanto a disputa não é decidida, os dois perdedores de semifinal seguem empatados em 3º. A colocação gravada (`duplas.colocacao`) é regravada sempre que o ranking muda, inclusive só pelo jogo de 3º (`colocacoesMudaram`).
  - **Telas e fila:** o card leva o rótulo "Disputa de 3º lugar" e fica na coluna da final; a fila mostra "Jogo N · 3º lugar" e o jogo de 3º é numerado **antes da final**. A tela cheia do jogo informa "O perdedor disputa o 3º lugar" nas semifinais.
  - **Chaves já geradas** não ganham o jogo (continuam com o empate em 3º); ele aparece ao gerar a chave de novo. W.O., dupla tardia e correção de resultado funcionam com o jogo normalmente (corrigir uma semifinal limpa o jogo de 3º, como limpa qualquer jogo que dependia dela).
- **Duplas em W.O. / desistência:** `supabase/migracao-duplas-wo.sql` (idempotente e aditiva; o mesmo bloco está no fim de `schema.sql`) cria `duplas.wo_em` (quando a dupla saiu) e `jogos.wo` (jogo decidido por W.O.). **Aplique no SQL Editor antes do deploy desta versão**: ao salvar jogos o site grava `wo`, e a gravação falha sem a coluna.
  - **Como funciona:** com o chaveamento gerado, cada dupla ganha o botão "W.O." na lista de duplas da organização (abra a lista; pede confirmação e **não tem desfazer**). Vale para campeonato em andamento e em rascunho com chaveamento; em `finalizado` e em categoria sem chaveamento não vale (nesta, a dupla é removida como antes).
  - **Regras** (`src/domain/bracket/wo.ts` e `resolverWOs` em `progression.ts`): os jogos já decididos continuam valendo; os pendentes da dupla viram vitória do adversário (`wo = true`), que avança em cascata. Na dupla eliminação, a dupla em W.O. que perde na chave de vencedores cai na de perdedores e perde de novo. Na fase de grupos o jogo pendente vale 6 x 0 (constantes em `progression.ts`) e a dupla fica no grupo; se ela se classificar, perde a estreia do mata-mata. Se as duas duplas de um jogo estão em W.O., avança a de melhor seed. Um jogo decidido por W.O. não é reeditado por placar e não recebe número na fila de jogos.
  - **Ranking:** jogo por W.O. não conta vitória nem pontos, e quem saiu por W.O. fica atrás de quem foi eliminada em campo na mesma fase (a etapa sai com "(W.O.)").
  - **Gravação:** `bracketStore.marcarDuplaWO` grava `duplas.wo_em` e só os jogos alterados (sem apagar nada). Se cair no meio, repetir a ação completa o que faltou. Ao **gerar o chaveamento de novo**, a dupla em W.O. continua fora do novo sorteio.
- **Dupla tardia (inscrição depois do sorteio):** com o chaveamento gerado, inscrever uma dupla no formulário **inclui a dupla na chave** (antes ela só entrava na lista). Sem mudança de banco.
  - **Como:** em `src/domain/bracket/tardia.ts`. Recupera o seed de cada dupla pela 1ª rodada (o sorteio aleatório não grava seeds, mas a posição segue `ordemDeSlots(S)`), dá à dupla nova o **último seed** (na ordem clássica isso tira a vaga de um bye: o melhor cabeça que avançava sem jogar passa a enfrentá-la), gera a chave de novo e **reaplica, na ordem em que foram lançados, os resultados já registrados**. Com o mesmo tamanho de chave, ids e estrutura não mudam; W.O., números de jogo e placares ao vivo são preservados.
  - **Quando a vaga não basta:** se a chave está cheia (a dupla exigiria uma chave maior) ou algum resultado não teria onde voltar (por exemplo, a dupla que estava com o bye já jogou), a tela mostra o que acontece gerando a chave de novo e **pede uma confirmação mais forte** ("Gerar a chave de novo e incluir"): a chave passa para o tamanho seguinte e/ou a lista de resultados que serão apagados aparece antes (cada resultado volta para o jogo com as mesmas duas duplas, se houver; o que não tem onde voltar é listado). A store só aceita perder o que a pessoa viu (`maxPerdas`); se alguém lançar um placar no meio, recusa. Se a regravação cair no meio, a chave anterior é restaurada e a dupla recém-criada é desfeita (`TARDIA_SEM_VAGA` / `TARDIA_PERDERIA_RESULTADOS` são os motivos nas recusas sem confirmação).
  - **Fase de grupos:** a dupla entra no **menor grupo** (empate: o de menor índice) e ganha um jogo contra cada membro dele; nada do que já foi lançado muda. Jogos novos contra dupla em W.O. já nascem decididos a favor da nova. Vale enquanto o mata-mata não foi gerado; depois, a fase de grupos está encerrada (`TARDIA_BLOQUEADA`, que também vale para campeonato finalizado e sem chaveamento). A gravação insere a entrada em `grupo_duplas` e só os jogos novos.
  - **Tela:** antes de gravar, o painel mostra onde a dupla cai ("Ana & Bia enfrenta Cris & Duda no Jogo 4"). Dupla cadastrada depois do sorteio e ainda fora da chave (por exemplo, colada em lote) aparece com o selo "fora da chave" e o botão "Incluir".
  - **Gravação:** `bracketStore.incluirDuplasTardias` cria a dupla, grava o seed definitivo e só os jogos alterados (sem apagar nada).
- `supabase/seed-eventos.sql` é **gerado, não edite à mão**. Reexecutá-lo sobrescreve os dados do evento pelos do `torneios.json`; as categorias existentes não são tocadas (só entram as que ainda faltam, sem diferenciar maiúsculas).
- **Ids:** evento que existe nas duas fontes (formato antigo e `torneios.json`) usa o id do `campeonatos.json`, porque categorias e chaveamentos já criados apontam para ele; o id que o coletor gera fica em `id_origem`. Evento só do `torneios.json` mantém o id do coletor (`AAMMDD_cidade_nome`). O pareamento está em `scripts/mapa-ids-eventos.json` (32 pares, 10 eventos só do formato antigo) e um teste confere que ele bate com o cálculo.

### Atenção (impactos)

1. **O site depende do Supabase em tempo de execução, não mais no build.** Exige `PUBLIC_SUPABASE_URL` e `PUBLIC_SUPABASE_ANON_KEY` nas variáveis do projeto na Vercel. Se a consulta falhar, a página responde com erro (o build não é afetado). Com o CDN, uma falha curta do banco não derruba páginas já em cache.
2. **Mudou no banco, aparece em até ~1 minuto** (cache `s-maxage=60`, com `stale-while-revalidate` de 5 min), sem novo deploy.
3. **Ordem de entrega:** aplicar `migracao-eventos.sql` e rodar `seed-eventos.sql` antes de publicar o código que lê a tabela; depois, `migracao-status-campeonato.sql` antes de publicar o ciclo de vida do campeonato, `migracao-duplas-wo.sql` antes de publicar o W.O. de duplas e `migracao-finalizacao-campeonato.sql` antes de publicar a finalização com resumo.
4. **Links antigos:** nos eventos que já existiam no formato antigo o detalhe passa a usar o id curto (por exemplo `/campeonatos/261113_ibitinga_posto016`). A página redireciona (301) o id longo do coletor (`id_origem`) para o novo endereço.
5. **Botão "Acompanhar partidas":** aparece quando o evento tem algum chaveamento gerado no banco **e o campeonato já foi iniciado** (vale em até ~1 minuto). A página de acompanhar existe para todo evento listado que tenha categorias, de qualquer data.
6. **Organizar e acompanhar** agora também leem o banco: todos os eventos ativos têm organizar (inclusive os 15 que só existiam no calendário), com as categorias da tabela `categorias`. As categorias aparecem em ordem alfabética.
7. **Eventos passados** saem da **home** depois da data de término (`data_fim` ou `data`, no fuso de São Paulo), mas o **detalhe e o acompanhar continuam acessíveis** (placar e ranking seguem visíveis). O organizar não filtra por data.
8. Os 10 eventos só do formato antigo ficam `ativo` e `listado = false`, como já não apareciam na home.
9. As categorias do calendário são texto livre; num evento que já tinha categorias curadas, o seed acrescenta as do calendário que ainda faltarem, e pode sobrar uma parecida (por exemplo "Open" e "Open Masculino"). A limpeza é manual no banco.

### Coletor

- O coletor só lê páginas públicas, sem login, e **ainda grava só o `torneios.json`** (não escreve no banco). O link de inscrição **não é coletado** (o site exige conta para liberar o contato do organizador), então o botão "Inscreva-se" não aparece nesses eventos.
- `src/utils/torneios.ts` converte cada registro no modelo `Campeonato` usado pelo site e padroniza a caixa de cidades e categorias; `src/utils/eventos-db.ts` faz o mesmo com a linha do banco.
- A origem não traz foto nem descrição: nos eventos coletados o card mostra só data, local e nome, e o detalhe não exibe imagem.
- **Eventos manuais:** um registro com `"fonte": "manual"` pode ter também `foto` (caminho em `public/`) e `descricao`. O coletor **preserva** esses registros ao regravar o arquivo; os demais são substituídos a cada coleta.
- O link do Instagram aponta para o **post** de origem (um carrossel pode listar vários torneios); `?img_index=N` indica o slide do torneio.
- **Filtro de categorias:** as categorias são texto livre (114 grafias distintas), então o filtro usa **Nível** (select) e **Gênero** (chips), derivados do texto por `src/utils/categorias.ts`. Cada variante de nível é uma opção própria (Estreante, Principiante, Aprendiz, Iniciante, "Iniciante + C", Intermediário, Amador, Bronze, Master, Open, Outros). Categoria sem gênero escrito é **Masculino** por padrão, exceto as de "Outros". Nível e gênero casam na **mesma categoria** do evento. O texto original continua no detalhe.

## Jogadores (perfil e CRUD)

Cadastro de atletas, base para um futuro ranking de jogadores. Há duas áreas:

| Área | Endereço | O que faz |
|---|---|---|
| **Consulta pública** (menu "Jogadores") | `/jogadores` e `/jogadores/perfil?id=…` | Só lista, busca e perfil com o histórico de duplas. **Somente leitura**: não há formulário nem botão de editar. Mostra apenas jogadores ativos na lista. |
| **Gerenciamento** | `/gerenciar_jogadores` e `/gerenciar_jogadores/editar?id=…` | Criar, editar, arquivar/reativar e excluir. **Só administradores logados** (ver "Login e administradores"). O link aparece no menu apenas para administradores. Marcada com `noindex`. |

> **Acesso:** a escrita no banco exige `eh_admin()` (RLS). A guarda da tela é só de interface; veja a seção "Login e administradores".

- **Banco:** tabela `jogadores` (nome, apelido, gênero, categoria, cidade, UF, instagram, ativo) e duas colunas **opcionais** em `duplas`: `jogador_a_id` e `jogador_b_id`. `atleta_a` e `atleta_b` continuam como texto e guardam o nome na hora da inscrição, então renomear um jogador não altera chaveamentos já gerados. O SQL está em `supabase/schema.sql` (idempotente) e **precisa ser aplicado manualmente** no Supabase.
- **Privacidade:** a leitura é pública, então a tabela só guarda dados que podem ser exibidos a qualquer visitante. Não adicione e-mail, telefone, CPF nem data de nascimento nela.
- **Segurança:** só administradores criam e apagam perfis; um usuário vinculado ao jogador edita apenas o próprio registro (policies em `supabase/schema.sql`). Bancos que aplicaram a versão anterior precisam reaplicar o SQL, que remove a escrita anônima.
- **Excluir:** apaga de vez só quem não tem vínculo com nenhuma dupla; quem tem histórico é **arquivado** (`ativo = false`) e some da lista, mas permanece no banco.
- **Nomes repetidos** são permitidos (homônimos existem). O formulário avisa e pede confirmação.
- **Limite:** a lista carrega até 1000 jogadores (teto padrão do PostgREST). Acima disso é preciso paginar.
- **Ranking (futuro):** pode sair de uma view que junta `jogos.vencedor_id` → `duplas` → `jogador_a_id`/`jogador_b_id`, sem tabela de pontos. A regra de pontuação ainda é uma decisão de produto.
- **Código:** domínio puro em `src/domain/jogadores`, acesso a dados em `src/store/jogadorStore.ts` (cliente injetável, como o `bracketStore`). As duas áreas compartilham os componentes `JogadoresLista` e `JogadorPerfil` e os scripts `jogadores-lista.ts` e `jogador-perfil.ts`. A área de gerenciamento é ligada pelo parâmetro `gerenciar: true`, que vale `false` por padrão, então a consulta pública nunca escreve, mesmo que o HTML tenha um formulário. O caminho `/gerenciar_jogadores` só existe em `src/pages/gerenciar_jogadores/` e em `src/scripts/rotas-gerenciar.ts`, e um teste impede que ele apareça como texto em outros arquivos (os demais módulos importam o `hrefGerenciar`).
- **Categoria do jogador:** campo opcional `categoria`, com o mesmo vocabulário de Nível do filtro de eventos (sem "Outros"). Quem já aplicou a versão anterior do SQL precisa rodar o `alter table jogadores add column if not exists categoria …` que está em `supabase/schema.sql`.
- **Duplas do jogador:** o perfil lista as duplas em que ele participou (categoria, evento e parceiro), lidas de `duplas` pelos vínculos `jogador_a_id`/`jogador_b_id`. Esses vínculos são gravados no formulário de dupla da organização: cada atleta tem um seletor opcional **"Jogador cadastrado"**. Escolher um jogador preenche o nome; editar o nome à mão desfaz o vínculo. Sem escolher, a dupla é só texto, como antes, e **não** entra no histórico de ninguém.
- **Ainda não feito:** migrar os nomes antigos de `atleta_a`/`atleta_b` para jogadores (duplas já criadas continuam sem vínculo) e o ranking.

## Login e administradores (Supabase Auth)

O site continua **estático**. O login usa o Supabase Auth direto no navegador, só com **e-mail e senha** (entrar, criar conta e "esqueci minha senha"); **não há login por link mágico**. Quem nunca definiu senha (conta antiga) usa "Esqueci minha senha", que manda o link para criar uma. O login com **Google** está implementado na store mas **desativado na tela** (falta configurar o provedor); para reativar, devolva o botão `data-google` em `src/pages/entrar.astro`.

| Página | Acesso |
|---|---|
| Home, eventos, detalhe do evento, `acompanhar`, `/jogadores` e `/jogadores/perfil` | Públicas, sem login |
| `/entrar`, `/criar-conta`, `/redefinir-senha` e `/conta` | Login, criação de conta, nova senha (destino do link "Esqueci minha senha") e "Minha conta" (dados, senha, vínculo com um jogador, sair) |
| `/gerenciar_jogadores` (lista e editar) | Só **administradores** logados |
| `/gerenciar` (painel), `/gerenciar_campeonatos` (lista e editar) e `/campeonatos/[id]/organizar` (índice e categoria) | **Administradores** (todos os eventos) e **organizadores** logados (só os eventos em que são donos) |

- **Quem é administrador:** qualquer pessoa pode criar conta, mas só quem tem o e-mail na tabela `administradores` gerencia. A decisão é do banco: a função `eh_admin()` compara o e-mail do JWT com a tabela, e as policies de escrita (campeonatos, categorias, duplas, chaveamentos, grupos, jogos e jogadores) exigem `eh_admin()`. A escrita anônima foi removida.
- **Menu:** visitante vê "Entrar"; logado vê "Minha conta" e "Meus eventos" (o administrador vê "Gerenciar", que abre o painel `/gerenciar`; a partir de 640px; em telas menores o link fica em "Minha conta" e os atalhos de organizar, descritos em "Menu", cobrem o caminho). "Meus eventos" leva direto à lista `/gerenciar_campeonatos`, a única área do organizador. Quem nunca entrou no navegador não carrega o SDK de login.
- **Organizadores:** **toda conta logada é organizadora**, sem aprovação e sem botão: o próprio site grava o e-mail do login em `organizadores` na primeira vez que a conta aparece (menu do topo, `/conta` e a guarda das telas de gerenciamento; idempotente; o banco só aceita o próprio e-mail do JWT). **Administrador só existe no banco** (tabela `administradores`), não há fluxo no site. Visitante acompanha eventos, chaveamentos e resultados sem login. Entrar não dá acesso a evento nenhum: o organizador gerencia apenas os eventos em que é **dono** (tabela `campeonato_organizadores`; um evento pode ter vários donos). Quem cria um evento vira dono dele, dentro do banco (trigger). Na edição do evento, o dono e o administrador adicionam e removem outros donos pelo e-mail (a pessoa precisa ter entrado no site ao menos uma vez). Eventos sem dono (coletados e seed) só os administradores gerenciam, e o administrador ainda vê e altera todos. O organizador **não** acessa `/gerenciar_jogadores`; na organização do evento, o seletor de jogador só lê (lista e vincula qualquer jogador cadastrado). Detalhes que o banco garante (RLS e triggers): o organizador não altera `id`, `fonte` nem `id_origem`, não apaga evento com categorias (o site arquiva) e não remove o último dono do evento. As telas apenas espelham: a decisão é de `pode_gerenciar_campeonato()`.
- **Fluxo do organizador (menos cliques):**
  1. **Criar o evento:** só nome e data à vista; o resto fica em "Mais detalhes" (cidade e UF do último evento já vêm preenchidas). Preço é um campo só (o texto "R$ 160,00" é derivado; "Valor a confirmar" por caixa). Link de inscrição sem `https://` é completado. Os erros aparecem todos de uma vez. Ao criar, abre direto a edição do evento, na seção de categorias. Na **home**, o botão **"Criar evento"** no hero (abaixo do subtítulo, acima da busca) é **visível para todos** e leva ao cartão "Novo campeonato" da lista de gerenciar, já com o cursor no campo nome. Quem não está logado é levado a `/entrar` e volta ao formulário (a volta inclui o `#novo-campeonato`); a rolagem depois da guarda vem de `src/scripts/rolar-para-formulario.ts`.
  2. **Categorias** (antes só existiam por SQL/seed): na edição, o cartão "Categorias" cria várias de uma vez por **Gênero × Nível** (mesmos vocabulários do filtro público), aceita categoria avulsa, **copia de outro evento seu** (só os nomes) e remove categoria **sem duplas** (a cascata apagaria duplas, chaveamento e jogos; o banco também barra o organizador). O estado vazio da organização tem o botão "Criar categorias".
  3. **Meus eventos** (`/gerenciar_campeonatos`): filtros Próximos, Passados, Arquivados e Todos (abre em "Próximos", ou em "Todos" se não houver nenhum), ordem do mais perto ao mais distante, selo "Hoje", e o progresso de cada evento (categorias, duplas, chaveamento e jogos concluídos, lidos em lote, sem N+1). A ação da linha acompanha a etapa: "Criar categorias", "Organizar" ou "Continuar" (vai direto à categoria quando só há uma), e há "Duplicar".
  4. **Duplicar** (na edição ou pela lista): cria um evento novo com os mesmos dados e as mesmas categorias (sem duplas nem placares), com nome e datas sugeridos (52 semanas depois, mesmo dia da semana).
  5. **Organizar a categoria** (celular, uma pessoa só): barra de seções (Duplas, Formato, Chaveamento, Jogos) colada no topo; avisos curtos no pé da tela no lugar da faixa de status; o que está sendo digitado (atletas, grupos) sobrevive a um recarregamento (só na aba, `sessionStorage`).
     - **Duplas:** o campo do atleta tem autocomplete de jogadores cadastrados (`datalist`); só vincula quando o texto bate **exatamente** com uma opção, e editar o texto desfaz o vínculo. Dupla repetida (mesmos atletas, em qualquer ordem, sem acento nem caixa) pede confirmação ("Adicionar mesmo assim" ou "Revisar"). Editar no próprio lugar e remover com "Desfazer" (a dupla volta com novo id, **sem o nivelador anterior**). Com o chaveamento gerado, **editar continua valendo** (corrige os atletas e o vínculo sem mexer na chave: o chaveamento só guarda o id da dupla, os nomes vêm da tabela `duplas`) e **remover fica bloqueado** (a store também barra); no lugar, cada dupla tem o botão "W.O." (ver "Duplas em W.O. / desistência"). A lista é atualizada sem reler o banco.
     - **Colar lista:** uma dupla por linha, como no WhatsApp (`Ana & Bia`, `Ana e Bia`, `Ana / Bia`, `Ana + Bia`; numeração, marcadores e `*negrito*` são ignorados). A prévia mostra ✓ válida, ✗ inválida (com o motivo) e ⚠ já inscrita; só as válidas entram, numa única escrita (`adicionarDuplas`: ou entram todas, ou nenhuma). Até 200 linhas. Não lê planilha/tabulação.
     - **Formato:** o formato salvo já vem marcado e há uma sugestão para o número de duplas (até 6: dupla eliminação; a partir de 7: fase de grupos, 2 classificados, grupos de 3 a 5 duplas). Salva sozinho (~0,6 s depois da última mudança).
     - **Nivelador:** arraste pela alça ⠿ (Pointer Events, funciona com o dedo) ou use ▲ ▼ Topo Fim; "Sortear e fixar" e "Ordem alfabética" refazem a lista. Salva sozinho (~0,5 s).
     - **Gerar:** resumo de uma linha antes do botão ("8 duplas · Fase de grupos (2 grupos, 2 classificam) · Nivelador: sua ordem") e, ao gerar de novo, aviso de quantos placares serão apagados.
     - **Código:** módulos em `src/scripts/organizar/` (`duplas`, `colar-lista`, `formato`, `nivelador`, `toast`, `rascunho`, `secoes`, `mensagens`), com dependências injetadas e contrato `data-*`; regras puras em `src/domain/pairs/{lista,repetida}.ts` e `src/domain/bracket/{sugestao,placares,resumo}.ts`; novos métodos da store: `adicionarDuplas`, `editarDupla`, `listarVinculos`.
     - **Dia do evento (Fase 3):** a seção "Próximos jogos" (acima do chaveamento) lista os jogos prontos, com os que estão ao vivo primeiro, depois na ordem de disputa: 5 à vista e "Ver todos". "Lançar placar" abre a tela de placar já com o primeiro campo em foco e teclado numérico; Enter passa de um campo ao outro e, no segundo, encerra; "Partida encerrada" fica desabilitada em empate (com a dica na tela); fechar com placar parcial avisa "Placar parcial salvo (ao vivo)". Na fase de grupos, o botão "Gerar mata-mata" mostra quantos jogos faltam e quais ("Faltam Jogo 4, 7 e 9"), um aviso aparece quando o último jogo de grupo termina, e os cruzamentos são mostrados antes de gravar. Código: `src/scripts/organizar/{fila,placar}.ts`, `src/domain/bracket/{fila,matamata}.ts`.
     - **Cliques no dia do evento (estimativa pelo desenho da tela, não medida):** lançar o placar de um jogo ia de ~4 toques (achar o jogo no chaveamento, abrir, digitar, encerrar) para 3 (Lançar placar, digitar os dois placares com Enter, Enter final); montar 16 duplas de uma lista do WhatsApp ia de 16 cadastros (~3 toques cada) para 1 colar + 1 confirmação.
  - **"Eliminação simples" (corrigido na Fase 3):** o `check` de `categorias.formato` e o mapper só aceitavam "fase de grupos" e "dupla eliminação", e escolher o terceiro formato falhava ao salvar. Agora o mapper aceita os três e `supabase/migracao-formato-eliminacao-simples.sql` troca o `check` (idempotente; o `schema.sql` já está atualizado). **Rode a migração em bancos existentes.**
- **Aplicar no Supabase (manual):** rode `supabase/migracao-categorias-organizador.sql` (depois de `migracao-organizadores.sql`; idempotente, o mesmo bloco está no fim de `schema.sql`): trigger que impede o **organizador** de apagar categoria com duplas. O administrador, o SQL Editor e o seed seguem livres.
- **Aplicar no Supabase (manual):** rode `supabase/migracao-organizadores.sql` no SQL Editor (depois de `migracao-gerenciar-campeonatos.sql`; idempotente, e o mesmo bloco está no fim de `schema.sql`). Para tirar alguém do papel: `delete from organizadores where email = 'pessoa@exemplo.com';` (a pessoa também sai dos eventos; evento que ficar sem dono passa a ser só dos administradores).
- **Atenção (publicação sem revisão):** o organizador define `listado` do próprio evento, então qualquer conta logada pode publicar eventos na home sem aprovação. O administrador pode ocultar (`listado = false`) ou arquivar qualquer evento. Se virar problema, faça os eventos de organizadores nascerem com `listado = false` e liberar pelo administrador.
- **Senha:** `/entrar` tem só e-mail e senha, com "Entrar", "Esqueci minha senha", e o link "Criar conta" (vai para `/criar-conta`); não existe login por link mágico. `/criar-conta` pede e-mail, senha e confirmação da senha. A senha tem de 6 a 72 caracteres (`validarSenha`). Com "Confirm email" **desligado** (como recomendado abaixo), a conta é criada e já entra; e-mail que já tem conta mostra "Esse e-mail já tem conta" com atalhos para entrar e para "Esqueci minha senha" (`EMAIL_JA_CADASTRADO`). Se a confirmação for religada, a tela passa a pedir a confirmação do e-mail. Quem ainda não tem senha define uma em `/conta` (cartão "Senha") ou por "Esqueci minha senha". O link de redefinição leva a `/redefinir-senha`, que não redireciona por haver sessão: espera a sessão de recuperação (3 s) e, se ela não vier, mostra "Link inválido ou expirado".
- **Risco aceito (confirmação de e-mail desligada):** `eh_admin()`, `eh_organizador()` e `pode_gerenciar_campeonato()` decidem o papel só pelo e-mail do token (`auth.jwt() ->> 'email'`), sem checar se o e-mail foi confirmado. Com a confirmação desligada, alguém pode criar conta com o e-mail de outra pessoa que ainda não tem conta e, por exemplo, virar organizador no lugar dela. Administradores já cadastrados estão protegidos (criar de novo dá erro de e-mail existente). Se isso virar problema, religue a confirmação ou faça as funções do banco exigirem e-mail confirmado.
- **E-mails de confirmação e de redefinição de senha:** sem SMTP próprio, o envio padrão do Supabase tem limite baixo por hora e costuma cair no spam. Para uso real, configure um SMTP (por exemplo Resend, com domínio próprio) em *Authentication → Emails → SMTP Settings*.
- **Vínculo com jogador:** em `/conta` a pessoa escolhe um jogador cadastrado (`perfis.jogador_id`, único, então dois donos não são possíveis) e passa a poder editar só o próprio registro. O vínculo é escolhido pela própria pessoa, sem confirmação de administrador. Se isso virar problema, passe a exigir aprovação antes de gravar `jogador_id`.
- **Código:** domínio puro em `src/domain/auth` (`acessoGerenciar` devolve `visitante`, `sem_permissao`, `organizador` ou `admin`), acesso em `src/store/authStore.ts` (cliente injetável; `eAdmin`, `eOrganizador`, `virarOrganizador`, `entrarComSenha`, `criarConta`, `pedirRedefinicaoSenha`, `definirSenha`), guarda em `src/scripts/guarda.ts` (opções `permitir`, `verificar` e `aoLiberar`; a posse de um evento vem de `src/scripts/posse-evento.ts`) + `src/components/GuardaAcesso.astro`, páginas `src/pages/entrar.astro`, `src/pages/criar-conta.astro`, `src/pages/redefinir-senha.astro` e `src/pages/conta.astro`. O destino pós-login (`?volta=`) só aceita caminhos internos (`caminhoSeguro`).

> **Atenção: a guarda da tela é só de interface.** O conteúdo das telas de gerenciamento nasce oculto e só é revelado para administradores, mas o HTML estático continua baixável por qualquer pessoa. Quem protege os dados é o **RLS** do Supabase. Por isso é obrigatório aplicar o SQL atualizado.

### Configuração (manual, no painel do Supabase)

1. **Aplicar o SQL:** em um banco que já tinha o schema anterior, rode só `supabase/migracao-auth.sql` (é a parte nova, idempotente); em um banco novo, rode `supabase/schema.sql` inteiro. Se mudar o bloco de autenticação do `schema.sql`, atualize a migração (um teste confere). Ele cria `administradores`, `eh_admin()`, `perfis` (com trigger de primeiro login) e troca as policies de escrita anônima pelas de administrador.
2. **Provedores:** em *Authentication → Providers*, ative **Email** (com login por senha; em *Authentication → Sign In / Providers → Email*, **desligue "Confirm email"** para a conta entrar direto depois de criada, e deixe o mínimo de senha em 6 ou mais, pois o site exige no máximo 72) e **Google** (Client ID e Secret criados no Google Cloud Console; a URL de callback é a que o painel mostra).
3. **URLs de redirecionamento:** em *Authentication → URL Configuration*, defina o **Site URL** (`https://futevolei.vercel.app`) e inclua em *Redirect URLs* `https://futevolei.vercel.app/entrar` `http://localhost:4321/entrar`, `https://futevolei.vercel.app/redefinir-senha` e `http://localhost:4321/redefinir-senha` (esta última é o destino do link "Esqueci minha senha").
4. **Primeiro administrador:** depois de entrar uma vez, rode no SQL Editor:
   ```sql
   insert into administradores (email) values ('voce@exemplo.com') on conflict do nothing;
   ```
   O e-mail deve estar em minúsculas. Para remover, `delete from administradores where email = '…'`.
5. **Variáveis:** continuam `PUBLIC_SUPABASE_URL` e `PUBLIC_SUPABASE_ANON_KEY` (veja `.env.example`). Nenhuma chave nova é necessária.

## Menu

O menu (cabeçalho e rodapé) vem de `src/utils/menu.ts` e só lista destinos reais e globais: **Eventos** (a lista na home) e **Jogadores**. Os itens de conta (Entrar, Minha conta, Gerenciar) são trocados por `src/scripts/menu-conta.ts` conforme o login. Ele fica na própria barra do topo em qualquer largura, sem hambúrguer. "Acompanhar partidas" é por evento e é alcançado a partir da página do evento.

**Atalhos de organizar (só para quem gerencia).** Quem está logado como administrador ou como organizador (dono do evento) vê o atalho "Organizar" sem passar por "Gerenciar": no **card da home** (o administrador em todos; o organizador só nos dele), na **página do evento** (botões "Organizar" e "Editar campeonato") e na **lista de gerenciar** (um "Organizar" por linha, e links "Editar" e "Organizar" logo depois de cadastrar). Dentro da organização há **abas de categorias** (trocar de categoria em um clique) e atalhos para "Editar campeonato", "Ver página pública" e "Acompanhar partidas" (os dois últimos só em evento listado; acompanhar exige categorias). Da home à categoria são 2 cliques (eram 5). A home e a página do evento são iguais para todos (cache no CDN): os atalhos são criados no navegador por `src/scripts/atalhos-home.ts` e `atalho-evento.ts`, com o papel vindo de `src/scripts/papel-conta.ts`; quem nunca entrou no navegador não carrega o SDK. Evento com `listado = false` (sem card nem página pública) e arquivado (sem página de organizar) só têm atalho na lista quando aplicável. É só conveniência: quem autoriza é o banco (RLS) e a própria página de organizar. O layout é mobile-first: botões de largura total e alvos de toque de 44px; as abas quebram em linhas (sem rolagem horizontal). Para adicionar um item, inclua-o em `ITENS_MENU`; se a lista passar de 3 ou 4 itens, vale um menu recolhível.

## Como adicionar/editar um campeonato

Os eventos vivem no banco. Para um evento que **não vem do calendário**, o caminho hoje é editar o `torneios.json` com um registro `"fonte": "manual"` (com `foto` em `public/campeonatos/` e `descricao`, se houver) e regenerar o seed, como descrito em "Eventos no banco de dados". Uma tela de gerenciamento de eventos fica para uma próxima entrega.

Se a foto existir, coloque o arquivo em `public/campeonatos/` (proporção recomendada: retrato, 4:5). Sem foto, deixe `"foto"` vazio e o detalhe simplesmente não exibe imagem.

> A home exibe **8 eventos** inicialmente (para carregar leve); o botão "Ver todos os eventos" revela o restante na própria página. Ao filtrar, todos os eventos correspondentes aparecem, independentemente desse limite.

## Deploy (GitHub Pages)

O site é publicado em **GitHub Pages** como site de projeto, custo zero. URL final:

```
https://jota-jota-sistemas.github.io/futevolei/
```

**Como funciona:**
- O workflow `.github/workflows/deploy.yml` roda a cada push na `main`: faz o build com Astro e publica o conteúdo de `dist/`.
- `astro.config.mjs` define `site` e `base: "/futevolei"` — necessários porque o site é servido numa subpasta do domínio, não na raiz.
- Caminhos de assets e links internos passam pela função `src/utils/url.ts` (`comBase`), que prefixa o `base` automaticamente. Por isso o `campeonatos.json` continua usando caminhos simples (`/campeonatos/...`).

**Ativação (uma vez só, no site do GitHub):**
1. Repositório → **Settings** → **Pages**.
2. Em **Build and deployment** → **Source**, selecione **GitHub Actions**.
3. Pronto. A partir daí, todo push na `main` publica automaticamente. Acompanhe o progresso na aba **Actions**.

## Status

- [x] Definir escopo e fases
- [x] Definir arquitetura (Astro, estático na Fase 1 → Supabase na Fase 2)
- [x] Definir layout (feed vertical mobile-first)
- [x] Inicializar projeto Astro
- [x] Criar modelo de dados e dados de exemplo
- [x] Implementar o feed vertical de campeonatos
- [x] Configurar deploy no GitHub Pages (workflow + base)
- [x] Buscar e filtrar eventos (cidade, período, categoria) com busca no botão
- [x] Busca de texto na lista de eventos (nome e local): filtra ao digitar, ignora acento e caixa, todas as palavras precisam aparecer. Os filtros do hero continuam valendo só no clique de "Buscar eventos", e "Limpar filtros" também esvazia a busca
- [x] "Ver todos os eventos": home com 8 cards + botão que revela o restante
- [x] Página de detalhe: sem foto, o bloco de imagem é omitido; categorias e botão "Inscreva-se"
- [ ] Ativar GitHub Pages no repositório (Settings → Pages → Source: GitHub Actions)
- [ ] Preencher `inscricao` e fotos reais dos campeonatos (conteúdo)
