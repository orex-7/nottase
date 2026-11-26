# P1.2 — Estabilizar props do `DatabaseTable` e callbacks do wrapper

Plano de implementação para o item **P1.2** do
[`1794702236470-performance-audit.md`](./1794702236470-performance-audit.md).
Escopo: **somente estabilização de referências** (props/callbacks). Não mexer em
memoização de linha por célula (P1.1) nem no drag (P1.3).

Objetivo: evitar que **toda mutação de qualquer database** re-renderize a
`<table>` virtualizada, o Kanban e o gráfico, invalidando os `useMemo` internos
do `DatabaseTable` (`databasesById` em `:712`, `linkedDatabase` em `:722`).

---

## Estado atual (verificado no código)

Arquivo único: `src/components/database/DatabaseView.tsx`.

- `persist` (`:6902`) e `patchDatabase` (`:6816`) **já são estáveis** (`deps: []`).
- Já estáveis (dependem só de `[patchDatabase, persist]`):
  `handleUpdateCell` (`:7396`), `handleDeleteRow` (`:7420`),
  `handleAddRow` (`:7336`), `handleApplyTemplate` (`:7376`),
  `handleReorderRows` (`:7445`), `handleRowsReordered` (`:7471`),
  `handleAddTemplate` (`:7501`), `handleDeleteTemplate` (`:7524`),
  `handleUpdateColumns` (`:7328`).
- `DatabaseTable` (`:686`) **não** é `React.memo` (não existe `React.memo` no
  projeto — confirmado por grep).
- Ponto crítico: `allDatabases={databases}` (`:7781`) passa o array cru de
  `useState`, **recriado a cada mutação** (`patchDatabase`/`setDatabases`).
  Isso invalida `databasesById` (`:712`) e `linkedDatabase` (`:722`) a cada
  edição de célula/patch → re-render pesado da tabela/Kanban/gráfico.
- Instabilidade secundária (props do wrapper passadas ao `DatabaseTable`):
  - `handleRename` (`:7300`) — deps `[sidebarDatabases, updateSidebarDatabase]`.
  - `handleUpdateIcon` (`:7315`) — deps `[sidebarDatabases, updateSidebarDatabase]`.
  - `handleDelete` (`:7027`) — deps `[persist, removeSidebarDatabase]` (ok, mas
    lê `databasesRef.current`; sem dependência de `databases`).
  - `onError={setError}` e `onFocusApplied={() => setFocusRequest(null)}`
    (`:7795`, `:7798`) — o segundo é uma arrow **inline nova a cada render**.
- `databasesRef` já existe (`:6810`), sincronizado via `useEffect` (`:6811`).
  É a base para ler valores atuais sem depender de `databases` nas deps.

---

## Decisão de design (definida com o usuário)

**Memoizar uma lista derivada no wrapper** e mantê-la com o conteúdo completo
(as relações continuam funcionando). A prop `allDatabases` recebe a referência
estável; só muda quando o **conteúdo relevante** muda.

Trade-off aceito: manter o array inteiro (não trocar por `database` + índice de
relações) para não refatorar `databasesById`, `relatedDatabaseFor` e o cálculo de
rollup em `:2399`. Risco menor, contrato do componente inalterado.

Complemento recomendado: envolver `DatabaseTable` em `React.memo` com
comparador customizado, para que mutações de **outros** databases não re-renderizem.

---

## Plano de implementação

### 1. Estabilizar `allDatabases` (núcleo do P1.2)

- Criar `allDatabasesRef = useRef<DatabaseModel[]>(databases)` ao lado de
  `databasesRef` (`:6810`), mantendo-o atualizado no mesmo `useEffect` de
  `databasesRef` (`:6811`).
- Criar uma versão memoizada/estável. Duas opções equivalentes (escolher uma):
  - **1a (simples):** passar `databasesRef.current` como `allDatabases` — a
    referência só muda quando o `useEffect` roda (após render), mas o updater
    de estado cria um novo array a cada mutação, então isso sozinho **não**
    estabiliza. Preferir 1b.
  - **1b (recomendada):** `const allDatabasesForTable = useMemo(...)` derivado de
    `databases`, com `deps` que só mudam quando muda o que a tabela realmente
    consome: conjunto de `id`s + `columns` (relações/rollup) + `linkedDatabaseId`
    de cada database. Hash estável (ex.: string `id:relationDatabaseId`).
- Passar `allDatabases={allDatabasesForTable}` em `:7781`.
- **Atenção:** o conteúdo de `columns` muda quando o usuário edita propriedades
  do database aberto — nesse caso a referência **deve** mudar (a coluna de
  relação precisa re-resolver). O memo só elimina re-render em mutações que
  **não** alteram colunas/relações (ex.: `rows` atualizados por `handleUpdateCell`).

> Risco a validar: `databasesById` (`:712`) e `linkedDatabase` (`:722`) também
> são `useMemo`. Se `allDatabasesForTable` mudar de identidade só quando
> necessário, eles deixam de recalcular a cada edição de célula.

### 2. Estabilizar props de callback do wrapper

- **`handleRename` (`:7300`)** e **`handleUpdateIcon` (`:7315`)**: substituir a
  leitura direta de `sidebarDatabases` por uma leitura via ref (criar
  `sidebarDatabasesRef` sincronizado como `databasesRef`) e reduzir as deps para
  `[patchDatabase, persist, updateSidebarDatabase]`. `updateSidebarDatabase` vem
  do store Zustand (identidade estável) — confirmar que é selecionado
  individualmente (já é, `:6631`).
- **`onFocusApplied` (`:7798`)**: extrair para `const handleFocusApplied =
  useCallback(() => setFocusRequest(null), [])` e passar essa referência estável.
- **`onError` (`:7795`)**: `setError` de `useState` já é estável; sem mudança.

### 3. Envolver `DatabaseTable` em `React.memo` (complemento)

- `const DatabaseTable = memo(function DatabaseTable(props) { ... })` com
  comparador (`areEqual`) que trata `database` e `allDatabases` por identidade e
  os callbacks por identidade (já estáveis após passos 1–2).
- Como `key={selected.id}` (`:7777`) já remonta ao **trocar** de database, o
  `memo` atua sobre edições dentro do database aberto.
- **Guardar:** se o comparador ignorar `database.rows`, o Kanban/tabela não
  atualiza após `add/delete/update`. Critério de igualdade deve considerar
  `database` (inclui `rows`, `columns`, `templates`) por identidade — a referência
  de `database` muda legitimamente via `patchDatabase`.

---

## Arquivos afetados

- `src/components/database/DatabaseView.tsx` (único arquivo).

Não alterar: `DatabaseTable`'s tipos (`DatabaseTableProps`, `:615`) — contrato
preservado. Nenhuma migração, nenhuma dependência nova.

---

## Riscos e pontos de verificação

1. **Memo mascarando atualização de relações.** Se o hash de
   `allDatabasesForTable` não incluir `columns`/`relationDatabaseId`, uma coluna
   de relação recém-criada pode não aparecer. Incluir esses campos no hash.
2. **`memo` + comparador customizado errado** pode congelar a UI. Validar
   add/delete/edit de linha, reorder e Kanban.
3. **`sidebarDatabases` via ref**: garantir que o ref é atualizado no mesmo
   ciclo do estado (efeito) para o rename/ícone não usar valor defasado.
4. Kanban (`renderCardProperty`/`renderCell` passados por prop, `:6260`) ainda
   recebem funções não-memoizadas — **fora de escopo** (é P1.1, item 1 do roteiro).
   Registrar como pendência se o re-render do Kanban persistir após P1.2.

---

## Validação

Comandos (rodar manualmente — não há CI; ver `AGENTS.md`):

- `npx tsc --noEmit`
- `npm run lint` (2 warnings pré-existentes de `react-hooks/exhaustive-deps` em
  `DatabaseView.tsx`/`PageEditor.tsx` — não perseguir)
- `npm test` (vitest)
- `npm run build`

Verificação de comportamento (React Profiler / DevTools):

- Editar 1 célula em database com muitas linhas/colunas **não** deve re-renderizar
  linhas não afetadas nem o Kanban/gráfico; `databasesById`/`linkedDatabase`
  (`:712`/`:722`) não devem recalcular.
- Mutações de **outro** database não devem re-renderizar a tabela aberta (prova
  do `React.memo`).
- Rename/ícone continuam refletindo na sidebar do calendário quando fixado.
- Criação/edição de coluna de relação continua resolvendo o database de destino
  (hash correto) e o link ao lado do nome (`:722`).

Testes existentes relevantes (não pinam internals deste item, mas cobrem fluxos):
`database-view.test.tsx`.

---

## Critério de conclusão

- `allDatabases` passa referência estável que só muda quando muda o conteúdo
  relevante para relações/rollup.
- `handleRename`/`handleUpdateIcon`/`onFocusApplied` com deps mínimas (sem
  `databases`/`sidebarDatabases` cru quando evitável).
- `DatabaseTable` memoizado com comparador correto.
- `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build` sem erros novos.
- Nenhuma alteração fora de `DatabaseView.tsx`; contrato do `DatabaseTable`
  inalterado.

## Fora de escopo

- Memoização da linha/tabela por célula e isolamento de estado por célula (P1.1).
- Otimização do `handleDragMove` (P1.3).
- Memoizar `renderCell`/`renderCardProperty` no Kanban (parte de P1.1).

> Implementação exige agente com permissão de edição de código.
