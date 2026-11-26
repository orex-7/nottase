# Análise de Performance — Nottase (calendário + workspace)

Plano de auditoria de performance. **Nenhum código foi alterado.** Este documento
lista problemas encontrados, evidências (arquivo:linha), impacto, e um roteiro
priorizado de correções para um agente de implementação.

Escopo: `src/` (app Next.js 14 App Router, Supabase browser-direct, Zustand,
TipTap, dnd-kit, recharts, @tanstack/react-virtual).

---

## Sumário executivo

O app já tem várias otimizações corretas para o seu porte (paginação por cursor
nas linhas, virtualização da tabela, caches em memória para relação/rollup,
debounce de busca/autosave, RPCs de agregação no servidor). Os problemas de
performance concentram-se em três frentes:

1. **Re-render / memoização (maior impacto):** o componente `DatabaseView.tsx`
   (~7.700 linhas) renderiza a tabela + Kanban + Gráfico + página do item num
   único componente. Não há **nenhum** `React.memo` no projeto, as funções de
   render de célula são recriadas a cada render, e os callbacks do wrapper são
   recriados sempre que `databases` muda. Resultado: qualquer edição de célula,
   troca de foco, abertura de popover ou mutação de cache re-renderiza a árvore
   inteira (inclusive linhas virtualizadas e o Kanban completo).
2. **Carga de dados sem cache/limites:** `fetchDatabases()` é chamado em vários
   pontos independentes (calendário, workspace) e refaz round-trips; as linhas
   dos databases fixados na sidebar do calendário são carregadas **por completo**
   a cada troca de tela; `runAutoTemplates` faz 1 request por ocorrência.
3. **Trabalho em eventos de alta frequência:** `handleDragMove` (dnd-kit) lê
   `getBoundingClientRect()` de todas as células/linhas a cada movimento; efeitos
   com `useLayoutEffect`/`ResizeObserver`/`getComputedStyle` remensuram em loops.

Observação transversal: **não existe `React.memo`, `useMemo` de componentes nem
memoização de linhas em lugar algum** (`grep React.memo` = 0 resultados).

---

## Problemas encontrados (por severidade)

### P1 — Crítico

**P1.1 `DatabaseTable` re-renderiza inteiro a cada mudança de estado**
- Arquivo: `src/components/database/DatabaseView.tsx:686` (componente), `:7708`
  (instanciação), `:3306` (`renderCell` — função comum), `:4080`
  (`renderCardProperty` — função comum).
- `renderCell` e `renderCardProperty` são **funções declaradas no corpo do
  componente** (não `useCallback`), então mudam de identidade a cada render.
  São passadas por prop para `KanbanBoard` (`:6260`).
- Há dezenas de `useState` no mesmo componente. Qualquer `setState` (ex.:
  `setOpenCell`, `setActiveRowId`, `setResizing`, `setSelectedRowIds`,
  `setNewOptionText` a cada tecla) re-renderiza **toda** a tabela, o Kanban e o
  gráfico — não só a célula afetada.
- `KanbanBoard` (`src/components/database/KanbanBoard.tsx:58`) e `ChartView`
  (`DatabaseView.tsx:6265`) não são memoizados e recalculam `groups`
  (`KanbanBoard.tsx:132` — `rows.filter` por opção, O(opções × linhas)) a cada
  render do pai.
- **Impacto:** em databases grandes (centenas/milhares de linhas), digitar numa
  célula, abrir um popover ou arrastar provoca jank visível.

**P1.2 `key={selected.id}` + callbacks recriados forçam remontagem/re-render da
árvore da tabela**
- Arquivo: `DatabaseView.tsx:7708-7731`. O `DatabaseTable` recebe
  `allDatabases={databases}` e callbacks que dependem de `databases`
  (`handleUpdateCell`, `handleAddRow`, etc., via `persist`/`patchDatabase`).
- Como `databases` é recriado em quase toda mutação (ex.: `patchDatabase` em
  `:6748`, `setDatabases((prev)=>prev.map(...))`), e o `React.memo` não existe,
  toda mutação de qualquer database re-renderiza a `<table>` virtualizada e o
  Kanban. O `key={selected.id}` só protege a **troca de database**, não as
  edições dentro do database aberto.
- **Impacto:** edição otimista de célula (`updateCell` `:2376`) dispara
  re-render global; com muitas colunas × linhas isso é caro.

**P1.3 `handleDragMove` (dnd-kit) faz layout síncrono a cada evento de movimento**
- Arquivo: `DatabaseView.tsx:961-1031`. Em cada `DragMove`:
  - coluna: `querySelectorAll("[data-column-cell]")` + `getBoundingClientRect()`
    de todas as colunas (`:970-987`).
  - linha: `querySelectorAll("tr[data-row-id]")` + `getBoundingClientRect()` de
    todas as linhas renderizadas (`:1011-1027`), dentro de um loop.
  - `setColumnDragOrder`/`setRowDropBeforeId` são chamados a cada movimento, o
    que re-renderiza a tabela (ver P1.1) durante o arraste → layout thrashing.
- **Impacto:** arraste de linha/coluna trava com muitas colunas/linhas.

### P2 — Alto

**P2.1 Carga completa de linhas dos databases fixados, sem cache, a cada
navegação**
- Arquivo: `src/components/calendar/CalendarProvider.tsx:136-182`.
- O efeito roda quando `appView` ou `sidebarDatabaseIds` ou `dbRefreshKey` mudam,
  e faz: `fetchDatabases()` + `fetchAllDatabaseRows()` de **cada** database
  fixado (loop de páginas de 1000) + `runAutoTemplates`. Voltar do Workspace
  para o Calendário refaz todo o carregamento (mesmo sem mudanças).
- `fetchAllDatabaseRows` (`src/lib/database.ts:1075`) carrega **todas** as linhas
  em memória; `databaseRowsToEvents` (`src/lib/database-calendar.ts:86`) e o
  `eventDates` memo só precisam do intervalo visível.
- **Impacto:** trocar de tela fica lento e refaz I/O; em databases grandes pode
  carregar milhares de linhas só para pintar a semana/mês.

**P2.2 `fetchDatabases()` chamado em paralelo por consumidores independentes**
- Arquivo: `DatabaseView.tsx:6765` (`reload`), `:6786` (carga inicial), e
  `CalendarProvider.tsx:145`. Não há cache compartilhado (ex.: SWR/React Query ou
  um cache simples em módulo). A lista de databases + colunas + templates é
  refeita a cada mount/troca.
- `fetchDatabases` (`database.ts:117`) traz `select("*")` de `databases` e
  `database_templates` **sem paginação/limit**; o `columns` é JSONB (pode ser
  grande).
- **Impacto:** round-trips duplicados; custo de rede e parse crescendo com o
  número de databases.

**P2.3 `buildWorkspaceIndex` lê/parseia `localStorage` de todos os databases a
cada mudança de `databases`**
- Arquivo: `src/components/database/ProjectsSidebar.tsx:988-991` →
  `workspace-search.ts:231` (`loadPersistedViews(db.id)` dentro do loop de
  databases). `loadPersistedViews` faz `localStorage.getItem` + `JSON.parse`
  (`database-views.ts:174`).
- O `useMemo` depende de `databases` (array recriado a cada mutação), então
  **toda edição de database** reprocessa o índice e reparseia o localStorage de
  **todos** os databases.
- **Impacto:** O(N databases) parse de JSON a cada mutação; perceptível com
  muitos databases.

**P2.4 `runAutoTemplates` faz 1 request por ocorrência (N+1)**
- Arquivo: `src/lib/database-recurrence.ts:85-153`. Para cada modelo automático e
  cada ocorrência vencida: `createRow` (`:132`) sequencial + `nextRowPosition` +
  `updateTemplateRecurrence`. Cada `createRow` é um INSERT e um `auth.getUser()`.
- Chamado em `CalendarProvider.tsx:167` e `DatabaseView.tsx:6806`. Um hábito
  diário atrasado de vários dias gera vários requests em série.
- **Impacto:** latência alta na 1ª carga e ao voltar para o calendário.

**P2.5 `fetchAllDatabaseRows` carrega tudo para Kanban/Gráfico sem virt/limite**
- Arquivo: `use-all-database-rows.ts:28` → `database.ts:1075`.
- Kanban renderiza **todos** os cards (`KanbanBoard.tsx:277`) sem virtualização;
  o filtro `filtered` (`DatabaseView.tsx:1942`) percorre `allRows` inteiro no
  cliente a cada tecla (na visão não-tabela).
- **Impacto:** Kanban com milhares de cards degrada render e memória.

### P3 — Médio

**P3.1 `eventDates` percorre todos os eventos e expande intervalos a cada render
de eventos** — `CalendarProvider.tsx:277-297` (OK, mas recomputa para todos os
eventos, incluindo derivados de DB que cobrem o ano inteiro).

**P3.2 Efeitos de medição reagindo em loop / a cada tecla**
- `useLayoutEffect` das abas de visualização (`DatabaseView.tsx:1482-1523`) tem
  `visibleViewCount` **dentro das deps** e chama `setVisibleViewCount` dentro do
  `compute` → pode reexecutar/mediar repetidamente (usa `getComputedStyle` +
  `offsetWidth` de cada aba). Também `views`/`renamingViewId` nas deps.
- `updateTableHandles` (`PageEditor.tsx` ~727) roda em `transaction` a cada tecla.
- `RelationCell` (`RelationCell.tsx:74`) roda `measure()` em **toda** renderização
  (sem deps) e itera `getBoundingClientRect()` por chip.
- **Impacto:** custo por tecla/scroll; possíveis re-renders em cadeia.

**P3.3 Caches em memória notificam TODOS os hooks montados**
- `use-relation-links.ts:22`, `use-rollup-values.ts:21`,
  `use-related-rows.ts:24`: `notify()` chama **todos** os listeners, e cada hook
  faz `setTick(t=>t+1)`. Uma única edição invalida re-render de todas as tabelas
  montadas. O `getTargets`/`resolve`/`getValue` são funções comuns (identidade
  nova a cada render), então docs que dependem delas recalculam sempre.
- **Impacto:** acoplamento de re-render entre tabelas; cascatas.

**P3.4 `filtered` na Tabela ainda usa `query` (não-debounced) para o filtro de
texto local** — em `DatabaseView.tsx:1942` o filtro textual usa `query` (imediato)
enquanto o servidor usa `debouncedQuery`; na visão Tabela `allRows` fica vazio,
mas nas visões não-tabela o filtro roda no cliente a cada tecla.

**P3.5 Sem `error.tsx`/`loading.tsx`/`Suspense` e sem code-splitting do
`DatabaseView`/`PageEditor`** — `CalendarProvider.tsx:8` importa `DatabaseView`
estaticamente (7.700 linhas + recharts + dnd-kit + TipTap entram no bundle do
`/app` mesmo na tela de calendário). Confirmado: `src/app/app/page.tsx` →
`CalendarProvider` importa `DatabaseView` no topo.
- **Impacto:** bundle inicial grande; TipTap/recharts/dnd-kit carregados antes do
  necessário.

**P3.6 `onTransaction` do TipTap força re-render da toolbar a cada transação**
- `PageEditor.tsx:513-518` (`forceTick`). Autosave com debounce está correto
  (`:499-509`), mas o `forceTick` a cada transação re-renderiza o editor inteiro.
  O conteúdo é salvo via RPC de célula (`updateRowCell`) — verificar tamanho do
  HTML no JSONB (páginas grandes).

### P4 — Baixo / higiene

- Sem `React.memo`/`useCallback` em `MonthGrid`, `WeekCalendar`, `EventDetails`,
  cards de database/projeto (`DatabasesScreen.tsx:229`, `ProjectsScreen.tsx`).
- `fetchDatabases` sem `limit`/seleção de colunas (`select("*")`).
- `images.ts` faz upload sem compressão/redimensionamento no cliente
  (`images.ts:75`); limite 5 MB. Conteúdo pesado no Storage é aceitável, mas
  imagens grandes no editor afetam paint.
- `layout.tsx` usa fonte Google via `next/font` (OK, self-hosted).

---

## Roteiro de correção priorizado

> Ordem sugerida: reduzir re-render primeiro (maior ganho/menor risco), depois
> carga de dados, depois eventos de alta frequência. Preservar comportamento e
> UI (pt-BR) — só otimizar.

1. **Memoizar a renderização de linha e isolar estado por célula (P1.1).**
   - Extrair a linha da tabela para um componente `TableRow` com `React.memo`,
     recebendo apenas `row`, `columns` e callbacks estáveis.
   - Envolver `renderCell`/`renderCardProperty` em `useCallback` (ou mover para o
     `TableRow`). Memoizar `KanbanBoard` e `ChartView` com `React.memo`.
   - Mover o estado por célula (`openCell`, `newOptionText`, `resizing`) para o
     nível da célula/linha, ou usar um único estado "célula aberta" já existente
     de forma a não re-renderizar todas as linhas.
2. **Estabilizar props do `DatabaseTable` e callbacks do wrapper (P1.2).**
   - `useCallback` em `handleUpdateCell`/`handleAddRow`/`handleDeleteRow`/etc. com
     deps mínimas; usar refs (`databasesRef` já existe em `:6742`) para evitar
     dependência de `databases`.
   - Passar apenas o database selecionado/colunas necessárias em vez de
     `allDatabases` inteiro, ou memoizar `allDatabases`.
3. **Otimizar o drag (P1.3).** Medir geometria **uma vez** no `DragStart`
   (cachear `rects`), e no `DragMove` só comparar com a posição do ponteiro.
   Aplicar throttling via `requestAnimationFrame` nos `setState` de drag.
4. **Cache de dados compartilhado (P2.1, P2.2).** Introduzir um cache em módulo
   (ou React Query/SWR — justificar dependência) para `fetchDatabases`/
   `fetchProjects`/`fetchProjectCategories`/`fetchOpenDatabases`, invalidado nas
   mutações. Eliminar o refetch do `CalendarProvider` ao voltar para o calendário
   (usar cache + `dbRefreshKey` explícito).
5. **CalendarProvider: carregar só o intervalo (P2.1, P2.5).** Buscar linhas de
   databases fixados por **intervalo de data** (RPC/paginado por range) em vez de
   `fetchAllDatabaseRows`; usar a janela `range` já calculada (`:100`).
6. **`buildWorkspaceIndex` sem localStorage em loop (P2.3).** Passar as views já
   carregadas em memória, ou cachear `loadPersistedViews` por database; memoizar
   o índice por deps estáveis (evitar dependência do array `databases` cru).
7. **Reduzir N+1 do `runAutoTemplates` (P2.4).** Criar uma RPC que gere as
   ocorrências de um modelo em lote (ou batch de inserts) e devolva as linhas.
8. **Virtualizar/limitar o Kanban (P2.5)** e debouncing do filtro cliente
   (P3.4) usando `debouncedQuery` em `filtered`.
9. **Corrigir loops de medição (P3.2).** Remover `visibleViewCount` das deps do
   `useLayoutEffect` das abas; `RelationCell.measure` rodar dentro de
   `useLayoutEffect` com deps relevantes, não em toda render.
10. **Escopo de caches por re-render (P3.3).** Trocar `notify()` global por
    seleção por id/por componente (ex.: assinatura por chave), ou expor uma
    versão memoizada de `getTargets`/`resolve`/`getValue`.
11. **Code-splitting (P3.5).** `next/dynamic` para `DatabaseView` (com
    `ssr:false`) e para `PageEditor`; manter calendário leve.
12. **Higiene (P4).** `React.memo` nos componentes de presentação, `select` de
    colunas no `fetchDatabases`, compressão de imagem no cliente.

---

## Validação sugerida (após implementar)

- `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build` — o repo não
  tem CI; rodar manualmente (ver `AGENTS.md`).
- Perfil no navegador (React Profiler): editar 1 célula em um database com
  muitas linhas/colunas não deve re-renderizar linhas não afetadas nem o Kanban.
- Medir nº de requests ao trocar Calendário↔Workspace (esperado: 0 refetch
  completo com cache) e ao aplicar recorrência com várias ocorrências vencidas.
- Testes existentes relevantes: `use-database-rows.test.tsx`,
  `use-virtual-table-rows.test.tsx`, `database-view.test.tsx`,
  `use-relation-links.test.tsx`, `database-pagination.test.ts`,
  `workspace-open-databases-contract.test.ts`.

---

## Fora de escopo / não verificável neste ambiente

- Métricas reais de latência (sem acesso a um Supabase populado / perfil de
  produção). A análise é estática (leitura de código).
- Perfil de bundle (`@next/bundle-analyzer` não instalado).
- Migrações SQL/RPCs novas (P2.4, P2.5) exigem alterar schema — implementar
  seguindo `supabase/migrations/*` + atualizar `supabase/schema.sql`.

## Decisões em aberto

1. **Cache de dados:** cache em módulo simples vs. adicionar `@tanstack/react-query`
   (já existe `@tanstack/react-virtual`). Recomendação: começar com cache em
   módulo (sem nova dependência) e só adotar React Query se a complexidade de
   invalidação crescer.
2. **Escopo desta rodada:** corrigir só P1 (re-render + drag) numa primeira PR, ou
   P1+P2 juntos? Recomendação: P1 primeiro (alto ganho, baixo risco), depois P2.

> Este documento é um plano de análise. A implementação exige um agente com
> permissão de edição de código.
