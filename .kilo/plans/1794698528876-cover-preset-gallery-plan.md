# Plano — Galeria de imagens preset no popover "Trocar imagem"

## Objetivo
Adicionar, ao popover **"Trocar imagem"** da capa da página do item (componente `RowPageContent`), uma **galeria de imagens preset** que o usuário clica para definir como capa — sem precisar subir arquivo. As imagens preset ficam **empacotadas** em `public/cover-presets/` e são referenciadas por caminho relativo (ex.: `/cover-presets/01.jpg`).

## Decisões já tomadas (com o usuário)
1. **Tipo de opções**: galeria de imagens prontas (presets), não upload/URL/histórico.
2. **Origem dos arquivos**: empacotadas no repositório em `public/cover-presets/`.
3. **Estrutura do popover**: **abas** — "Galeria" (grid de thumbnails) e "Fazer upload" (upload atual). A ação "Remover capa" fica no rodapé. Espelha o seletor de ícone já existente.
4. **Seleção**: clicar na thumbnail **aplica imediatamente** (`onChangeCover`) e fecha o popover — igual ao seletor de ícones (`RowPageContent.tsx:617`).
5. **Arquivos .jpg**: o agente de implementação deixa o **código pronto** (lista de presets + componente). Os arquivos `.jpg` reais são adicionados depois em `public/cover-presets/` (não podem ser fabricados no código).

## Contexto atual do código (verificado)
- Popover "Trocar imagem": `src/components/database/RowPageContent.tsx:421-462`. Hoje tem só **Fazer upload** (`fileInputRef.current?.click()`) e **Remover capa** (`onChangeCover(row.id, "")`).
- Estado da capa: `cover` = `row.values[PAGE_COVER_KEY]` (`__cover`, `src/types/database.ts:412`), persistido via `onChangeCover(rowId, url)` → `DatabaseView.tsx:3077 updatePageCover`.
- Upload atual: `handleCoverSelected` (`RowPageContent.tsx:264`) chama `uploadPageImage` (`src/lib/images.ts:75`), que sobe no bucket `page-images` e devolve URL pública.
- Padrão de abas já existente no mesmo arquivo: seletor de ícone tem abas **Ícones / Fazer upload** com `iconPickerTab` (`RowPageContent.tsx:138`, botões em `553-578`).
- **Não existe** pasta `public/` no repo (AGENTS.md confirma) — precisa ser criada. Build é `output: "standalone"` (`next.config.mjs`) para o app Electron; assets em `public/` são servidos normalmente e ficam disponíveis no desktop.
- A capa usa `<img>` simples (não `next/image`), ver `RowPageContent.tsx:363-378`. Não é preciso mexer em `next.config.mjs` (`images.remotePatterns`) porque presets são caminhos relativos.
- Testes: Vitest + jsdom, specs colocados em `src/**/*.{test,spec}.{ts,tsx}`. Existe padrão de teste puro de lib em `src/lib/database-icons.test.ts`.

## Arquivos a alterar / criar

### 1. Criar `src/lib/cover-presets.ts` (novo)
Módulo de dados puro, espelhando `src/lib/database-icons.ts`.
- Exportar uma constante `COVER_PRESETS: { id: string; url: string; label: string }[]`.
- `url` = caminho relativo `/cover-presets/NN.jpg` (ex.: `/cover-presets/01.jpg`).
- `label` = descrição pt-BR curta (ex.: "Montanhas ao amanhecer"), usada em `alt`/`title`.
- Incluir um comentário no topo explicando que os arquivos `.jpg` correspondentes precisam existir em `public/cover-presets/` e a convenção de nomes.
- Deixar a lista inicial com **~12 presets** (ajustável). IDs estáveis (`"01"`..`"12"`).

### 2. Criar a pasta `public/cover-presets/` com um arquivo de apoio
- Adicionar `public/cover-presets/README.md` (ou `.gitkeep` + comentário) documentando: nomes esperados (`01.jpg` .. `12.jpg`), proporção recomendada ~16:9 ou 3:2, tamanho sugerido ≤ 300 KB cada, licença de uso.
- **Não** gerar os `.jpg` (ficam pendentes para o usuário/implementação). A UI deve tolerar ausência: `onError` na thumbnail esconde/quebrinha o card de forma discreta (ver item 3), para que o app não quebre antes dos arquivos existirem.

### 3. Editar `src/components/database/RowPageContent.tsx`
- Importar `COVER_PRESETS` de `@/lib/cover-presets`.
- Adicionar estado de aba do popover da capa (espelhando `iconPickerTab`):
  `const [coverTab, setCoverTab] = useState<"gallery" | "upload">("gallery");`
- Ao abrir o menu (`setOpenCoverMenu(true)` em `RowPageContent.tsx:411`), resetar `setCoverTab("gallery")`.
- Substituir o conteúdo do `<div role="menu" aria-label="Opções da imagem da capa">` (`421-462`) por:
  - **Cabeçalho com abas** (modelo: `RowPageContent.tsx:552-578`): botões "Galeria" e "Fazer upload" com `aria-pressed` e classes `cn(...)` idênticas ao seletor de ícone; `role="tablist"` opcional.
  - **Aba "Galeria"** (`coverTab === "gallery"`): grid de thumbnails `grid grid-cols-3 gap-1` (o popover atual é `w-48`; aumentar para `w-64`/`w-72` e adicionar `max-h-[40vh] overflow-y-auto` como no seletor de ícone, `RowPageContent.tsx:604`). Cada item:
    ```tsx
    <button type="button" aria-label={preset.label} title={preset.label}
      onClick={() => { onChangeCover(row.id, preset.url); setOpenCoverMenu(false); }}
      className="overflow-hidden rounded border hover:opacity-90">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={preset.url} alt="" className="h-16 w-full object-cover" loading="lazy" />
    </button>
    ```
    Marcar a ativa comparando `cover === preset.url` (traço de seleção, como o `active` dos ícones).
  - **Aba "Fazer upload"** (`coverTab === "upload"`): mover o botão **Fazer upload** atual (com `Loader2`/`ImageIcon` e `disabled={uploadingCover}`) para cá.
  - **Rodapé** (fora das abas): botão **Remover capa** atual (ícone `Trash2`, `onChangeCover(row.id, "")`).
- Manter `aria-label`, nomes de botão e texto pt-BR existentes ("Fazer upload", "Remover capa", "Opções da imagem da capa") para não quebrar testes/leitores de tela.
- Preservar o comportamento de fechar ao clicar fora (overlay `fixed inset-0` em `423-427`) e ao aplicar.

### 4. (Opcional recomendado) `src/lib/cover-presets.test.ts` (novo)
Espelhando `database-icons.test.ts`:
- `COVER_PRESETS` não vazio, sem `id`/`url` repetidos.
- Todo `url` começa com `/cover-presets/` e termina em `.jpg`.

## Fluxo de dados
`clique na thumbnail` → `onChangeCover(row.id, preset.url)` → `DatabaseView.updatePageCover` (`DatabaseView.tsx:3077`) → `updateCell(rowId, "__cover", url)` → persiste em `database_rows.values`. Sem mudança de schema, sem migration. A capa preset é indistinguível de uma capa enviada (mesma chave `__cover`).

## Riscos e observações
- **Arquivos ausentes**: como os `.jpg` serão adicionados depois, adicionar `onError` no `<img>` do preset (esconder o botão ou aplicar `opacity-0`) evita cards quebrados. Alternativa: só incluir na lista presets cujos arquivos já existam.
- **Peso no repo/app desktop**: imagens empacotadas aumentam o bundle do Electron. Manter ~12 arquivos otimizados (≤ 300 KB cada).
- **Cache**: `page-images` usa `cacheControl: 3600`; presets servidos de `public/` seguem o cache padrão do Next — sem impacto.
- **Remoção de objeto antigo do Storage**: já é limitação conhecida e documentada (`RowPageContent.tsx:360-362`); escolher preset apenas troca a URL, não remove upload anterior. Fora do escopo.
- Não alterar `next.config.mjs`, `images.ts`, schema ou migrations.

## Validação (implementação)
1. `npm run lint` — sem novos erros (2 warnings preexistentes são ok).
2. `npx tsc --noEmit` — sem erros de tipo.
3. `npx vitest run` — incluir o novo teste de `cover-presets` (se criado).
4. `npm run build` — build de produção ok.
5. Verificação manual: abrir página de item com capa, clicar "Trocar imagem" → abas visam Galeria/Upload; clicar um preset aplica e fecha; "Fazer upload" continua funcionando; "Remover capa" continua funcionando.

## Pendência do usuário
- **Adicionar os arquivos** `public/cover-presets/01.jpg` .. `NN.jpg` (nomes conforme `COVER_PRESETS` em `src/lib/cover-presets.ts`). Até lá, a aba Galeria mostrará cards sem imagem (mitigado pelo `onError`).

## Fora de escopo
- Busca/filtro na galeria, categorias/temas, reordenar/gerenciar presets, upload de novos presets pelo usuário, campo de URL, coleção pessoal de uploads.
