# Plano — Remover a funcionalidade de Calendário por completo

## Objetivo

Remover **toda** a funcionalidade de calendário do projeto Nottase — telas, componentes,
store, libs, testes, dados derivados e a tabela `events` no Supabase — deixando o
**Workspace** (projetos → databases → tabelas/kanban/gráfico) como a única tela do app.

## Decisões já tomadas (com o usuário)

1. **Escopo:** remover UI/entrada + dados derivados + backend (tabela `events`). Migração
   destrutiva do banco **autorizada**.
2. **Infra compartilhada:** consolidar e renomear. `useCalendarStore` → `useAppStore`
   (em `src/store/useAppStore.ts`); mover peças reutilizáveis de `components/calendar/`
   para locais neutros; remover o alternador de app (só resta uma tela).
3. **Fixar databases na sidebar:** remover `sidebarDatabases` + botão "Adicionar database".
   Manter `pendingDatabaseRequest`/`DatabaseFocusRequest` (usados pela busca global do Workspace).
4. **Landing/metadados:** reescrever textos para focar no Workspace, removendo menções ao calendário.

## O que NÃO é calendário (preservar)

- Tipo de coluna `date` em databases (`src/types/database.ts`) — usado na Tabela/Kanban. **Manter.**
- Tipos de visualização de database: `table | kanban | chart` — não existe view "calendário".
- `MONTH_NAMES`, `toDateKey`, `fromDateKey`, `getMonthMatrix`, `WEEKDAYS` em
  `src/lib/date-utils.ts`: usados só pelo calendário hoje (grep). Remover junto (verificar
  antes de apagar; se algum uso no Workspace aparecer, manter aquele símbolo).
- Prefixos de `localStorage` `calendar:dbViews:` / `calendar:dbPageLayout:` — apenas nome
  de namespace legado, **não** dependem do calendário. Opcional renomear para `app:`; fora
  do caminho crítico (não quebra nada se ficar).

## Arquivos a remover (exclusivos do calendário)

- `src/components/calendar/CalendarProvider.tsx`
- `src/components/calendar/CalendarSidebar.tsx`
- `src/components/calendar/Header.tsx`
- `src/components/calendar/YearCalendar.tsx`
- `src/components/calendar/MonthGrid.tsx`
- `src/components/calendar/WeekCalendar.tsx`
- `src/components/calendar/EventDetails.tsx`
- `src/components/calendar/mobile-nav.test.tsx`
- `src/components/EventDialog.tsx`
- `src/types/event.ts`
- `src/lib/events.ts`
- `src/lib/database-calendar.ts`
- `src/store/useCalendarStore.ts` (conteúdo migra para `useAppStore.ts`)

## Peças em `components/calendar/` que o Workspace reutiliza → mover, não apagar

- `AppSwitcher.tsx` → **apagar** (só faz sentido com 2 telas). Remover todos os usos.
- `SidebarTopBar.tsx` → mover para `src/components/layout/SidebarTopBar.tsx` (logo + perfil).
- `UserMenu.tsx` → mover para `src/components/layout/UserMenu.tsx`.
- `DatabaseItemPopover.tsx` → **mover para `src/components/database/DatabaseItemPopover.tsx`**
  (é usado pelo `DatabaseView` — `DatabaseView.tsx:230` import, `:6649` render — para abrir
  um item referenciado a partir de um chip de relação, `openItem`). Atualizar o import em
  `DatabaseView.tsx`.

## Conteúdo do novo store `src/store/useAppStore.ts`

Manter (renomeando o tipo/arquivo):

- `AppView` → remover (não há mais duas telas). Sua função some.
- `activeProjectId` + `setActiveProjectId` + persistência (`workspace:activeProjectId`).
- `pendingDatabaseRequest`, `DatabaseFocusRequest`, `requestCreateDatabase`,
  `requestOpenDatabase`, `consumeDatabaseRequest`.
  - Simplificar: `requestCreateDatabase`/`requestOpenDatabase` hoje também setam
    `appView`/`saveAppView` — remover isso.
- `hydrate` (aplica `activeProjectId`; remover `appView`/`sidebarDatabases`/`viewMode`).

Remover (calendário / fixar):

- `AppView`, `setAppView`, `loadAppView`, `saveAppView`, `APP_VIEW_KEY`.
- `CalendarViewMode`, `viewMode`, `setViewMode`, `load/saveViewMode`, `VIEW_MODE_KEY`.
- `year`, `month`, `day`, `setYear`, `setMonth`, `goNext`, `goPrev`, `goToToday`.
- `selectedDate`, `selectDate`, `openCreateDialog`, `openEditDialog`, `closeDialog`,
  `editingEventId`, `isDialogOpen`.
- `sidebarDatabases`, `SidebarDatabase`, `load/saveSidebarDatabases`, `addSidebarDatabase`,
  `updateSidebarDatabase`, `removeSidebarDatabase`, `SIDEBAR_DATABASES_KEY`.
- `requestCreateDatabase`: único chamador é `CalendarSidebar` (via `CalendarProvider`).
  Remover do store; em `DatabaseView`, o ramo `pendingDatabaseRequest.type === "create"`
  (~7247-7249) deixa de existir (o tipo do pedido passa a ser só `"open"`).

**Confirmado por grep:** `DatabaseItemPopover` NÃO é exclusivo do calendário (usado pelo
`DatabaseView`). `requestCreateDatabase` e `sidebarDatabases`/`add/update/removeSidebarDatabase`
têm chamadores apenas no calendário (`CalendarSidebar`/`CalendarProvider`/`mobile-nav.test`).

## Backend / schema

- Nova migração `supabase/migrations/<timestamp>_drop_events.sql`:
  ```sql
  drop trigger if exists events_set_updated_at on public.events;
  drop table if exists public.events;
  ```
  (Ajustar nomes de trigger/políticas conforme `supabase/schema.sql` e
  `migrations/20260410120000_init_events.sql`. A tabela `events` não tem FKs de outros
  módulos — confirmar via grep antes de dropar.)
- Atualizar `supabase/schema.sql` para remover a criação da tabela `events`, índice,
  RLS/políticas e trigger (blocos das linhas ~10–67).
- **Nota operacional:** a aplicação em produção precisa de `supabase db push` (ou rodar o
  SQL no dashboard) para efetivar o drop. Marcar como ação manual pendente.

## Ajustes por arquivo

### `src/app/app/page.tsx`
- Remover import/uso de `CalendarProvider`; renderizar `<DatabaseView ... />` direto.
- Passar `userName`, `userEmail`, `userAvatar`, `isDesktop` (preservar layout `h-screen`/`100dvh`).
- Atualizar `metadata.title` (hoje "Nottase · Calendário Anual").

### `src/components/database/DatabaseView.tsx` (~8054 linhas — editar pontualmente)
- Remover imports de `@/components/calendar/DatabaseItemPopover`.
- Trocar `useCalendarStore` → `useAppStore` (mesmos seletores, exceto removidos).
- Remover props `appView`/`onChangeAppView` do componente e o repasse à `ProjectsSidebar`.
- Remover `sidebarDatabases`/`addSidebarDatabase`/`updateSidebarDatabase`/
  `removeSidebarDatabase` e todo o código que os usa:
  - `sidebarDatabasesRef` (~7022-7027), sync em `handleDelete` (~7290-7297),
    `handleCreate` pin (~7216-7220) e parâmetro `pinToSidebar`.
  - O pedido `pendingDatabaseRequest.type === "create"` (~7247-7249) deixa de "fixar na
    sidebar"; apenas cria. Reavaliar se `requestCreateDatabase` ainda tem chamador — se não
    (era só a sidebar do calendário), remover também do store e este ramo.
  - `handleRename`/ícone que atualizam sidebar (~7552-7570): remover os ramos que tocam
    `updateSidebarDatabase`.
- Verificar e ajustar `appView === "calendar"` restantes (se houver).

### `src/components/database/ProjectsSidebar.tsx` (~1502 linhas)
- Remover props `showAppSwitcher`, `appView`, `onChangeAppView` e o import de `AppSwitcher`;
  manter `SidebarTopBar` (novo caminho `@/components/layout/SidebarTopBar`).
- Renderizar o topo (logo + perfil) sem alternador.

### `src/middleware.ts` / rotas
- Nenhuma mudança de rota (o calendário não tinha rota própria; tudo em `/app`). Confirmar
  que nada em `src/lib/supabase/*` referencia eventos.

### Landing / metadados
- `src/app/layout.tsx`: `description` → texto do Workspace.
- `src/app/page.tsx`: `metadata.description` → Workspace.
- `src/app/login/page.tsx:56`: "acessar seus eventos" → "acessar seu workspace" (pt-BR).
- `src/components/marketing/`:
  - `Hero.tsx:21`: "Calendário + workspace em um só lugar" → foco Workspace.
  - `ShowcaseSection.tsx`: remover/reescrever a seção `id: "calendario"` (~70-74).
  - `FeatureGrid.tsx` (~23-29): remover os itens de eventos/grade mensal.
  - `PrivacySection.tsx:14`: "Cada evento e database..." → sem "evento".
  - `AppPreview.tsx`: mock visual de calendário (marcações de eventos) — reescrever para
    um preview do Workspace ou simplificar. Decidir na execução (mínimo: remover conteúdo
    de eventos).
- `src/lib/validations.ts`: remover `eventCreateSchema` (e export relacionados) — confirmar
  que só era usado por `EventDialog`/`EventDetails`.

### Scripts/artefatos
- `tools/*` são scratch e não fazem parte do app (AGENTS.md). Não editar.

## Testes

- Apagar `src/components/calendar/mobile-nav.test.tsx`.
- `src/components/database/database-view.test.tsx`: trocar `useCalendarStore` →
  `useAppStore` (só usa `setState({ activeProjectId: null })`).
- `src/lib/database-recurrence*` e outras specs: verificar se importam `database-calendar`
  ou tipos de evento; ajustar se necessário.

## Ordem de execução sugerida

1. Criar `src/store/useAppStore.ts` (estado do Workspace sem calendário) e um alias/compat se
   preciso para migrar gradualmente.
2. Mover `SidebarTopBar.tsx` e `UserMenu.tsx` para `components/layout/`; atualizar imports.
3. Ajustar `ProjectsSidebar.tsx` (sem alternador) e `DatabaseView.tsx` (sem appView/pinning).
4. Reescrever `src/app/app/page.tsx` para renderizar `DatabaseView` direto.
5. Apagar arquivos exclusivos do calendário (listados acima), `AppSwitcher.tsx`,
   `DatabaseItemPopover.tsx`.
6. Remover `eventCreateSchema` de `validations.ts` e limpar `date-utils.ts`.
7. Atualizar landing/metadados/login.
8. Criar migração `drop events` + atualizar `schema.sql`.
9. Ajustar testes e rodar validação.

## Validação

- `npx tsc --noEmit` → sem erros.
- `npm run lint` → sem novos problemas (2 warnings pré-existentes de `exhaustive-deps`
  podem permanecer).
- `npm test` (`vitest run`) → verde.
- `npm run build` → sucesso.
- `rg -i "calendar|calendário|CalendarEvent|useCalendarStore|/lib/events|EventDialog|fetchEventsInRange" src` → só ocorrências esperadas (namespace `calendar:dbViews:`/`calendar:dbPageLayout:` se mantido) ou nenhuma.
- Manual (`npm run dev`): `/` (landing), `/login`, `/app` abre direto no Workspace; criar
  projeto/database, abrir tabela, busca global focando item; sem menu de calendário.

## Pendências / ações manuais

- Aplicar a migração de drop de `events` no ambiente Supabase (produção) via `supabase db push`
  ou SQL Editor. Sem isso, a tabela permanece (inofensiva) no banco.
- Decidir sobre renomear os prefixos `localStorage` `calendar:dbViews:`/`calendar:dbPageLayout:`
  para `app:` (opcional; exige migração de chaves para não perder preferências salvas).

## Riscos

- `DatabaseView.tsx` tem ~8054 linhas; edições devem ser localizadas (AGENTS.md proíbe reescrever).
- `requestCreateDatabase` só era chamado pela sidebar do calendário — se confirmado, remover
  do store e o ramo correspondente em `DatabaseView`.
- `ANALISE.md`/`README.md` descrevem o calendário; atualizar textos de documentação do produto
  se desejado (fora do escopo funcional, mas recomendável para consistência).
