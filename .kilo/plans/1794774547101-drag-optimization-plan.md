# Plano — Otimizar o drag da Tabela (P1.3)

Alvo do P1.3 do relatório de performance
(`.kilo/plans/1794702236470-performance-audit.md`): o `handleDragMove` do
dnd-kit faz **layout síncrono** (`querySelectorAll` +
`getBoundingClientRect()` de todas as células/linhas) a cada evento de
movimento, e dispara `setState` (`setColumnDragOrder` / `setRowDropBeforeId`) a
cada movimento — o que re-renderiza a tabela inteira durante o arraste
(layout thrashing, ver P1.1).

Este plano cobre **apenas** o drag da tabela (linhas e colunas). Não inclui a
memoização geral (P1.1/P1.2) nem os problemas de dados (P2+).

## Objetivo

1. Medir a geometria **uma vez** no `DragStart` e cachear os `rects`.
2. No `DragMove`, apenas comparar a posição do ponteiro com os `rects`
   cacheados — sem tocar no DOM.
3. Aplicar **throttling via `requestAnimationFrame`** nos `setState` de drag.

## Contexto do código (verificado)

- Arquivo: `src/components/database/DatabaseView.tsx`
  - `handleDragStart`: `:978`
  - `handleDragMove`: `:997` (colunas `:1002-1044`; linhas `:1046-1066`)
  - `handleDragEnd`: `:1069`
  - `handleDragCancel`: `:1084`
  - `draggedCenter`: `:970` (já usa `active.rect.current.translated` — não lê DOM)
  - `commitColumnDrag`: `:2923` (lê `columnDragOrder` e `visibleColumns`)
  - refs: `tableHeadRef` (`:1153`, `<thead>`), `tableScrollRef` (`:1129`, div rolável)
  - estados de drag: `draggingRowId` `:915`, `rowDropBeforeId` `:917`,
    `draggingColumnId` `:919`, `columnDragOrder` `:925`, `draggingColumnBox` `:930`
  - `DropRow` recebe `dropBefore={draggingRowId !== null && rowDropBeforeId === row.id}` (`:6164`)
  - `orderedVisibleColumns = columnDragOrder ?? visibleColumns` (`:1723`) alimenta
    `<colgroup>` e `<thead>`
- Helper puro: `moveColumnTo` em `src/components/database/database-fields.ts:452`
  (já testado em `database-fields.test.ts`).
- Teste existente de drag: `src/components/database/database-view.test.tsx:651`
  (usa `fireEvent.dragStart`/`dragOver` do HTML5 DnD nativo — **não** o dnd-kit;
  não exercita `handleDragMove`, então não é um teste de regressão útil aqui).
- Sem `React.memo` no projeto; não introduzir dependências novas.

### Geometria cacheada — decisão central

Hoje o `handleDragMove` mede o DOM porque os `rect`s mudam durante o arraste
(a pré-visualização das colunas reordena; a lista de linhas pode rolar).

Decisão: **cachear `rects` no `DragStart`** e comparar o ponteiro com eles.
Como navegar até um array de `rects` medidos uma vez é a mudança pedida,
se o usuário rolar a tabela durante o arraste, os `rects` cacheados ficam
desatualizados. Para manter correção:

- Na coluna, o item arrastado é o cabeçalho sticky com `overflow` horizontal;
  a pré-visualização reordena visualmente as colunas mas as **posições de
  hit-test** devem continuar sendo as do início do arraste (mesma semântica de
  "sobre qual coluna está o centro"). Cachear os `rects` no `DragStart`
  reproduz a lógica atual sem o custo por movimento.
- Nas linhas, cacheados os `rects` do `DragStart`. Se a tabela tiver rolagem
  vertical durante o arraste, recalcular o cache em `onScroll` do container
  (barato: só no evento de scroll, não a cada `dragmove`). Como o `TouchSensor`
  usa delay de 250ms e a alça de arraste exige mouse, o caso de rolar arrastando
  com o mouse é raro; a mitigação no `onScroll` cobre o caso.

Alternativa mais simples (se a precisão pós-scroll não importar): cachear só no
`DragStart` e **ignorar** scroll durante o arraste. Recomendação: implementar o
cache no `DragStart` + invalidação no `onScroll` (baixo custo, comportamento
correto).

## Tarefas de implementação

### 1. Cache de geometria no `DragStart` (refs)

- Criar refs para o cache (não é estado — não deve re-renderizar):
  - `columnRectsRef = useRef<{ id: string; left: number; right: number; width: number }[]>([])`
  - `rowRectsRef = useRef<{ id: string; top: number; bottom: number; height: number; nextId: string | null }[]>([])`
- Extrair funções `measureColumnRects()` e `measureRowRects()` que fazem os
  `querySelectorAll` + `getBoundingClientRect()` **uma vez** e preenchem as refs.
  Para linhas, capturar `nextId` a partir do `<tr>` seguinte (substitui o
  `nextElementSibling` atual em `:1059`).
- Em `handleDragStart`:
  - `type === "column"`: manter `setDraggingColumnId`, `setColumnDragOrder(visibleColumns)`,
    `setDraggingColumnBox`, e chamar `measureColumnRects()`.
  - `type === "row"`: `setDraggingRowId(...)` e chamar `measureRowRects()`.

### 2. `handleDragMove` sem DOM + `requestAnimationFrame`

- Adicionar refs de agendamento por alvo:
  - `pendingColumnMoveRef = useRef<number | null>(null)` (id do rAF)
  - `pendingRowMoveRef = useRef<number | null>(null)`
  - e guardar o último `center` calculado em refs (`lastColumnCenterRef`,
    `lastRowCenterRef`) para o frame usar o valor mais recente.
- Reescrever `handleDragMove` para apenas:
  1. Calcular `center = draggedCenter(event)` (já não lê DOM).
  2. Guardar `center` na ref correspondente.
  3. Se já houver um rAF agendado, retornar (coalescing).
  4. Agendar `requestAnimationFrame(() => { ... })` que:
     - Coluna: compara `center` com `columnRectsRef.current` (find do intervalo
       `left <= center <= right`), calcula `targetId`/`after` com a mesma régua
       atual (`center - rect.left > rect.width / 2`), trata o caso "passou da
       última" (`lastId`/`rect.right`), e chama
       `setColumnDragOrder(cur => moveColumnTo(base, draggedId, beforeId))`
       preservando o early-return quando nada muda.
     - Linha: compara `center` com `rowRectsRef.current`, deriva `next`
       (`center - rect.top > rect.height/2 ? rect.nextId : rect.id`), e chama
       `setRowDropBeforeId(cur => (cur === next ? cur : next))`.
     - Limpar a ref de agendamento ao final.
- Preservar a semântica exata das condições atuais (`continue` em `id === draggedId`,
  `id` vazio, `if (!lastId || !rect || center <= rect.right) return`, etc.).

### 3. Invalidação do cache em scroll (mitigação de geometria desatualizada)

- No container de scroll da tabela (`tableScrollRef`, div em `:5232`), adicionar
  um handler `onScroll` que, **se** houver arraste ativo
  (`draggingRowId !== null` ou `draggingColumnId !== null`), remede
  (`measureRowRects()` / `measureColumnRects()`). Não fazer nada quando não há
  arraste (evita custo no scroll normal).
- Guardar `draggingRowId`/`draggingColumnId` em refs espelhadas para o handler
  não depender de closures antigas (handler estável via `useCallback`).

### 4. Limpeza no `DragEnd`/`DragCancel`

- Cancelar rAFs pendentes (`cancelAnimationFrame`) e limpar
  `pendingColumnMoveRef`/`pendingRowMoveRef` e as refs de `center`/cache em
  `handleDragEnd` (`:1069`) e `handleDragCancel` (`:1084`), junto dos `setState`
  já existentes.
- Garantir que o `setState` final (commit) não fique preso atrás de um rAF
  agendado: fazer flush sincronamente ou apenas limpar o agendamento (o commit
  lê `columnDragOrder`/`rowDropBeforeId` do estado já atualizado).

### 5. Estabilidade dos handlers

- Não é obrigatório para o ganho, mas ajuda: manter `handleDragStart/Move/End/Cancel`
  como funções declaradas (como estão) ou envolver em `useCallback` com deps
  mínimas. Se envolver, garantir que `measure*` usem refs, não `columns`/`tableRows`
  diretamente, para deps estáveis. Isso reduz re-renders do `DndContext`.

## Comportamento que NÃO deve mudar

- Reordenar colunas por arraste do cabeçalho; reordenar linhas pela alça.
- Overlay com o tamanho da célula (`draggingColumnBox`).
- Indicador de "soltar antes de" (`DropRow.dropBefore`).
- Early-returns: nenhum `setState` quando a ordem/nova posição não muda.
- Não persistir nada até o `DragEnd` (`commitColumnDrag` grava `columns`;
  `moveRow` grava a ordem das linhas).

## Validação

Após implementar (repo sem CI — rodar manualmente, ver `AGENTS.md`):

- `npx tsc --noEmit`
- `npm run lint` (esperado: apenas os 2 warnings pré-existentes)
- `npm test`
- `npm run build`
- Manual: arrastar uma coluna e uma linha num database com muitas colunas/linhas
  e observar (React Profiler) que:
  - o número de `getBoundingClientRect` por arraste cai para ~1× por arraste
    (não por movimento);
  - os `setState` de drag são coalescidos por frame (rAF);
  - a ordem final gravada é a esperada (persistência no `DragEnd`).
- Teste de regressão útil: cobrir a lógica de hit-test agora pura. Recomendado
  extrair a comparação `center` × `rects` para uma função pura (ex.:
  `resolveColumnDropTarget(rects, draggedId, center)` e
  `resolveRowDropTarget(rects, center)`) em `database-fields.ts` (ou arquivo
  próximo) e testá-la em `database-fields.test.ts`, já que o `fireEvent` do
  teste atual não exercita o dnd-kit.

## Riscos / pontos de atenção

- **Geometria desatualizada se rolar durante o arraste** — mitigado pela tarefa 3;
  sem ela, aceitar imprecisão pós-scroll.
- **rAF e desmontagem**: sempre `cancelAnimationFrame` no cleanup (end/cancel);
  considerar `useEffect` de unmount que limpa os rAFs.
- **StrictMode/double-invoke** (dev): os rAFs em refs são idempotentes; garantir
  que agendar duas vezes não duplique trabalho (checar `pendingRef.current !== null`).
- Não alterar P1.1/P1.2 neste plano (ficam para outra PR), mas o ganho de rAF
  reduz a re-render durante o arraste mesmo sem memoização.

## Fora de escopo

- `React.memo`/`useCallback` geral (P1.1, P1.2).
- Cache de dados (P2.x), code-splitting (P3.5), medições P3.2.
- Reescrita do `DatabaseView.tsx` (editar de forma localizada).
