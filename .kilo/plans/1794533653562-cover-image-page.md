# Plano — Imagem de capa na página do item

## Objetivo

Adicionar uma **imagem de capa** na página de um item (o modal `RowPageContent`,
aberto ao clicar numa linha do database). A capa fica **acima do nome da página**,
ocupa **toda a largura do painel da página** (borda a borda) e o usuário escolhe a
imagem **do computador**. Controles ao passar o mouse: **Trocar** e **Remover**.

## Decisões (confirmadas com o usuário)

- **Área de atuação:** somente a página do item (`RowPageContent`). NÃO aplicar ao
  `PageTemplateDialog`.
- **Largura:** borda a borda do **painel da página** (100% do container do modal).
  Nos layouts `full`/`center` o painel já é a largura toda da área de conteúdo; no
  layout `right` o painel é `max-w-[44rem]` e a capa o acompanha.
- **Altura:** fixa (~`h-48`, 192px) com corte centralizado (`object-cover`).
- **Controles:** botões flutuantes no hover da capa — "Trocar imagem" (abre o
  seletor de arquivo, substitui) e "Remover capa".

## Armazenamento

- Chave reservada nova em `DbRow.values`: `PAGE_COVER_KEY = "__cover"` (mesmo padrão
  de `PAGE_CONTENT_KEY = "__content"` em `src/types/database.ts`).
- O valor é a **URL pública** da imagem no bucket `page-images` (já existente).
- Persistência via o mesmo caminho de `__content`: `updateCell(rowId, "__cover", url)`
  → `onUpdateCell` → RPC `database_row_set_cell` (merge no JSONB). Não é preciso
  migração de schema; `page-images` já está criado com RLS por pasta do usuário.
- **Sem apagar o objeto do Storage ao remover/trocar** (mantém simples e evita
  remover imagem referenciada por histórico). Registrar como limitação conhecida.
  Se desejado depois, `removePageImage(path)` já existe em `src/lib/images.ts`, mas
  exige guardar o *path* também — fora do escopo.

## Arquivos e alterações

### 1. `src/types/database.ts`
- Adicionar `export const PAGE_COVER_KEY = "__cover";` junto de `PAGE_CONTENT_KEY`,
  com comentário pt-BR explicando que guarda a URL da imagem de capa da página.

### 2. `src/components/database/RowPageContent.tsx`
- Ler a capa: `const cover = typeof row.values[PAGE_COVER_KEY] === "string" ? row.values[PAGE_COVER_KEY] : "";`
- Adicionar prop `onChangeCover: (rowId: string, url: string) => void` à interface
  `RowPageContentProps` (mesmo padrão de `onChangeContent`).
- Estado local: `uploadingCover` (bool) e `coverError` (string | null).
- `fileInputRef` (`<input type="file" accept="image/*" hidden>`), acionado pelo botão
  "Trocar imagem".
- Handler de arquivo: reutilizar `uploadPageImage` de `@/lib/images` (valida tipo/tamanho,
  sobe para `<user_id>/<uuid>.<ext>`, devolve URL pública). Em sucesso:
  `onChangeCover(row.id, url)`; em erro: `setCoverError(mensagem)`; sempre limpar o
  `input.value` no `finally` (igual a `PageEditor.tsx:1246-1262`).
- Render da capa **acima do cabeçalho atual** (antes do `<div>` do título em
  `RowPageContent.tsx:138`):
  - Quando **sem capa**: não renderizar nada por padrão; exibir um botão discreto
    "Adicionar capa" (ícone `ImageIcon`) que abre o seletor de arquivo. Colocá-lo de
    forma que não desloque o layout quando ausente (ex.: uma linha fina no topo do
    cabeçalho, alinhada à direita, com hover).
  - Quando **com capa**: um wrapper `relative w-full` (borda a borda, sem padding do
    container) com `<img src={cover} className="h-48 w-full object-cover" />` (usar
    `<img>` simples, não `next/image`, para evitar issues de domínio do Supabase —
    ver `UserMenu.tsx:79-82` que usa `NextImage` com `unoptimized`).
  - Overlay de controles no canto inferior direito, visível no hover
    (`group` / `group-hover:opacity-100`): botões "Trocar imagem" (`ImageIcon`) e
    "Remover" (`Trash2`) que chamam o seletor / `onChangeCover(row.id, "")`.
  - Mostrar `coverError` (se houver) como texto pequeno `text-destructive` sob a capa.
- **Botão "Fechar página" (X)** (`RowPageContent.tsx:141-148`): garantir que continua
  clicável sobre a capa. Como a capa fica acima do cabeçalho, o X — que hoje está no
  cabeçalho — permanece abaixo dela; nada a mudar, mas validar visualmente. Se a capa
  for muito alta e empurrar o X para fora da primeira dobra, considerar o X flutuante
  sobre a capa (avaliar no teste visual; manter simples se não for problema).
- Ajustar o padding do cabeçalho quando houver capa, se necessário (a capa é borda a
  borda; o cabeçalho mantém `pl-3 md:pl-[3.75rem]`).
- A lista de propriedades não deve renderizar a chave `__cover` — já garantido, pois
  ela itera `columns` (ids reais) e não as chaves de `values`.

### 3. `src/components/database/DatabaseView.tsx`
- Adicionar `function updatePageCover(rowId: string, url: string) { updateCell(rowId, PAGE_COVER_KEY, url); }`
  ao lado de `updatePageContent` (`DatabaseView.tsx:3070`).
- Importar `PAGE_COVER_KEY` do `@/types/database` (já importa `PAGE_CONTENT_KEY` — ver
  bloco de imports; ajustar a lista).
- Passar `onChangeCover={updatePageCover}` para `<RowPageContent ... />` (`DatabaseView.tsx:6272`).

## Fluxo de dados

1. Usuário clica "Adicionar capa"/"Trocar imagem" → input de arquivo.
2. `uploadPageImage(file)` valida + sobe para `page-images` + devolve URL pública.
3. `onChangeCover(row.id, url)` → `updateCell` atualiza `values.__cover` no estado
   local (tabela + allRows) e persiste via RPC.
4. Re-render de `RowPageContent` lê `row.values.__cover` e exibe a capa.
5. "Remover capa" → `onChangeCover(row.id, "")` → some a capa (objeto no Storage fica).

## Tratamento de erros / casos de borda

- Arquivo inválido (tipo/tamanho): `uploadPageImage` lança `ImageValidationError` com
  mensagem pt-BR; exibir em `coverError` (`text-destructive`).
- Não autenticado: `uploadPageImage` lança; exibir a mensagem.
- Falha de persistência: `updateCell` já faz patch otimista e **reverte a linha** em
  erro (`DatabaseView.tsx:2400-2416`), propagando o erro via `onUpdateCell`.
- Layout `right` (44rem) vs `full`/`center`: a capa usa `w-full` do container, então
  acompanha cada layout sem lógica extra.
- Mobile: capa borda a borda (`h-48`); ok.

## UI / textos (pt-BR)

- "Adicionar capa", "Trocar imagem", "Remover capa".
- Acessibilidade: `aria-label` nos botões; `alt` não vazio na `<img>` (ex.: "Capa da
  página"); `title` como nos outros botões do arquivo.

## Reutilização (não recriar)

- `uploadPageImage`, `validateImageFile`, `removePageImage`, `MAX_IMAGE_SIZE`,
  `ACCEPTED_IMAGE_TYPES` — `src/lib/images.ts`.
- Padrão de input de arquivo + tratamento de erro — `PageEditor.tsx:1246-1262`.
- Ícones: `ImageIcon` (lucide), `Trash2`.

## Validação (obrigatória antes de concluir)

1. `npm run lint`
2. `npx tsc --noEmit`
3. `npm test`
4. `npm run build`
5. Teste manual: abrir uma página de item, adicionar capa (PNG/JPG), verificar upload,
   trocar, remover, e conferir persistência ao reabrir a página. Testar nos três layouts
   de abertura de página (`full`, `center`, `right`) e em viewport estreita.

## Observações / riscos

- Sem migração de schema (usa `values` JSONB existente). A RLS de `page-images` já
  restringe escrita à pasta do usuário.
- `DatabaseView.tsx` (~7668 linhas) e `RowPageContent.tsx` (~507 linhas): fazer edições
  localizadas, sem reescrita.
- Não tocar em `tools/*` nem em arquivos fora do escopo.
- Limitação: trocar/remover a capa não exclui o objeto antigo do Storage (sem
  vazamento sensível, já que as imagens são por usuário; documentar no código).

## Fora de escopo

- Capa em modelos de página (`PageTemplateDialog`).
- Reposicionar/enquadrar a capa (drag vertical / `object-position`).
- Excluir objetos antigos do Storage ao trocar/remover.
- Capa em outros lugares (calendário, kanban, etc.).
