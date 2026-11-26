import { Extension, Node, mergeAttributes } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Mapping } from "@tiptap/pm/transform";
import type { Editor } from "@tiptap/react";

/**
 * Layout lado a lado (estilo Notion): um container `div[data-block-columns]`
 * com DUAS colunas (`div[data-block-column]`), cada uma aceitando blocos
 * (`block*`). Serve para posicionar, por exemplo, uma imagem ao lado de outra
 * imagem ou de um parágrafo.
 *
 * O layout é serializado no próprio HTML (atributos `data-block-columns` /
 * `data-block-column`), então persiste junto com o conteúdo da página sem
 * precisar de schema extra.
 */

/** Coluna individual do layout lado a lado. */
export const BlockColumn = Node.create({
  name: "blockColumn",
  content: "block+",
  isolating: true,
  parseHTML() {
    return [{ tag: "div[data-block-column]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-block-column": "true",
        class: "block-column",
      }),
      0,
    ];
  },
});

/** Container de 2 (ou mais) colunas lado a lado. */
export const BlockColumns = Node.create({
  name: "blockColumns",
  group: "block",
  content: "blockColumn blockColumn+",
  isolating: true,
  parseHTML() {
    return [{ tag: "div[data-block-columns]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-block-columns": "true",
        class: "block-columns",
      }),
      0,
    ];
  },
});

/** Chave do plugin de limpeza de colunas esvaziadas ao excluir conteúdo. */
const BLOCK_COLUMNS_CLEANUP_KEY = new PluginKey("blockColumnsCleanup");

/**
 * Uma coluna (`blockColumn`) é considerada "vazia" quando não tem filhos ou
 * quando todos os seus blocos são parágrafos sem texto (o esquema exige
 * `block+`, então uma coluna esvaziada normalmente mantém um parágrafo vazio).
 */
function isColumnEmpty(column: PMNode): boolean {
  if (column.childCount === 0) return true;
  let empty = true;
  column.forEach((block) => {
    if (!(block.type.name === "paragraph" && block.content.size === 0)) {
      empty = false;
    }
  });
  return empty;
}

/**
 * Aplica a limpeza de colunas esvaziadas sobre `tr` (transação local, antes de
 * despachar). Percorre as colunas que existiam em `oldDoc`, mapeia suas posições
 * para o documento atual e remove as que ficaram vazias APÓS a alteração.
 *
 * Um container de colunas com menos de 2 colunas restantes é dissolvido: o
 * conteúdo dos blocos internos sobe para o nível superior (fora das colunas),
 * como é feito ao soltar um bloco arrastado para fora.
 *
 * Devolve `true` quando alterou o documento.
 */
function cleanupEmptiedColumns(
  tr: import("@tiptap/pm/state").Transaction,
  oldDoc: PMNode,
  nodes: import("@tiptap/pm/model").Schema["nodes"],
  mapping: import("@tiptap/pm/transform").Mapping,
): boolean {
  // Colunas que estavam NÃO vazias no documento antigo (por posição). São as
  // únicas candidatas a remoção — uma coluna que já era vazia não é mexida.
  const oldNonEmpty: number[] = [];
  oldDoc.descendants((node, pos) => {
    if (node.type.name === "blockColumn" && !isColumnEmpty(node)) {
      oldNonEmpty.push(mapping.map(pos, -1));
    }
    return true;
  });
  if (oldNonEmpty.length === 0) return false;
  const oldNonEmptySet = new Set(oldNonEmpty);

  // Containers de colunas no documento atual (da direita para a esquerda, para
  // que alterações não desloquem as posições ainda não processadas).
  const containers: { pos: number; node: PMNode }[] = [];
  tr.doc.descendants((node, pos) => {
    if (node.type.name === "blockColumns") {
      containers.push({ pos, node });
      return false;
    }
    return true;
  });

  let changed = false;
  for (let i = containers.length - 1; i >= 0; i -= 1) {
    const { pos, node } = containers[i];
    // Mantém colunas: descarta as que ficaram vazias APÓS esta alteração (eram
    // não vazias antes). Colunas naturalmente vazias permanecem.
    const keptColumns: PMNode[] = [];
    let childPos = pos + 1;
    node.forEach((col) => {
      const wasNonEmpty = oldNonEmptySet.has(childPos);
      const nowEmpty = isColumnEmpty(col);
      const remove = wasNonEmpty && nowEmpty;
      if (!remove) keptColumns.push(col);
      childPos += col.nodeSize;
    });
    if (keptColumns.length === node.childCount) continue; // nada a remover

    if (keptColumns.length >= 2) {
      // Ainda é um layout válido: substitui o container sem a coluna removida.
      tr.replaceWith(
        pos,
        pos + node.nodeSize,
        nodes.blockColumns.create(node.attrs, keptColumns),
      );
      changed = true;
      continue;
    }

    // Menos de 2 colunas: dissolve o layout e sobe o conteúdo para o topo.
    const inner: PMNode[] = [];
    for (const col of keptColumns) {
      col.forEach((block) => inner.push(block));
    }
    const replacement: PMNode[] =
      inner.length > 0 ? inner : [nodes.paragraph.create()];
    tr.replaceWith(pos, pos + node.nodeSize, replacement);
    changed = true;
  }

  return changed;
}

/**
 * Remove automaticamente a coluna que foi esvaziada ao excluir seu conteúdo num
 * layout lado a lado. Sem isso, apagar o bloco que o usuário arrastou para o lado
 * de outro deixaria uma coluna (vazia) "presa" na página.
 *
 * Roda em `appendTransaction`, cobrindo QUALQUER forma de exclusão (teclado,
 * menu de imagem, comandos programáticos).
 */
export const BlockColumnsCleanup = Extension.create({
  name: "blockColumnsCleanup",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: BLOCK_COLUMNS_CLEANUP_KEY,
        appendTransaction(transactions, oldState, newState) {
          if (!transactions.some((t) => t.docChanged)) return null;
          // Mapeamento do documento ANTIGO para o NOVO (soma dos steps das
          // transações aplicadas). Necessário para localizar, no novo documento,
          // as colunas que existiam antes da exclusão.
          const mapping = new Mapping();
          for (const t of transactions) {
            if (t.docChanged) mapping.appendMapping(t.mapping);
          }
          const tr = newState.tr;
          const changed = cleanupEmptiedColumns(
            tr,
            oldState.doc,
            newState.schema.nodes,
            mapping,
          );
          if (!changed) return null;
          // Reposiciona o cursor se ele apontava para conteúdo removido.
          const selFrom = tr.mapping.map(newState.selection.from, -1);
          const fixed = TextSelection.near(tr.doc.resolve(selFrom), 1);
          if (fixed) tr.setSelection(fixed);
          return tr;
        },
      }),
    ];
  },
});


/**
 * Obtém a posição inicial de um nó de nível superior (bloco) que **contém** a
 * posição `pos` (ou que começa nela). Devolve `null` quando o bloco já é um
 * container de colunas (não aninha colunas).
 */
function topLevelBlockAt(
  editor: Editor,
  pos: number,
): { pos: number; nodeSize: number; isColumns: boolean } | null {
  const doc = editor.state.doc;
  let result: { pos: number; nodeSize: number; isColumns: boolean } | null =
    null;
  doc.forEach((node, offset) => {
    // Limite superior EXCLUSIVO: as posições usadas aqui são sempre o INÍCIO de
    // um bloco. Com `<=`, uma posição no fim de um bloco (ex.: logo após um
    // `blockColumns`) também casaria com ele, e o bloco seguinte seria tratado
    // como o anterior — quebrando o arraste ao lado de um layout existente.
    if (pos >= offset && pos < offset + node.nodeSize) {
      result = {
        pos: offset,
        nodeSize: node.nodeSize,
        isColumns: node.type.name === "blockColumns",
      };
    }
  });
  return result;
}

/**
 * Devolve uma cópia do bloco com ajustes para conviver bem num layout lado a
 * lado. Em especial, uma IMAGEM que tenha `width`/`height` explícitos (gravados
 * pelo redimensionamento) é normalizada para preencher a largura da coluna:
 * removemos os atributos de tamanho, de modo que `max-width:100%` (CSS) estique
 * a imagem até a largura da coluna. Assim, duas imagens lado a lado ficam com o
 * MESMO tamanho (uma coluna cada), independentemente do tamanho anterior.
 */
function normalizeForColumn(
  node: import("@tiptap/pm/model").Node,
): import("@tiptap/pm/model").Node {
  if (node.type.name !== "image") return node;
  if (node.attrs.width == null && node.attrs.height == null) return node;
  return node.type.create({ ...node.attrs, width: null, height: null });
}

/**
 * Normaliza as imagens de um container de colunas recém-montado: cada coluna que
 * contenha uma única imagem tem essa imagem esticada à largura da coluna.
 * `Type` é o tipo do nó `blockColumns` (para recriar o container).
 */
function normalizeColumnsImages(
  columns: import("@tiptap/pm/model").Node,
  columnType: import("@tiptap/pm/model").NodeType,
): import("@tiptap/pm/model").Node {
  const newColumns: import("@tiptap/pm/model").Node[] = [];
  columns.forEach((col) => {
    const blocks: import("@tiptap/pm/model").Node[] = [];
    col.forEach((block) => blocks.push(normalizeForColumn(block)));
    newColumns.push(columnType.create(col.attrs, blocks));
  });
  return columns.type.create(columns.attrs, newColumns);
}

/**
 * Coloca o bloco em `from` AO LADO do bloco em `target`, formando um layout de
 * duas colunas. `side` define se o bloco arrastado fica à esquerda ou à direita
 * do alvo. Quando um dos blocos já é um container de colunas, o bloco arrastado
 * é anexado como uma nova coluna dele (até um limite razoável). Imagens são
 * redimensionadas à largura da coluna, para que fiquem com o mesmo tamanho.
 */
export function placeBlocksSideBySide(
  editor: Editor,
  from: number,
  target: number,
  side: "left" | "right",
  columnIndex: number | null = null,
): boolean {
  const doc = editor.state.doc;
  const dragged = topLevelBlockAt(editor, from);
  const targetBlock = topLevelBlockAt(editor, target);
  if (!dragged || !targetBlock) return false;
  // Não faz sentido parear um bloco com ele mesmo.
  if (dragged.pos === targetBlock.pos) return false;

  const draggedNode = doc.nodeAt(dragged.pos);
  const targetNode = doc.nodeAt(targetBlock.pos);
  if (!draggedNode || !targetNode) return false;

  const columnType = editor.schema.nodes.blockColumn;
  const tr = editor.state.tr;
  // Remove primeiro o arrastado (as posições do alvo podem mudar).
  const dragStart = dragged.pos;
  const dragEnd = dragged.pos + dragged.nodeSize;
  tr.delete(dragStart, dragEnd);

  // Recalcula a posição do alvo depois da remoção.
  let targetPos = targetBlock.pos;
  if (targetBlock.pos > dragStart) targetPos -= dragged.nodeSize;

  // Caso o alvo já seja um container de colunas: insere a nova coluna e
  // re-normaliza as imagens de TODAS as colunas (mesmo tamanho entre elas).
  if (targetNode.type.name === "blockColumns") {
    const columns = targetNode;
    const newColumn = columnType.create(null, normalizeForColumn(draggedNode));
    const ordered: import("@tiptap/pm/model").Node[] = [];
    columns.forEach((col) => ordered.push(col));
    // Insere a nova coluna ao lado da coluna SOB o ponteiro (`columnIndex`),
    // quando informado; senão nas bordas (esquerda/direita) do container.
    const refIndex =
      columnIndex !== null && columnIndex >= 0 && columnIndex < ordered.length
        ? columnIndex
        : side === "left"
          ? 0
          : ordered.length - 1;
    const insertAt = side === "left" ? refIndex : refIndex + 1;
    ordered.splice(insertAt, 0, newColumn);
    const normalized = normalizeColumnsImages(
      columns.type.create(columns.attrs, ordered),
      columnType,
    );
    const targetCurrent = tr.doc.nodeAt(targetPos);
    if (!targetCurrent) return false;
    tr.replaceWith(targetPos, targetPos + targetCurrent.nodeSize, normalized);
    editor.view.dispatch(tr);
    editor.commands.focus();
    return true;
  }

  // Cria um novo container de 2 colunas com [alvo] + [arrastado] na ordem
  // definida pelo lado escolhido e normaliza as imagens à largura da coluna.
  const targetColumn = columnType.create(null, normalizeForColumn(targetNode));
  const draggedColumn = columnType.create(
    null,
    normalizeForColumn(draggedNode),
  );
  const ordered =
    side === "left"
      ? [draggedColumn, targetColumn]
      : [targetColumn, draggedColumn];
  const columnsNode = editor.schema.nodes.blockColumns.create(null, ordered);

  const targetCurrent = tr.doc.nodeAt(targetPos);
  if (!targetCurrent) return false;
  tr.replaceWith(targetPos, targetPos + targetCurrent.nodeSize, columnsNode);
  editor.view.dispatch(tr);
  editor.commands.focus();
  return true;
}
