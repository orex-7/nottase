"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bold,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Code,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  Eraser,
  GripHorizontal,
  GripVertical,
  Heading2,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Loader2,
  MoreVertical,
  Plus,
  Quote,
  Redo2,
  Rows3,
  Columns3,
  SplitSquareHorizontal,
  SquareStack,
  Strikethrough,
  Table2,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
} from "lucide-react";
import Image from "@tiptap/extension-image";
import { Extension } from "@tiptap/core";
import { NodeSelection, Plugin, TextSelection } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import Placeholder from "@tiptap/extension-placeholder";
import { TableKit } from "@tiptap/extension-table";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { EditorContent, useEditor } from "@tiptap/react";
import type { Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import { common, createLowlight } from "lowlight";

import { cn } from "@/lib/utils";
import { countTasksFromHtml } from "@/lib/markdown";
import { uploadPageImage } from "@/lib/images";
import {
  CELL_BACKGROUND_PALETTE,
  CustomTableCell,
  CustomTableHeader,
  PasteTable,
  TableReorder,
  gridIndexAtCursor,
  setCursorAtGridCell,
  type CellAlignment,
} from "@/lib/editor-table";
import {
  BlockColumn,
  BlockColumns,
  BlockColumnsCleanup,
  placeBlocksSideBySide,
} from "@/lib/editor-columns";

/** Atraso (ms) do autosave após a última alteração. */
const AUTOSAVE_DELAY = 500;

/** Id do popover de inserção do botão "+" (usado no clique-fora). */
const POPOVER_ID = "page-editor-insert-popover";

/** Id do popover de configurações da imagem (botão de três pontos). */
const IMAGE_MENU_ID = "page-editor-image-menu";

/** Id do popover das alças de linha/coluna da tabela (clique-fora). */
const TABLE_HANDLE_MENU_ID = "page-editor-table-handle-menu";

/** Id do menu contextual da célula da tabela (clique-fora). */
const TABLE_CELL_MENU_ID = "page-editor-table-cell-menu";

/** Id do menu de seleção de linguagem do bloco de código (clique-fora). */
const CODE_MENU_ID = "page-editor-code-menu";

/**
 * Linguagens oferecidas no seletor do bloco de código (rótulo + valor). O valor
 * é gravado como `class="language-xxx"` no `<pre><code>` (persiste no HTML).
 * A opção de valor vazio ("Texto puro") não emite classe.
 */
const CODE_LANGUAGES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "Texto puro" },
  { value: "javascript", label: "JavaScript" },
  { value: "typescript", label: "TypeScript" },
  { value: "jsx", label: "JSX" },
  { value: "tsx", label: "TSX" },
  { value: "python", label: "Python" },
  { value: "json", label: "JSON" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
  { value: "sql", label: "SQL" },
  { value: "bash", label: "Shell" },
  { value: "markdown", label: "Markdown" },
];

/** Rótulo exibido para a linguagem do bloco de código (vazio = "Texto puro"). */
const codeLanguageLabel = (value: string): string =>
  CODE_LANGUAGES.find((lang) => lang.value === value)?.label ?? "Texto puro";

/**
 * Instância do lowlight com as linguagens "comuns" do highlight.js, usada pelo
 * `CodeBlockLowlight` para colorir o bloco de código conforme a linguagem.
 */
const lowlight = createLowlight(common);

/**
 * Opções e regra de visibilidade do `BubbleMenu`, definidas como CONSTANTES de
 * módulo (estáveis). Passá-las inline fazia o efeito interno do `BubbleMenu`
 * reexecutar a cada render e chamar `setState` em loop ("Maximum update depth
 * exceeded").
 */
const BUBBLE_MENU_OPTIONS = { placement: "top" as const, offset: 8 };
const bubbleMenuShouldShow = ({
  editor: ed,
  from,
  to,
}: {
  editor: Editor;
  from: number;
  to: number;
}): boolean =>
  ed.isEditable &&
  from !== to &&
  !ed.isActive("codeBlock") &&
  // Não mostrar sobre uma imagem selecionada (tem menu próprio).
  !(ed.state.selection instanceof NodeSelection);

/** Tamanho (px) do quadradinho da alça de linha/coluna da tabela. */
const TABLE_HANDLE_SIZE = 22;

/** Altura (px) do botão de arrastar da COLUNA (mais baixo, estilo Notion). */
const TABLE_COL_HANDLE_HEIGHT = 16;

/** Largura (px) do botão de arrastar da LINHA (mais estreito, estilo Notion). */
const TABLE_ROW_HANDLE_WIDTH = 16;

/**
 * Classe aplicada (manualmente) à célula da tabela onde está o cursor, para
 * destacá-la com um contorno azul. O ProseMirror só marca as células com
 * `selectedCell` durante uma seleção de célula (arrastar); no clique simples
 * não há classe, então nós a adicionamos aqui.
 */
const TABLE_CURSOR_CELL_CLASS = "table-cursor-cell";

/**
 * Extensão que destaca com um contorno azul a célula de tabela onde está a
 * seleção (cursor). Usa uma `Decoration.node`, que o ProseMirror REAPLICA a
 * cada re-render — por isso a classe não "pisca"/some como aconteceria se
 * fosse adicionada manualmente ao DOM. Cobre o clique simples, no qual a
 * extensão Table não aplica `selectedCell`.
 */
const TableCellCursorHighlight = Extension.create({
  name: "tableCellCursorHighlight",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          decorations(state) {
            const { $from, from, to } = state.selection;
            // Numa seleção de célula (CellSelection) a Table já aplica
            // `selectedCell`; aqui só tratamos a seleção de texto/cursor.
            if (from !== to) return null;
            // Sobe do cursor até a célula (`tableCell`/`tableHeader`).
            let cellDepth = -1;
            for (let depth = $from.depth; depth > 0; depth -= 1) {
              const name = $from.node(depth).type.name;
              if (name === "tableCell" || name === "tableHeader") {
                cellDepth = depth;
                break;
              }
            }
            if (cellDepth < 0) return null;
            const fromPos = $from.before(cellDepth);
            const toPos = $from.after(cellDepth);
            return DecorationSet.create(state.doc, [
              Decoration.node(fromPos, toPos, {
                class: TABLE_CURSOR_CELL_CLASS,
              }),
            ]);
          },
        },
      }),
    ];
  },
});

/**
 * Posição de uma alça (linha ou coluna) da tabela, relativa ao container do
 * editor. `index` é o índice da linha/coluna no DOM (base 0).
 */
interface TableHandle {
  /** Centro horizontal (px, relativo ao container). */
  left: number;
  /** Centro vertical (px, relativo ao container). */
  top: number;
  /** Índice da linha ou coluna (base 0). */
  index: number;
  /** Largura (px) da coluna — usado pela barrinha de destaque no topo. */
  width?: number;
  /** Altura (px) da linha — usado pela barrinha de destaque à esquerda. */
  height?: number;
  /**
   * Se a alça está dentro da área VISÍVEL da tabela (`.tableWrapper`). Colunas
   * roladas para fora da área visível não devem exibir barrinha/alça.
   */
  visible?: boolean;
}

/** Alça cujo popover está aberto (com a posição já resolvida). */
interface TableHandleMenuState extends TableHandle {
  /** Se o menu pertence a uma linha ou a uma coluna. */
  kind: "row" | "col";
}

/**
 * Resultado da resolução do alvo de soltura de um bloco arrastado: a posição
 * ProseMirror do bloco alvo e o modo de soltura (`"above"` empilha antes do
 * bloco; `"side"` posiciona o bloco ao lado, formando colunas). `over === null`
 * indica soltar no fim do documento (sempre no modo `"above"`).
 */
interface BlockDropTarget {
  over: number | null;
  mode: "above" | "side";
  side: "left" | "right";
  /**
   * Quando o alvo é um `blockColumns`, índice da coluna sob o ponteiro (para
   * inserir a nova coluna imediatamente à esquerda/direita dela). Ausente quando
   * não há coluna específica (insere nas bordas do container).
   */
  columnIndex?: number | null;
}

/**
 * Recuo (px) do botão de configurações em relação ao canto superior direito da
 * imagem, para que ele fique DENTRO da imagem (sobreposto).
 */
const IMAGE_MENU_INSET = 8;

/**
 * Distância (px) da borda esquerda do container até o botão "+". Fica dentro do
 * gutter criado por `.tiptap-content { padding-left }`, de modo que o botão
 * apareça na margem — sem sobrepor o texto da linha.
 */
const PLUS_GUTTER_LEFT = 0;

/**
 * Distância (px) da borda esquerda até a alça de arraste de bloco, posicionada
 * logo à DIREITA do botão "+" (largura 20px + folga de 4px). Os dois botões
 * ficam dentro do gutter de 48px do `.tiptap-content`, sem sobrepor o texto.
 */
const BLOCK_HANDLE_LEFT = 24;

/**
 * Distância (px) da borda esquerda do container até o início do conteúdo da
 * página. Corresponde ao `padding-left: 3rem` (48px) de `.tiptap-content`,
 * usado para alinhar o popover de inserção à margem do texto.
 */
const CONTENT_LEFT = 48;

/** Dimensões padrão da tabela inserida pelo popover do "+". */
const TABLE_DEFAULT_ROWS = 3;
const TABLE_DEFAULT_COLS = 3;
const TABLE_DEFAULT_HEADER = true;

/**
 * Descobre a posição do bloco ao qual o "+" e a alça de arraste se ancoram, a
 * partir da posição resolvida do cursor (`$from`).
 *
 * Fora de um layout lado a lado, é o bloco de nível superior sob o cursor. Em um
 * layout lado a lado (`blockColumns > blockColumn > block`), é o bloco DENTRO da
 * coluna onde está o cursor — de modo que os botões fiquem no topo da coluna de
 * conteúdo, e não no topo da linha inteira.
 *
 * Devolve `null` quando não há um bloco adequado (ex.: cursor no meio de uma
 * coluna vazia sem bloco interno).
 */
function resolveHandleBlockPos(
  $from: import("@tiptap/pm/model").ResolvedPos,
): number | null {
  // Procura o nó cujo pai é uma coluna (`blockColumn`) e cujo avô é o container
  // de colunas (`blockColumns`): é o bloco interno que ancora os botões.
  for (let depth = $from.depth; depth >= 1; depth -= 1) {
    const parent = $from.node(depth - 1);
    if (parent.type.name === "blockColumn") {
      return $from.before(depth);
    }
  }
  // Fora de colunas: bloco de nível superior.
  if ($from.depth >= 1) {
    const node = $from.node(1);
    // Se o bloco de topo é o container de colunas mas não achamos um filho de
    // coluna (ex.: cursor no gap), não ancora em nada.
    if (node.type.name === "blockColumns") return null;
    return $from.before(1);
  }
  return null;
}

/**
 * Descobre o container dos IRMÃOS de um bloco de nível `from`, para resolver o
 * alvo de soltura relativo a eles. Fora de colunas, o container é o próprio
 * documento (`start = 0`); dentro de uma coluna (`blockColumn`), é essa coluna
 * (com o `start` já descontando a posição do início do conteúdo da coluna).
 */
function draggedSiblingsContainer(
  editor: Editor,
  from: number,
): { node: import("@tiptap/pm/model").Node; start: number } {
  const doc = editor.state.doc;
  const $pos = doc.resolve(from);
  // Pai imediato do bloco na posição `from`.
  const parent = $pos.parent;
  if (parent.type.name === "blockColumn") {
    return { node: parent, start: $pos.start() };
  }
  return { node: doc, start: 0 };
}

/**
 * Retângulo horizontal usado para decidir entre soltar LADO a LADO ou
 * EMPILHAR um bloco. Para a maioria dos blocos é o próprio elemento; porém, o
 * `ResizableNodeView` do TipTap (imagens) envolve o conteúdo num container
 * `[data-resize-container]` de LARGURA TOTAL com a imagem centralizada — usar a
 * largura desse container faria o meio da PÁGINA (e não o meio da IMAGEM)
 * definir a faixa central, de modo que soltar sobre a imagem empilhava em vez
 * de posicionar ao lado. Por isso, quando o bloco é um container de
 * redimensionamento, usamos o retângulo do conteúdo (`[data-resize-wrapper]`).
 */
export function horizontalDropRect(el: HTMLElement): {
  left: number;
  right: number;
  width: number;
} {
  const target = el.matches("[data-resize-container]")
    ? (el.querySelector<HTMLElement>("[data-resize-wrapper]") ?? el)
    : el;
  const r = target.getBoundingClientRect();
  return { left: r.left, right: r.right, width: r.width };
}

/**
 * Repara o layout lado a lado após mover/remover um bloco: repõe um parágrafo
 * em colunas vazias (o schema exige `block+`) e desfaz containers de colunas
 * que ficaram com menos de 2 colunas (um layout lado a lado precisa de 2+).
 * Percorre as posições de trás para frente para que as substituições não
 * invalidem as posições ainda não visitadas.
 */
function cleanupEmptyColumns(
  tr: import("@tiptap/pm/state").Transaction,
  nodes: import("@tiptap/pm/model").Schema["nodes"],
): void {
  // Coleta os containers de colunas com suas posições atuais.
  type ContainerInfo = {
    pos: number;
    node: import("@tiptap/pm/model").Node;
  };
  const containers: ContainerInfo[] = [];
  tr.doc.descendants((node, pos) => {
    if (node.type.name === "blockColumns") {
      containers.push({ pos, node });
      return false;
    }
    return true;
  });
  // De trás para frente: alterações em posições maiores não deslocam as menores.
  for (let i = containers.length - 1; i >= 0; i -= 1) {
    const { pos, node } = containers[i];
    if (node.childCount < 2) {
      // Menos de 2 colunas: desfaz o container. O conteúdo das colunas é
      // movido para FORA (os blocos internos, não as próprias colunas — estas
      // não são válidas fora de um `blockColumns`).
      const innerBlocks: import("@tiptap/pm/model").Node[] = [];
      node.forEach((col) => {
        if (col.type.name === "blockColumn") {
          col.forEach((block) => innerBlocks.push(block));
        }
      });
      const replacement: import("@tiptap/pm/model").Node[] =
        innerBlocks.length > 0 ? innerBlocks : [nodes.paragraph.create()];
      tr.replaceWith(pos, pos + node.nodeSize, replacement);
      continue;
    }
    // Repõe parágrafos em colunas vazias (de trás para frente).
    for (let c = node.childCount - 1; c >= 0; c -= 1) {
      const col = node.child(c);
      if (col.type.name === "blockColumn" && col.childCount === 0) {
        const colPos = pos + 1;
        let offset = 0;
        for (let k = 0; k < c; k += 1) offset += node.child(k).nodeSize;
        const insertPos = colPos + offset + 1;
        tr.insert(insertPos, nodes.paragraph.create());
      }
    }
  }
}

interface PageEditorProps {
  /** Valor HTML atual (fonte da verdade externa). */
  value: string;
  /** Chamado após o debounce de autosave, com o HTML do editor. */
  onChange: (html: string) => void;
  placeholder?: string;
  /** Classe aplicada ao container do editor (altura/flex). */
  className?: string;
  /** Rótulo de acessibilidade da área editável. */
  ariaLabel?: string;
}

/**
 * Editor de página rico (estilo Notion) baseado em TipTap/ProseMirror.
 *
 * A formatação é visual: digitar `**texto**`, `# `, `- `, `- [ ] ` etc. aplica
 * o estilo em tempo real (input rules do StarterKit) e os caracteres de markdown
 * nao aparecem. O conteudo e salvo como HTML.
 *
 * O `onChange` (que persiste no Supabase) e disparado apenas apos uma pausa de
 * digitacao (debounce). Quando `value` muda externamente (ex.: aplicar um
 * modelo), o conteudo do editor e ressincronizado sem disparar o autosave.
 */
export function PageEditor({
  value,
  onChange,
  placeholder,
  className,
  ariaLabel = "Conteúdo da página",
}: PageEditorProps) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Último HTML emitido/agendado, para distinguir edições locais de externas. */
  const lastEmittedRef = useRef(value);
  /** Evita renderizar conteudo inicial no servidor (mismatch de hidratacao). */
  const [mounted, setMounted] = useState(false);
  /** Re-render da toolbar para refletir o estado ativo dos botoes. */
  const [, forceTick] = useState(0);

  /** Botão "+" que aparece à esquerda da linha onde está o cursor. */
  const plusButtonRef = useRef<HTMLButtonElement>(null);
  /** Posição (top/left) do botão "+" relativa ao container do editor. */
  const [plusPos, setPlusPos] = useState<{ top: number; left: number } | null>(
    null,
  );
  /**
   * Alça de arraste do bloco atual (à direita do "+"). `pos` é a posição
   * ProseMirror do bloco ao qual a alça se ancora (nível superior, ou o bloco
   * dentro de uma coluna); `top` é a posição visual (relativa ao container);
   * `left` é a borda ESQUERDA do bloco (relativa ao container), usada para
   * alinhar os botões ao conteúdo quando ele está dentro de uma coluna.
   * `null` = sem alça visível.
   */
  const [blockHandle, setBlockHandle] = useState<{
    pos: number;
    top: number;
    left: number;
  } | null>(null);
  /**
   * Arraste de bloco em andamento (reordenar blocos de nível superior). `from`
   * é a posição de origem; `over` é o bloco alvo sob o ponteiro (null = fim);
   * `mode` é `"side"` para posicionar o bloco AO LADO do alvo (layout lado a
   * lado) ou `"above"` no empilhamento normal (acima/abaixo). `side` indica a
   * borda (`"left"`/`"right"`) preferida no modo lado a lado. `left` é a borda
   * esquerda do bloco de origem (para alinhar os indicadores à mesma coluna).
   */
  const [blockDrag, setBlockDrag] = useState<{
    from: number;
    over: number | null;
    mode: "above" | "side";
    side: "left" | "right";
    left: number;
    /** Índice da coluna alvo quando o alvo é um `blockColumns` (ver acima). */
    columnIndex?: number | null;
  } | null>(null);
  /** Posição (top) da linha indicadora de soltura do bloco, relativa ao container. */
  const [blockDropTop, setBlockDropTop] = useState<number | null>(null);
  /** Posição (top/left) da barra indicadora LATERAL (layout lado a lado). */
  const [blockDropSide, setBlockDropSide] = useState<{
    top: number;
    height: number;
    left: number;
  } | null>(null);
  /** Espelho de `blockDrag` para leitura em callbacks nativos sem stale closure. */
  const blockDragRef = useRef<{
    from: number;
    over: number | null;
    mode: "above" | "side";
    side: "left" | "right";
    left: number;
    columnIndex?: number | null;
  } | null>(null);
  useEffect(() => {
    blockDragRef.current = blockDrag;
  }, [blockDrag]);
  /** `true` quando há um arraste de bloco em andamento (leitura rápida). */
  const blockDragActiveRef = useRef(false);
  useEffect(() => {
    blockDragActiveRef.current = blockDrag !== null;
  }, [blockDrag]);
  /**
   * `true` entre o `pointerdown` na alça e o fim do arraste. Mantém a alça (e o
   * "+") visíveis mesmo que o editor perca o foco ao pressionar — caso contrário
   * o `blur` zeraria a alça e o `dragstart` nunca dispararia.
   */
  const handlePressedRef = useRef(false);
  /** Indica se o popover de inserção (aberto pelo "+") está visível. */
  const [menuOpen, setMenuOpen] = useState(false);
  /** Container do popover de inserção (usado para decidir abrir p/ cima). */
  const popoverRef = useRef<HTMLDivElement>(null);
  /**
   * Se o popover deve abrir para CIMA (ancorado pela base). Definido quando o
   * popover não cabe abaixo da linha do cursor (ex.: cursor perto do fim da
   * tela).
   */
  const [menuFlipUp, setMenuFlipUp] = useState(false);
  /** Envio de imagem em andamento (desabilita ações do popover). */
  const [uploading, setUploading] = useState(false);
  /** Mensagem de erro de upload exibida no popover. */
  const [uploadError, setUploadError] = useState<string | null>(null);
  /** Input de arquivo escondido, acionado pela opção "Imagem". */
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** Container do editor (referência para calcular a posição do "+"). */
  const containerRef = useRef<HTMLDivElement>(null);
  /** Posição (top/left) do botão de três pontos, relativa ao container. */
  const [imageMenuPos, setImageMenuPos] = useState<{
    top: number;
    left: number;
  } | null>(null);
  /** Indica se o popover de configurações da imagem está aberto. */
  const [imageMenuOpen, setImageMenuOpen] = useState(false);
  /** Posição (documento) da imagem cujo menu está aberto. */
  const imageMenuPosRef = useRef<number | null>(null);
  /** Posição (documento) da imagem sob o mouse (hover). */
  const hoveredImagePosRef = useRef<number | null>(null);
  /** Botão de três pontos (usado no clique-fora). */
  const imageMenuButtonRef = useRef<HTMLButtonElement>(null);
  /**
   * Aba ativa do popover do "+": menu principal, inserção de imagem ou de
   * tabela. O popover abre no menu principal e navega entre as opções.
   */
  const [insertTab, setInsertTab] = useState<"menu" | "image">("menu");
  /**
   * Alças (botões de 6 pontos) das linhas e colunas da tabela sob o cursor,
   * com a posição já resolvida (relativa ao container). Vazio quando o cursor
   * não está dentro de uma tabela.
   */
  const [tableRowHandles, setTableRowHandles] = useState<TableHandle[]>([]);
  const [tableColHandles, setTableColHandles] = useState<TableHandle[]>([]);
  /** Alça cujo popover está aberto (inserir linha/coluna antes/depois). */
  const [tableHandleMenu, setTableHandleMenu] =
    useState<TableHandleMenuState | null>(null);
  /**
   * Alça sob o mouse (hover). As alças ficam invisíveis por padrão e só
   * aparecem quando o mouse passa sobre a área onde elas estão.
   */
  const [hoveredHandle, setHoveredHandle] = useState<{
    kind: "row" | "col";
    index: number;
  } | null>(null);
  /**
   * Índice da coluna sob o mouse (hover). Usado para destacar a coluna inteira
   * (barrinha no topo) quando o mouse está sobre qualquer célula dela.
   */
  const [hoveredColumn, setHoveredColumn] = useState<number | null>(null);
  /**
   * Índice da LINHA sob o mouse (hover). Usado para destacar a linha inteira
   * (barrinha vertical à esquerda) quando o mouse está sobre qualquer célula.
   */
  const [hoveredRow, setHoveredRow] = useState<number | null>(null);
  /**
   * Posição/dimensões (relativas ao container) do botão "inserir coluna",
   * exibido como uma faixa vertical à direita da última coluna, com a altura da
   * tabela. `null` quando não há tabela ativa.
   */
  const [insertColPos, setInsertColPos] = useState<{
    top: number;
    left: number;
    height: number;
    /** Posição (no documento) do nó da tabela. */
    tablePos: number;
  } | null>(null);
  /** Mouse sobre a faixa do botão "inserir coluna". */
  const [insertColHover, setInsertColHover] = useState(false);
  /**
   * Posição/dimensões (relativas ao container) do botão "inserir linha",
   * exibido como uma faixa horizontal ABAIXO da tabela, com a largura dela.
   * `null` quando não há tabela ativa.
   */
  const [insertRowPos, setInsertRowPos] = useState<{
    top: number;
    left: number;
    width: number;
    /** Posição (no documento) do nó da tabela. */
    tablePos: number;
  } | null>(null);
  /** Mouse sobre a faixa do botão "inserir linha". */
  const [insertRowHover, setInsertRowHover] = useState(false);
  /** Tabela sob o mouse (hover). Alvo das alças/botões mesmo sem foco. */
  const hoveredTableElRef = useRef<HTMLTableElement | null>(null);
  /**
   * Alça que está sendo ARRASTADA (para reordenar linhas/colunas). Guarda a
   * origem (`kind` + `index`) e o índice alvo sob o cursor.
   */
  const [dragHandle, setDragHandle] = useState<{
    kind: "row" | "col";
    from: number;
    over: number;
  } | null>(null);
  /**
   * Menu contextual da CÉLULA ativa (botão "⋮" na célula onde está o cursor):
   * mesclar/dividir, cabeçalho, alinhamento e cor de fundo.
   */
  const [cellMenu, setCellMenu] = useState<{
    top: number;
    left: number;
  } | null>(null);
  /** Se o painel de opções da célula (aberto pelo botão "⋮") está visível. */
  const [cellMenuPanelOpen, setCellMenuPanelOpen] = useState(false);
  /** Ref espelhando se o menu da célula está aberto (evita stale closure). */
  const cellMenuOpenRef = useRef(false);
  useEffect(() => {
    cellMenuOpenRef.current = cellMenuPanelOpen;
  }, [cellMenuPanelOpen]);
  /**
   * Referência atualizada para a função que recalcula as alças. Chamada pelo
   * `onTransaction` do editor (criado antes da função existir).
   */
  const updateTableHandlesRef = useRef<(() => void) | null>(null);

  /** Posição (top/left) do botão de linguagem, relativa ao container. */
  const [codeMenuPos, setCodeMenuPos] = useState<{
    top: number;
    left: number;
  } | null>(null);
  /** Indica se o dropdown de linguagem do bloco de código está aberto. */
  const [codeMenuOpen, setCodeMenuOpen] = useState(false);
  /** Botão de linguagem (usado no clique-fora). */
  const codeMenuButtonRef = useRef<HTMLButtonElement>(null);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        // O StarterKit v3 já inclui a extensão `link`; configuramos por aqui
        // (declará-la separadamente causaria "Duplicate extension names: ['link']").
        link: { openOnClick: false, autolink: true },
        // O StarterKit v3 também já registra `underline` (usado na seleção).
        underline: {},
        // Desativa o `codeBlock` padrão: usamos o `CodeBlockLowlight` (abaixo),
        // que adiciona coloração de sintaxe (highlight.js) por linguagem.
        codeBlock: false,
        // Desativa o cursor de soltura nativo (desenharia uma SEGUNDA linha
        // durante o arraste de bloco). Usamos a nossa própria linha indicadora.
        dropcursor: false,
      }),
      // Bloco de código com syntax highlighting (lowlight/highlight.js).
      CodeBlockLowlight.configure({ lowlight }),
      TaskList,
      TaskItem.configure({ nested: true }),
      // Imagem inserida via botão "+"/popover (upload no Supabase Storage).
      // O `resize` habilita as alças de redimensionamento (arrastar para mudar
      // o tamanho). A largura/altura ficam gravadas nos atributos `width`/
      // `height` do próprio HTML, então o tamanho persiste entre edições.
      Image.configure({
        inline: false,
        allowBase64: false,
        resize: {
          enabled: true,
          // Alças no meio das bordas laterais (esquerda e direita).
          directions: ["left", "right"],
          minWidth: 40,
          minHeight: 40,
          alwaysPreserveAspectRatio: true,
        },
      }),
      // Tabela editável (estilo Notion): inserida pelo popover do botão "+".
      // O `TableKit` registra Table, TableRow, TableCell e TableHeader de uma
      // só vez. As células são redimensionáveis (colgroup com larguras) e o
      // primeiro item costuma ser a linha de cabeçalho. As células usam versões
      // estendidas (cor de fundo + alinhamento), por isso `tableCell`/
      // `tableHeader` são desativados aqui.
      TableKit.configure({
        table: {
          resizable: true,
          // Permite selecionar a tabela inteira clicando na borda.
          allowTableNodeSelection: true,
        },
        tableCell: false,
        tableHeader: false,
      }),
      CustomTableCell,
      CustomTableHeader,
      // Contorno azul na célula da tabela onde está o cursor (decoração).
      TableCellCursorHighlight,
      // Reordenação de linhas/colunas (arraste das alças) e colar CSV/TSV.
      TableReorder,
      PasteTable,
      // Layout lado a lado (imagem ao lado de imagem/conteúdo).
      BlockColumns,
      BlockColumn,
      // Remove a coluna esvaziada quando seu conteúdo é excluído.
      BlockColumnsCleanup,
      Placeholder.configure({
        placeholder: placeholder ?? "Clique aqui para começar a escrever...",
      }),
    ],
    content: value,
    editorProps: {
      attributes: {
        class: "tiptap-content",
        "aria-label": ariaLabel,
      },
    },
    onUpdate: ({ editor: ed }) => {
      // Captura o HTML UMA vez para que o valor emitido e o marcador de eco
      // sejam idênticos (evita o efeito de sincronização sobrescrever o
      // conteúdo — e o cursor — enquanto o usuário digita).
      const html = ed.getHTML();
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        lastEmittedRef.current = html;
        onChange(html);
      }, AUTOSAVE_DELAY);
    },
    // Re-render "leve" da toolbar/contagens a cada transação (não toca no DOM
    // do editor, portanto não afeta o foco nem o cursor). Também recalcula as
    // alças (botões de 6 pontos) da tabela quando a seleção ou o conteúdo mudam.
    onTransaction: ({ transaction }) => {
      forceTick((n) => n + 1);
      if (transaction.selectionSet || transaction.docChanged) {
        updateTableHandlesRef.current?.();
      }
    },
  });

  // Sincroniza alteracoes externas (aplicar modelo, trocar de item, etc.).
  // IMPORTANTE: nunca sobrescreve o conteudo enquanto o editor esta focado —
  // fazer `setContent` durante a digitacao reposiciona o cursor e o foco.
  useEffect(() => {
    if (!editor) return;
    if (value === lastEmittedRef.current) return;
    if (editor.isFocused) {
      // Mudanca veio do proprio usuario (eco do save) enquanto digitava:
      // apenas registra o valor para nao reagir na proxima renderizacao.
      lastEmittedRef.current = value;
      return;
    }
    lastEmittedRef.current = value;
    editor.commands.setContent(value, { emitUpdate: false });
  }, [value, editor]);

  /**
   * Calcula a posição do botão "+" (à esquerda da linha atual do cursor),
   * relativa ao container do editor. Esconde o botão quando o editor não está
   * focado ou quando o cursor está num bloco de código (que não aceita "+").
   */
  const updatePlusPosition = useCallback(() => {
    const ed = editor;
    const container = containerRef.current;
    if (!ed || !container || !ed.isFocused || ed.isActive("codeBlock")) {
      // Não reposiciona (nem esconde) enquanto o popover está aberto, um
      // arraste está em andamento, ou a alça foi pressionada: o editor perde o
      // foco ao interagir com eles, e se zerássemos aqui o popover/alça seria
      // desmontado antes da ação.
      if (menuOpen || blockDragActiveRef.current || handlePressedRef.current) {
        return;
      }
      setPlusPos(null);
      setBlockHandle(null);
      return;
    }
    const containerRect = container.getBoundingClientRect();

    // Caso especial: imagem selecionada (nó de nível superior). O cursor não
    // fica "dentro" dela, então o "+" e a alça usam o bloco da imagem — mesmo
    // comportamento dos demais blocos (estilo Notion).
    const { selection } = ed.state;
    const isImageSelected =
      selection instanceof NodeSelection &&
      selection.node.type.name === "image";
    if (isImageSelected) {
      const pos = selection.from;
      const nodeEl = ed.view.nodeDOM(pos) as HTMLElement | null;
      if (!nodeEl) {
        // Nó selecionado ainda sem DOM (ou já removido): limpa para não cair no
        // ramo geral e posicionar o "+"/alça com coordenadas inválidas.
        setPlusPos(null);
        setBlockHandle(null);
        return;
      }
      const nodeRect = nodeEl.getBoundingClientRect();
      // No TOPO da imagem (não centralizado): os botões usam
      // `-translate-y-1/2`, então `top` fica ~10px abaixo do topo para
      // encostarem no canto superior esquerdo da imagem.
      const top = nodeRect.top + 10 - containerRect.top + container.scrollTop;
      const left = nodeRect.left - containerRect.left;
      setPlusPos({ top, left });
      setBlockHandle({ pos, top, left });
      return;
    }

    const { from } = ed.state.selection;
    // Retângulo da posição ATUAL do cursor (coordenadas da tela). Usar `from`
    // (e não o início do bloco) faz o "+" acompanhar a linha onde o usuário
    // clicou, mesmo em parágrafos com várias linhas.
    const rect = ed.view.coordsAtPos(from);
    // Centraliza o botão na altura da linha (não no topo dela).
    const lineCenter = (rect.top + rect.bottom) / 2;
    setPlusPos({
      top: lineCenter - containerRect.top + container.scrollTop,
      left: rect.left - containerRect.left,
    });

    // Bloco ao qual o "+" e a alça se ancoram. Fora de colunas é o bloco de
    // nível superior sob o cursor (estilo Notion, alça na ALTURA DO BLOCO). Em
    // um layout lado a lado, é o bloco DENTRO da coluna — assim os botões ficam
    // no topo da coluna do conteúdo, e não da linha inteira.
    const $from = ed.state.selection.$from;
    const pos = resolveHandleBlockPos($from);
    if (pos !== null) {
      const nodeEl = ed.view.nodeDOM(pos) as HTMLElement | null;
      if (nodeEl) {
        const nodeRect = nodeEl.getBoundingClientRect();
        setBlockHandle({
          pos,
          top:
            (nodeRect.top + nodeRect.bottom) / 2 -
            containerRect.top +
            container.scrollTop,
          left: nodeRect.left - containerRect.left,
        });
        return;
      }
    }
    setBlockHandle(null);
  }, [editor, menuOpen]);

  // Reposiciona o "+" a cada mudança de seleção/transação e em scroll/resize.
  useEffect(() => {
    if (!editor) return;
    editor.on("selectionUpdate", updatePlusPosition);
    editor.on("transaction", updatePlusPosition);
    editor.on("focus", updatePlusPosition);
    editor.on("blur", updatePlusPosition);
    window.addEventListener("scroll", updatePlusPosition, true);
    window.addEventListener("resize", updatePlusPosition);
    // Reforço: um clique no editor pode não emitir `selectionUpdate` (o cursor
    // já estava na linha). Recalculamos no clique/mouseup para que o "+"
    // apareça imediatamente ao clicar, sem precisar digitar.
    const dom = editor.view.dom;
    const onPointerUp = () => updatePlusPosition();
    dom.addEventListener("click", onPointerUp);
    dom.addEventListener("mouseup", onPointerUp);
    return () => {
      editor.off("selectionUpdate", updatePlusPosition);
      editor.off("transaction", updatePlusPosition);
      editor.off("focus", updatePlusPosition);
      editor.off("blur", updatePlusPosition);
      window.removeEventListener("scroll", updatePlusPosition, true);
      window.removeEventListener("resize", updatePlusPosition);
      dom.removeEventListener("click", onPointerUp);
      dom.removeEventListener("mouseup", onPointerUp);
    };
  }, [editor, updatePlusPosition]);

  /**
   * A partir da posição do ponteiro, encontra o bloco sob ele e decide o modo
   * de soltura. A busca é feita entre os IRMÃOS do bloco arrastado — os blocos
   * de nível superior do documento, ou os blocos internos da mesma coluna
   * quando o arraste parte de um layout lado a lado.
   *
   * Quando o ponteiro está sobre a metade ESQUERDA ou DIREITA de um bloco (fora
   * da faixa central vertical), ativa o modo lado a lado (`"side"`); caso
   * contrário, empilha antes/depois do bloco (`"above"`). Devolve `null` quando
   * não há bloco algum.
   */
  const resolveBlockDropTarget = useCallback(
    (clientX: number, clientY: number, from: number): BlockDropTarget | null => {
      const ed = editor;
      if (!ed) return null;
      // Container dos irmãos do bloco arrastado (doc ou coluna).
      const container = draggedSiblingsContainer(ed, from);
      const siblings: { node: import("@tiptap/pm/model").Node; offset: number }[] =
        [];
      container.node.forEach((node, offset) => {
        siblings.push({ node, offset: container.start + offset });
      });
      // Faixa central (proporção da largura) reservada para o empilhamento
      // acima/abaixo. Fora dela, o drop vira layout lado a lado.
      const centerBand = 0.34;
      let found: BlockDropTarget | null = null;
      for (const { node, offset } of siblings) {
        if (found !== null) break;
        const el = ed.view.nodeDOM(offset) as HTMLElement | null;
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (clientY < rect.top || clientY > rect.bottom) continue;
        // Alvo já é um layout lado a lado: a intenção é SEMPRE acrescentar uma
        // coluna (nunca empilhar no meio). Usa a metade da COLUNA sob o ponteiro
        // para decidir se a nova coluna entra à esquerda ou à direita dela.
        if (node.type.name === "blockColumns") {
          const cols = Array.from(
            el.querySelectorAll<HTMLElement>("[data-block-column]"),
          );
          let side: "left" | "right" = "right";
          for (const col of cols) {
            const cr = col.getBoundingClientRect();
            if (clientX >= cr.left && clientX <= cr.right) {
              side = clientX < cr.left + cr.width / 2 ? "left" : "right";
              break;
            }
          }
          // Alinha ao fim do container quando o ponteiro passa da última coluna.
          found = { over: offset, mode: "side", side };
          break;
        }
        // Decisão horizontal pela largura VISUAL do bloco (a imagem, não o
        // container de redimensionamento de largura total — ver helper).
        const hRect = horizontalDropRect(el);
        const relativeX = (clientX - hRect.left) / Math.max(hRect.width, 1);
        const side: "left" | "right" = relativeX < 0.5 ? "left" : "right";
        const inRow = clientX >= hRect.left && clientX <= hRect.right;
        const inCenter =
          inRow &&
          relativeX >= 0.5 - centerBand / 2 &&
          relativeX <= 0.5 + centerBand / 2;
        if (inCenter) {
          // Empilhamento: solta ANTES deste bloco na metade de cima; DEPOIS
          // (posição = offset + nodeSize) na metade de baixo.
          const above = clientY < rect.top + rect.height / 2;
          found = {
            over: above ? offset : offset + node.nodeSize,
            mode: "above",
            side,
          };
        } else {
          found = { over: offset, mode: "side", side };
        }
      }
      if (found !== null) return found;
      // Acima do primeiro / abaixo do último irmão: empilha no início/fim.
      const first = siblings[0];
      if (first) {
        const el = ed.view.nodeDOM(first.offset) as HTMLElement | null;
        const r = el?.getBoundingClientRect();
        if (r && clientY < r.top) {
          return {
            over: container.start,
            mode: "above",
            side: "left",
          };
        }
      }
      return {
        over: container.start + container.node.content.size,
        mode: "above",
        side: "left",
      };
    },
    [editor],
  );

  /** Move o bloco de `from` para logo antes de `to` (ou para o fim). */
  const moveBlock = useCallback(
    (from: number, to: number | null) => {
      const ed = editor;
      if (!ed) return;
      const doc = ed.state.doc;
      const node = doc.nodeAt(from);
      if (!node) return;
      // Soltar no próprio lugar: nada a fazer.
      if (to === from || to === from + node.nodeSize) return;
      const tr = ed.state.tr;
      // Remove o nó e recalcula o destino se ele vier DEPOIS da origem.
      const size = node.nodeSize;
      tr.delete(from, from + size);
      // `to` foi calculado sobre o documento ANTES da remoção. Ajusta quando o
      // destino fica depois da origem (a deleção desloca tudo).
      let insertAt = to;
      if (insertAt !== null && insertAt > from) insertAt -= size;
      if (insertAt === null) insertAt = tr.doc.content.size;
      tr.insert(insertAt, node);
      // Se o bloco saiu de dentro de uma coluna e ela ficou vazia, repõe um
      // parágrafo (o schema exige `block+`) e desfaz containers de coluna
      // órfãos (menos de 2 colunas).
      cleanupEmptyColumns(tr, ed.schema.nodes);
      // Coloca o cursor logo após o bloco movido, para o "+" e a alça
      // acompanharem a nova posição (e não a linha antiga).
      const after = Math.min(insertAt + node.nodeSize, tr.doc.content.size);
      if (node.isAtom) {
        tr.setSelection(NodeSelection.create(tr.doc, Math.min(insertAt, tr.doc.content.size - 1)));
      } else {
        tr.setSelection(TextSelection.near(tr.doc.resolve(after)));
      }
      ed.view.dispatch(tr);
      ed.commands.focus();
    },
    [editor],
  );

  /**
   * Aplica a soltura do bloco: delega para `placeBlocksSideBySide` no modo lado
   * a lado (apenas entre blocos de NÍVEL SUPERIOR, quando alvo e arrastado são
   * distintos) e cai no `moveBlock` (empilhamento acima/abaixo) em qualquer
   * outro caso — inclusive quando o arraste parte de dentro de uma coluna.
   */
  const applyBlockDrop = useCallback(
    (from: number, target: BlockDropTarget) => {
      const ed = editor;
      if (!ed) return;
      if (target.mode === "side" && target.over !== null) {
        const doc = ed.state.doc;
        // `depth === 1` é frágil (em certas posições de fronteira o PM devolve
        // profundidade 0); checar o PAI direto é mais confiável para saber se a
        // posição está no nível superior (filha do documento).
        const fromTopLevel = doc.resolve(from).parent.type.name === "doc";
        const overTopLevel = doc.resolve(target.over).parent.type.name === "doc";
        if (fromTopLevel && overTopLevel) {
          const placed = placeBlocksSideBySide(
            ed,
            from,
            target.over,
            target.side,
            target.columnIndex ?? null,
          );
          if (placed) return;
          // Bloco pairando sobre ele mesmo ou alvo inválido: empilha.
        }
      }
      moveBlock(from, target.over);
    },
    [editor, moveBlock],
  );

  /**
   * Trata o `dragover` do arraste de bloco: aceita o drop e posiciona a linha
   * indicadora. É anexado ao container em fase de CAPTURA (ver `useEffect`),
   * para rodar ANTES do handler de DnD do ProseMirror — que, de outro modo,
   * intercepta o evento e o bloco "volta" para o lugar.
   */
  const handleBlockDragOver = useCallback(
    (e: DragEvent) => {
      if (!blockDragActiveRef.current && !handlePressedRef.current) return;
      const ed = editor;
      const container = containerRef.current;
      if (!ed || !container) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      const from = blockDragRef.current?.from;
      if (from === undefined) return;
      const target = resolveBlockDropTarget(e.clientX, e.clientY, from);
      const over = target?.over ?? null;
      const mode = target?.mode ?? "above";
      const side = target?.side ?? "left";
      const columnIndex = target?.columnIndex ?? null;
      setBlockDrag((cur) => {
        if (!cur) return cur;
        if (
          cur.over === over &&
          cur.mode === mode &&
          cur.side === side &&
          (cur.columnIndex ?? null) === columnIndex
        ) {
          return cur;
        }
        return {
          from: cur.from,
          over,
          mode,
          side,
          left: cur.left,
          columnIndex,
        };
      });
      const containerRect = container.getBoundingClientRect();
      // Modo lado a lado: barra VERTICAL na borda do bloco alvo.
      if (mode === "side" && over !== null) {
        const el = ed.view.nodeDOM(over) as HTMLElement | null;
        if (el) {
          const r = el.getBoundingClientRect();
          // Alvo já é um layout lado a lado: ancora a barra na borda da COLUNA
          // sob o ponteiro (onde a nova coluna vai entrar).
          const cols =
            columnIndex !== null
              ? el.querySelectorAll<HTMLElement>("[data-block-column]")
              : null;
          const colEl =
            cols && columnIndex !== null ? cols[columnIndex] : null;
          if (colEl) {
            const cr = colEl.getBoundingClientRect();
            setBlockDropSide({
              top: r.top - containerRect.top + container.scrollTop,
              height: r.height,
              left:
                (side === "left" ? cr.left : cr.right) -
                containerRect.left +
                container.scrollLeft,
            });
          } else {
            // Borda VISUAL do conteúdo (imagem), não do container de largura
            // total, para a barra encostar de fato no bloco alvo.
            const hRect = horizontalDropRect(el);
            setBlockDropSide({
              top: r.top - containerRect.top + container.scrollTop,
              height: r.height,
              left:
                (side === "left" ? hRect.left : hRect.right) -
                containerRect.left +
                container.scrollLeft,
            });
          }
          setBlockDropTop(null);
          return;
        }
      }
      // Modo acima/abaixo: linha HORIZONTAL antes do bloco alvo (ou no fim).
      setBlockDropSide(null);
      let lineTop: number | null = null;
      const siblings = draggedSiblingsContainer(ed, from);
      if (over !== null && over < siblings.start + siblings.node.content.size) {
        const el = ed.view.nodeDOM(over) as HTMLElement | null;
        if (el) {
          lineTop =
            el.getBoundingClientRect().top -
            containerRect.top +
            container.scrollTop;
        }
      }
      if (lineTop === null) {
        // `over` no fim do container: ancora na base do último bloco irmão.
        let lastPos: number | null = null;
        siblings.node.forEach((_n, offset) => {
          lastPos = siblings.start + offset;
        });
        if (lastPos !== null) {
          const el = ed.view.nodeDOM(lastPos) as HTMLElement | null;
          const r = el?.getBoundingClientRect();
          if (r) {
            lineTop = r.bottom - containerRect.top + container.scrollTop;
          }
        }
      }
      setBlockDropTop(lineTop);
    },
    [editor, resolveBlockDropTarget],
  );

  /** Trata o `drop` do arraste de bloco (fase de captura). */
  const handleBlockDrop = useCallback(
    (e: DragEvent) => {
      const drag = blockDragRef.current;
      if (!drag) return;
      e.preventDefault();
      e.stopPropagation();
      const resolved = resolveBlockDropTarget(e.clientX, e.clientY, drag.from);
      // Prefere a decisão do último `dragover` (mesma posição do ponteiro);
      // recorre à resolução no `drop` quando não houve `dragover`.
      const target: BlockDropTarget =
        drag.over !== null || drag.mode === "side"
          ? {
              over: drag.over,
              mode: drag.mode,
              side: drag.side,
              columnIndex: drag.columnIndex ?? null,
            }
          : resolved ?? { over: null, mode: "above", side: "left" };
      applyBlockDrop(drag.from, target);
      handlePressedRef.current = false;
      setBlockDrag(null);
      setBlockDropTop(null);
      setBlockDropSide(null);
    },
    [applyBlockDrop, resolveBlockDropTarget],
  );

  /**
   * Trata o `dragstart` de um arraste NATIVO de bloco (fase de captura). Hoje,
   * imagens (e outros nós `draggable`) são arrastáveis pelo PRÓPRIO elemento —
   * o navegador dispara um DnD nativo que o ProseMirror resolveria sozinho,
   * EMPILHANDO o bloco ao soltar, sem passar pela nossa lógica de "lado a lado".
   * Aqui detectamos esse arraste, descobrimos o bloco de origem e semeamos o
   * estado `blockDrag`, de modo que `dragover`/`drop` (também em captura) passem
   * a decidir entre empilhar e posicionar LADO A LADO. Quando o arraste parte da
   * nossa alça (`handlePressedRef`), não fazemos nada: ela já semeia o estado.
   */
  const handleBlockDragStartCapture = useCallback(
    (e: DragEvent) => {
      if (handlePressedRef.current || blockDragActiveRef.current) return;
      const ed = editor;
      if (!ed) return;
      const target = e.target as HTMLElement | null;
      // Só nos interessa arraste de conteúdo DENTRO da área editável.
      if (!target || !ed.view.dom.contains(target)) return;
      // Descobre o bloco de NÍVEL SUPERIOR arrastado comparando o elemento sob o
      // drag com a DOM de cada filho do documento (o `nodeDOM` de uma imagem é o
      // container de redimensionamento, que pode conter o alvo). Isso é mais
      // robusto do que `posAtDOM`, cujo resultado em nós de node view pode cair
      // numa posição de profundidade 0.
      let blockPos: number | null = null;
      ed.state.doc.forEach((_child, offset) => {
        if (blockPos !== null) return;
        const el = ed.view.nodeDOM(offset) as HTMLElement | null;
        if (el && (el === target || el.contains(target))) blockPos = offset;
      });
      if (blockPos === null) return;
      const node = ed.state.doc.nodeAt(blockPos);
      if (!node) return;
      // Intercepta apenas arraste de nós `draggable` (imagem, régua, tabela…).
      // Arrastar TEXTO selecionado continua com o comportamento padrão do
      // editor, para não transformar uma seleção de texto em movimento de bloco.
      if (!node.type.spec.draggable) return;
      // Impede que o DnD interno do ProseMirror também trate este arraste (ele
      // empilharia o bloco ao soltar). O drag NATIVO segue normalmente; quem
      // decide a soltura são os nossos handlers de `dragover`/`drop`.
      e.stopPropagation();
      // Semeia o estado e marca a alça como "pressionada" para os demais
      // handlers (dragover/drop) e para a linha indicadora funcionarem.
      handlePressedRef.current = true;
      const containerEl = containerRef.current;
      const nodeEl = ed.view.nodeDOM(blockPos) as HTMLElement | null;
      const left =
        nodeEl && containerEl
          ? nodeEl.getBoundingClientRect().left -
            containerEl.getBoundingClientRect().left
          : 0;
      setBlockDrag({
        from: blockPos,
        over: null,
        mode: "above",
        side: "left",
        left,
      });
    },
    [editor],
  );

  /**
   * Limpa o estado do arraste ao término do DnD nativo (disparado no elemento
   * que iniciou o arraste). Garante que, se o drop ocorrer FORA da área
   * editável (onde o handler de `drop` não roda), a linha/barra indicadora e o
   * estado não fiquem presos.
   */
  const handleBlockDragEndCapture = useCallback(() => {
    handlePressedRef.current = false;
    setBlockDrag(null);
    setBlockDropTop(null);
    setBlockDropSide(null);
  }, []);

  // Anexa os handlers de arraste de bloco ao container em fase de CAPTURA, para
  // vencerem o DnD interno do ProseMirror (que senão consome o drop).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.addEventListener("dragstart", handleBlockDragStartCapture, true);
    container.addEventListener("dragover", handleBlockDragOver, true);
    container.addEventListener("drop", handleBlockDrop, true);
    container.addEventListener("dragend", handleBlockDragEndCapture, true);
    return () => {
      container.removeEventListener(
        "dragstart",
        handleBlockDragStartCapture,
        true,
      );
      container.removeEventListener("dragover", handleBlockDragOver, true);
      container.removeEventListener("drop", handleBlockDrop, true);
      container.removeEventListener("dragend", handleBlockDragEndCapture, true);
    };
  }, [
    handleBlockDragStartCapture,
    handleBlockDragOver,
    handleBlockDrop,
    handleBlockDragEndCapture,
  ]);

  /**
   * Decide se o popover de inserção deve abrir para CIMA. Mede a altura real do
   * popover e o espaço disponível abaixo da linha do cursor; se não couber,
   * abre para cima (ancorado pela base). Reavalia quando abre, ao trocar de aba
   * (a altura muda) e em scroll/resize.
   */
  useEffect(() => {
    if (!menuOpen) {
      setMenuFlipUp(false);
      return;
    }
    const measure = () => {
      const popover = popoverRef.current;
      const container = containerRef.current;
      if (!popover || !container) return;
      const margin = 8;
      const popoverHeight = popover.offsetHeight;
      // Borda superior do popover na tela = topo do container + top do popover
      // (relativo ao container) menos o que o container já rolou.
      const topInViewport =
        container.getBoundingClientRect().top +
        (plusPos?.top ?? 0) -
        container.scrollTop;
      const spaceBelow = window.innerHeight - topInViewport - margin;
      setMenuFlipUp(spaceBelow < popoverHeight && topInViewport > popoverHeight);
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [menuOpen, insertTab, plusPos]);

  /**
   * Calcula a posição do botão de linguagem no canto superior direito do bloco
   * de código sob o cursor, relativa ao container do editor. Esconde o botão
   * quando o cursor não está num `codeBlock` (mas mantém a posição enquanto o
   * dropdown está aberto, pois o foco sai do editor ao interagir com ele).
   */
  const updateCodeMenuPosition = useCallback(() => {
    const ed = editor;
    const container = containerRef.current;
    if (!ed || !container || !ed.isActive("codeBlock")) {
      if (codeMenuOpen) return;
      setCodeMenuPos(null);
      return;
    }

    // Localiza o nó `codeBlock` que contém o cursor.
    const { $from } = ed.state.selection;
    let codePos = -1;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      if ($from.node(depth).type.name === "codeBlock") {
        codePos = $from.before(depth);
        break;
      }
    }
    if (codePos < 0) {
      if (codeMenuOpen) return;
      setCodeMenuPos(null);
      return;
    }

    const dom = ed.view.nodeDOM(codePos);
    if (!(dom instanceof HTMLElement)) {
      if (codeMenuOpen) return;
      setCodeMenuPos(null);
      return;
    }

    const rect = dom.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    setCodeMenuPos({
      top: rect.top - containerRect.top + container.scrollTop + 4,
      left: rect.right - containerRect.left - 4,
    });
  }, [editor, codeMenuOpen]);

  // Reposiciona o botão de linguagem a cada mudança de seleção/transação e em
  // scroll/resize (o bloco pode se mover). Aproveita a lista de eventos do "+".
  useEffect(() => {
    if (!editor) return;
    editor.on("selectionUpdate", updateCodeMenuPosition);
    editor.on("transaction", updateCodeMenuPosition);
    editor.on("focus", updateCodeMenuPosition);
    editor.on("blur", updateCodeMenuPosition);
    window.addEventListener("scroll", updateCodeMenuPosition, true);
    window.addEventListener("resize", updateCodeMenuPosition);
    updateCodeMenuPosition();
    return () => {
      editor.off("selectionUpdate", updateCodeMenuPosition);
      editor.off("transaction", updateCodeMenuPosition);
      editor.off("focus", updateCodeMenuPosition);
      editor.off("blur", updateCodeMenuPosition);
      window.removeEventListener("scroll", updateCodeMenuPosition, true);
      window.removeEventListener("resize", updateCodeMenuPosition);
    };
  }, [editor, updateCodeMenuPosition]);

  // Fecha o dropdown de linguagem ao clicar fora dele.
  useEffect(() => {
    if (!codeMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (codeMenuButtonRef.current?.contains(target)) return;
      const popover = document.getElementById(CODE_MENU_ID);
      if (popover?.contains(target)) return;
      setCodeMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [codeMenuOpen]);

  /**
   * Calcula as posições das alças (botões de 6 pontos) de cada LINHA (à
   * esquerda da tabela) e de cada COLUNA (acima da tabela), relativas ao
   * container do editor. Lê as células do DOM para acompanhar a largura/altura
   * reais. Limpa as alças quando o cursor não está dentro de uma tabela.
   *
   * O contorno azul da célula ativa é feito por uma decoração do ProseMirror
   * (extensão `TableCellCursorHighlight`), não aqui.
   */
  /** Evita reentrância ao despachar a transação que define `colwidth`. */
  const colWidthDispatchRef = useRef(false);
  /**
   * Guarda, por tabela, o nº de colunas para o qual já definimos `colwidth`.
   * Evita despachar repetidamente a mesma transação (o que causava loop de
   * atualização) e só reprocessa quando o nº de colunas muda.
   */
  const colWidthDoneRef = useRef(new WeakMap<HTMLTableElement, number>());
  const updateTableHandles = useCallback(() => {
    const ed = editor;
    const container = containerRef.current;

    // Define `colwidth` nas colunas que ainda não têm (proporcional ao
    // container: `container / 3.5`, então até 3 colunas cabem e a partir de 4 a
    // tabela estoura → barra de rolagem).
    //
    // É ESSENCIAL que as colunas tenham `colwidth`: o NodeView do TipTap
    // (`updateColumns`) dimensiona as colunas por esse atributo. Sem ele, o
    // plugin de redimensionamento de coluna dispara uma transação a cada
    // `mousemove`, o NodeView recalcula a largura com `cellMinWidth` (pequeno)
    // por um instante, a tabela encolhe e o navegador clampa a rolagem
    // horizontal para o início.
    if (ed && container && !colWidthDispatchRef.current) {
      const perCol = Math.round(container.clientWidth / 3.5);
      if (perCol > 0) {
        const tr = ed.state.tr;
        let changed = false;
        ed.view.dom.querySelectorAll("table").forEach((tableEl) => {
          const firstRow = tableEl.querySelector("tr");
          if (!firstRow) return;
          const cells = Array.from(firstRow.children).filter(
            (c): c is HTMLElement => c instanceof HTMLElement,
          );
          if (cells.length === 0) return;
          // Já processamos esta tabela para este nº de colunas? não repete.
          if (colWidthDoneRef.current.get(tableEl) === cells.length) return;
          colWidthDoneRef.current.set(tableEl, cells.length);
          // Até 3 colunas: divide a largura do container (preenche a largura).
          // A partir de 4: usa `perCol` (container / 3.5) → estoura e gera a
          // barra de rolagem.
          const colWidth = Math.max(
            perCol,
            Math.round(container.clientWidth / cells.length),
          );
          for (const cellEl of cells) {
            let cellPos = -1;
            try {
              const inner = ed.view.posAtDOM(cellEl, 0);
              const $pos = ed.state.doc.resolve(inner);
              for (let depth = $pos.depth; depth > 0; depth -= 1) {
                const name = $pos.node(depth).type.name;
                if (name === "tableCell" || name === "tableHeader") {
                  cellPos = $pos.before(depth);
                  break;
                }
              }
            } catch {
              cellPos = -1;
            }
            if (cellPos < 0) continue;
            const cell = ed.state.doc.nodeAt(cellPos);
            if (!cell) continue;
            // Já tem `colwidth` no NÓ? então não mexe (respeita resize do
            // usuário). O TipTap NÃO renderiza `colwidth` como atributo no DOM,
            // por isso a checagem é no nó, não em `getAttribute`.
            const existing = cell.attrs.colwidth;
            if (Array.isArray(existing) && existing.length > 0) continue;
            tr.setNodeMarkup(cellPos, undefined, {
              ...cell.attrs,
              colwidth: [colWidth],
            });
            changed = true;
          }
        });
        if (changed) {
          colWidthDispatchRef.current = true;
          try {
            ed.view.dispatch(tr);
          } finally {
            colWidthDispatchRef.current = false;
          }
        }
      }
    }

    const clearHandles = () => {
      setTableRowHandles((prev) => (prev.length ? [] : prev));
      setTableColHandles((prev) => (prev.length ? [] : prev));
      setInsertColPos(null);
      setInsertRowPos(null);
    };

    if (!ed || !container) {
      clearHandles();
      return;
    }

    // Posição da tabela que contém o cursor (se houver).
    const { $from } = ed.state.selection;
    let cursorTableDepth = -1;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      if ($from.node(depth).type.name === "table") {
        cursorTableDepth = depth;
        break;
      }
    }
    const cursorTablePos =
      cursorTableDepth >= 0 ? $from.before(cursorTableDepth) : -1;

    // Tabela alvo: a que está sob o mouse (hover) ou, na ausência, a que contém
    // o cursor. Assim as alças e os botões "+" aparecem no hover mesmo sem foco.
    const hoveredTable = hoveredTableElRef.current;
    let tableEl: HTMLTableElement | null =
      hoveredTable && ed.view.dom.contains(hoveredTable) ? hoveredTable : null;
    if (!tableEl && cursorTablePos >= 0) {
      const dom = ed.view.nodeDOM(cursorTablePos);
      if (dom instanceof HTMLElement) {
        tableEl =
          dom instanceof HTMLTableElement ? dom : dom.querySelector("table");
      }
    }

    if (!tableEl) {
      clearHandles();
      return;
    }

    // Posição (no documento) do nó da tabela alvo.
    let tablePos = -1;
    try {
      const pos = ed.view.posAtDOM(tableEl, 0);
      const $pos = ed.state.doc.resolve(pos);
      for (let depth = $pos.depth; depth > 0; depth -= 1) {
        if ($pos.node(depth).type.name === "table") {
          tablePos = $pos.before(depth);
          break;
        }
      }
    } catch {
      tablePos = -1;
    }
    if (tablePos < 0) {
      clearHandles();
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const toLocal = (r: DOMRect) => ({
      top: r.top - containerRect.top + container.scrollTop,
      left: r.left - containerRect.left + container.scrollLeft,
      width: r.width,
      height: r.height,
    });

    const tableRect = toLocal(tableEl.getBoundingClientRect());

    // --- Colunas: uma alça por coluna, acima da tabela (centro da coluna). ---
    const firstRow = tableEl.querySelector("tr");
    const firstRowCells = firstRow
      ? Array.from(firstRow.children).filter(
          (c): c is HTMLElement => c instanceof HTMLElement,
        )
      : [];
    // Faixa horizontal VISÍVEL do `.tableWrapper` (a tabela é recortada por ele
    // quando tem muitas colunas). Alças fora dessa faixa não devem aparecer.
    const wrapperEl = tableEl.closest(".tableWrapper");
    let visLeft = Number.NEGATIVE_INFINITY;
    let visRight = Number.POSITIVE_INFINITY;
    if (wrapperEl instanceof HTMLElement) {
      const wr = toLocal(wrapperEl.getBoundingClientRect());
      visLeft = wr.left;
      visRight = wr.left + wrapperEl.clientWidth;
    }
    const cols: TableHandle[] = firstRowCells.map((cell, index) => {
      const r = toLocal(cell.getBoundingClientRect());
      const center = r.left + r.width / 2;
      return {
        index,
        // Centro horizontal da coluna, encaixado SOBRE a borda superior dela
        // (a linha física da grade), como no Notion.
        left: center,
        top: tableRect.top,
        width: r.width,
        // Só mostra a alça/barrinha se o centro da coluna estiver na área
        // visível (evita a alça "flutuando" fora da tabela à direita).
        visible: center >= visLeft && center <= visRight,
      };
    });

    // --- Linhas: uma alça por linha, encaixada SOBRE a borda esquerda dela. ---
    const rows = Array.from(tableEl.querySelectorAll("tr"))
      .filter((tr): tr is HTMLTableRowElement => tr instanceof HTMLTableRowElement)
      .map((tr, index) => {
        const r = toLocal(tr.getBoundingClientRect());
        return {
          index,
          // Sobre a borda esquerda da tabela, no centro vertical da linha.
          left: tableRect.left,
          top: r.top + r.height / 2,
          height: r.height,
        };
      });

    // --- Botão "+" (inserir coluna): faixa vertical à direita da última
    // coluna, com a ALTURA da tabela, dentro da margem direita da página. ---
    setInsertColPos({
      top: tableRect.top,
      height: tableRect.height,
      // Logo à direita da tabela; fica dentro do gutter (padding-right) da
      // página, então não estoura a margem.
      left: tableRect.left + tableRect.width + 4,
      tablePos,
    });

    // --- Botão "+" (inserir linha): faixa horizontal ABAIXO da tabela, com a
    // LARGURA dela. Alinhado ao `.tableWrapper` (não à tabela) para não se
    // deslocar quando a rolagem horizontal ocorre; a largura é limitada à área
    // VISÍVEL do wrapper (o container inclui o padding-right da página e ficaria
    // maior que a tabela). ---
    const tableWrapperEl = tableEl.closest(".tableWrapper");
    let rowButtonLeft = tableRect.left;
    let rowButtonWidth = tableRect.width;
    if (tableWrapperEl instanceof HTMLElement) {
      rowButtonLeft = toLocal(tableWrapperEl.getBoundingClientRect()).left;
      rowButtonWidth = Math.min(tableRect.width, tableWrapperEl.clientWidth);
    }
    setInsertRowPos({
      top: tableRect.top + tableRect.height + 4,
      left: rowButtonLeft,
      width: rowButtonWidth,
      tablePos,
    });

    // --- Botão "⋮" da CÉLULA ativa (menu contextual), no canto sup. direito. ---
    // Só faz sentido quando o CURSOR está na tabela alvo (não apenas no hover).
    const cursorInTarget = cursorTablePos >= 0 && cursorTablePos === tablePos;
    const cellPos = cursorInTarget ? gridIndexAtCursor(ed) : null;
    let nextCellMenu: { top: number; left: number } | null = null;
    if (cellPos) {
      const tr = tableEl.querySelectorAll("tr")[cellPos.row];
      const cellEl = tr?.children[cellPos.col];
      if (cellEl instanceof HTMLElement) {
        const r = toLocal(cellEl.getBoundingClientRect());
        nextCellMenu = {
          // Recuado para dentro do canto superior direito da célula.
          top: r.top + 2,
          left: r.left + r.width - 2,
        };
      }
    }
    // Preserva a posição enquanto o menu está aberto (o foco sai do editor).
    setCellMenu((prev) =>
      nextCellMenu ? nextCellMenu : cellMenuOpenRef.current ? prev : null,
    );

    setTableColHandles(cols);
    setTableRowHandles(rows);
  }, [editor]);

  // Mantém o ref atualizado para o `onTransaction` do editor.
  useEffect(() => {
    updateTableHandlesRef.current = updateTableHandles;
  }, [updateTableHandles]);

  // Recalcula as alças em seleção/foco/transação e em scroll/resize. O destaque
  // da célula segue a SELEÇÃO (fonte da verdade), sem depender do foco — assim
  // ele não "pisca" (aparece e some) durante o clique.
  useEffect(() => {
    if (!editor) return;
    editor.on("selectionUpdate", updateTableHandles);
    editor.on("focus", updateTableHandles);
    editor.on("transaction", updateTableHandles);
    window.addEventListener("scroll", updateTableHandles, true);
    window.addEventListener("resize", updateTableHandles);
    // Reforço: um clique dentro de uma célula pode não gerar transação quando o
    // cursor já estava nela. Recalculamos também no clique/mouseup do editor.
    const dom = editor.view.dom;
    const onPointerUp = () => updateTableHandles();
    dom.addEventListener("click", onPointerUp);
    dom.addEventListener("mouseup", onPointerUp);
    updateTableHandles();
    return () => {
      editor.off("selectionUpdate", updateTableHandles);
      editor.off("focus", updateTableHandles);
      editor.off("transaction", updateTableHandles);
      window.removeEventListener("scroll", updateTableHandles, true);
      window.removeEventListener("resize", updateTableHandles);
      dom.removeEventListener("click", onPointerUp);
      dom.removeEventListener("mouseup", onPointerUp);
    };
  }, [editor, updateTableHandles]);

  // Fecha o popover das alças ao clicar fora dele.
  useEffect(() => {
    if (!tableHandleMenu) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (target instanceof Element && target.closest("[data-table-handle]")) {
        return;
      }
      setTableHandleMenu(null);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [tableHandleMenu]);
  // Fecha o menu contextual da célula ao clicar fora dele.
  useEffect(() => {
    if (!cellMenuPanelOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (target instanceof Element && target.closest("[data-table-cell-menu]")) {
        return;
      }
      setCellMenuPanelOpen(false);
      setCellMenu(null);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [cellMenuPanelOpen]);




  // Fecha o popover do "+" ao clicar fora dele (mas mantém o botão "+").
  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (plusButtonRef.current?.contains(target)) return;
      const popover = document.getElementById(POPOVER_ID);
      if (popover?.contains(target)) return;
      setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [menuOpen]);

  /**
   * Dado o nó de imagem numa posição do documento, calcula a posição
   * (top/left, relativa ao container do editor) do canto superior direito
   * recuado para dentro da imagem. Retorna `null` se não for possível.
   */
  const computeImageMenuPosition = useCallback(
    (ed: NonNullable<typeof editor>, pos: number) => {
      const container = containerRef.current;
      if (!container) return null;

      const dom = ed.view.nodeDOM(pos);
      if (!(dom instanceof HTMLElement)) return null;

      // O `dom` do NodeView é o container `flex` (largura total do editor);
      // quem reflete o TAMANHO real da imagem é o `<img>` interno. Usamos o
      // retângulo do `<img>` para que o botão acompanhe o redimensionamento.
      const imgEl = dom.querySelector("img");
      const rect = (imgEl ?? dom).getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      return {
        top:
          rect.top - containerRect.top + container.scrollTop + IMAGE_MENU_INSET,
        left: rect.right - containerRect.left - IMAGE_MENU_INSET,
      };
    },
    [],
  );

  /**
   * Calcula a posição do botão de três pontos (canto superior direito da
   * imagem), relativa ao container do editor. O botão aparece quando a imagem
   * está SELECIONADA (`NodeSelection` sobre o nó `image`) OU quando o mouse
   * está sobre a imagem (hover).
   */
  const updateImageMenuPosition = useCallback(() => {
    const ed = editor;
    if (!ed) {
      setImageMenuPos(null);
      return;
    }

    const { selection } = ed.state;
    const isImageSelected =
      selection instanceof NodeSelection && selection.node.type.name === "image";

    // Posição a usar: a imagem selecionada tem prioridade; caso contrário,
    // usa a imagem sob o mouse (hover).
    const pos = isImageSelected ? selection.from : hoveredImagePosRef.current;

    // Enquanto o popover está aberto, mantém a posição (o foco sai do editor
    // quando o usuário interage com o popover).
    if (pos == null) {
      if (imageMenuOpen) return;
      setImageMenuPos(null);
      imageMenuPosRef.current = null;
      return;
    }

    const next = computeImageMenuPosition(ed, pos);
    if (!next) {
      // A imagem sob o mouse pode ter sido removida; limpa o hover.
      if (!isImageSelected) hoveredImagePosRef.current = null;
      setImageMenuPos(null);
      imageMenuPosRef.current = null;
      return;
    }

    imageMenuPosRef.current = pos;
    // Só atualiza o estado quando a posição realmente muda (evita re-renders
    // e recriação do ResizeObserver a cada frame durante o arraste).
    setImageMenuPos((prev) =>
      prev && prev.top === next.top && prev.left === next.left ? prev : next,
    );
  }, [editor, imageMenuOpen]);

  // Reposiciona o menu da imagem a cada mudança de seleção/transação e em
  // scroll/resize (a imagem pode se mover, ex.: ao redimensionar).
  useEffect(() => {
    if (!editor) return;
    editor.on("selectionUpdate", updateImageMenuPosition);
    editor.on("transaction", updateImageMenuPosition);
    window.addEventListener("scroll", updateImageMenuPosition, true);
    window.addEventListener("resize", updateImageMenuPosition);
    // Executa uma vez para capturar uma seleção já existente.
    updateImageMenuPosition();
    return () => {
      editor.off("selectionUpdate", updateImageMenuPosition);
      editor.off("transaction", updateImageMenuPosition);
      window.removeEventListener("scroll", updateImageMenuPosition, true);
      window.removeEventListener("resize", updateImageMenuPosition);
    };
  }, [editor, updateImageMenuPosition]);

  // Fecha o menu da imagem ao clicar fora dele.
  useEffect(() => {
    if (!imageMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (imageMenuButtonRef.current?.contains(target)) return;
      const popover = document.getElementById(IMAGE_MENU_ID);
      if (popover?.contains(target)) return;
      setImageMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [imageMenuOpen]);

  // O botão de três pontos acompanha o tamanho da imagem em TEMPO REAL:
  // durante o arraste das alças o NodeView altera o `style.width/height` do
  // elemento <img> diretamente (sem emitir transação). Um `ResizeObserver`
  // sobre a imagem selecionada reposiciona o botão a cada mudança de tamanho.
  useEffect(() => {
    if (!editor) return;
    const { selection } = editor.state;
    const isImageSelected =
      selection instanceof NodeSelection &&
      selection.node.type.name === "image";
    if (!isImageSelected) return;

    const dom = editor.view.nodeDOM(selection.from);
    if (!(dom instanceof HTMLElement)) return;

    // Observa o `<img>` interno (que muda de tamanho no arraste) e, por
    // segurança, também o container pai (caso a altura/tamanho dele mude).
    const observer = new ResizeObserver(() => updateImageMenuPosition());
    observer.observe(dom);
    const imgEl = dom.querySelector("img");
    if (imgEl) observer.observe(imgEl);
    return () => observer.disconnect();
  }, [editor, imageMenuPos, updateImageMenuPosition]);

  // Marca montagem no cliente (evita conteudo no SSR).
  useEffect(() => setMounted(true), []);

  // Limpa timers ao desmontar.
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (!editor) return null;

  /** Solicita uma URL e aplica/remove o link sobre a seleção atual. */
  const promptForLink = () => {
    const previous = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("URL do link:", previous ?? "https://");
    if (url === null) return;
    if (!url.trim()) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor
      .chain()
      .focus()
      .extendMarkRange("link")
      .setLink({ href: url.trim() })
      .run();
  };

  /** Insere a imagem (URL pública) na posição atual do cursor. */
  const insertImage = (src: string, alt?: string) => {
    if (!src) return;
    editor.chain().focus().setImage({ src, alt }).run();
  };

  /** Remove a imagem atualmente selecionada (opção do menu de três pontos). */
  const deleteSelectedImage = () => {
    const pos = imageMenuPosRef.current;
    const { selection } = editor.state;
    const isImageSelected =
      selection instanceof NodeSelection && selection.node.type.name === "image";

    // Posição do nó de imagem a remover: a seleção tem prioridade; senão usa a
    // posição guardada pelo hover do menu.
    const imagePos = isImageSelected ? selection.from : pos;

    if (imagePos != null) {
      if (isImageSelected) {
        // Remove o nó de imagem selecionado e restaura o cursor. Se a imagem
        // estiver num layout lado a lado, o plugin `BlockColumnsCleanup` remove
        // a coluna esvaziada (e dissolve o container) automaticamente.
        editor.chain().deleteSelection().run();
      } else {
        // Fallback: apaga o nó exatamente na posição guardada.
        editor.chain().deleteRange({ from: imagePos, to: imagePos + 1 }).run();
      }
    }

    setImageMenuOpen(false);
    setImageMenuPos(null);
    imageMenuPosRef.current = null;
    setPlusPos(null);
    setBlockHandle(null);
    hoveredImagePosRef.current = null;
    // Depois de excluir, tira o foco do editor: sem foco, `updatePlusPosition`
    // não reancora o "+" e a alça no bloco/imagem vizinho — os botões saem da
    // tela imediatamente (estilo Notion, onde só reaparecem ao interagir).
    editor.commands.blur();
  };

  /** Faz upload do arquivo escolhido no Supabase Storage e insere a imagem. */
  const handleFileSelected = async (file: File) => {
    setUploadError(null);
    setUploading(true);
    try {
      const { url } = await uploadPageImage(file);
      insertImage(url, file.name);
      setMenuOpen(false);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Falha ao enviar a imagem.",
      );
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  /**
   * Insere uma tabela (bloco `table` do `TableKit`) na posição atual do cursor,
   * com o número de linhas/colunas escolhido e uma linha de cabeçalho opcional.
   */
  const insertTable = (rows: number, cols: number, withHeaderRow: boolean) => {
    const safeRows = Math.max(1, Math.min(20, Math.floor(rows)));
    const safeCols = Math.max(1, Math.min(12, Math.floor(cols)));
    editor
      .chain()
      .focus()
      .insertTable({ rows: safeRows, cols: safeCols, withHeaderRow })
      .run();
  };

  /**
   * Insere um bloco de código (`codeBlock` do `StarterKit`) na posição atual do
   * cursor, transformando o parágrafo em bloco monoespaçado. A linguagem vazia
   * ("Texto puro") não emite a classe `language-xxx`.
   */
  const insertCodeBlock = (language: string) => {
    editor
      .chain()
      .focus()
      .setCodeBlock(language ? { language } : undefined)
      .run();
  };

  /**
   * Executa um comando de tabela devolvendo o foco ao editor (os botões do
   * popover/menu desviam o foco para fora da área editável).
   */
  const runTableCommand = (run: () => void) => {
    editor.chain().focus().run();
    run();
  };

  /**
   * Move o cursor para a célula na linha/coluna de grid indicadas (base 0) da
   * tabela ativa, usando o `TableMap` (robusto a células mescladas). Wrapper do
   * helper compartilhado que atua sobre o `editor` do componente.
   */
  const moveCursorToCell = (row: number, col: number) =>
    setCursorAtGridCell(editor, row, col);

  /**
   * Insere uma nova linha ACIMA ou ABAIXO da linha `index` (base 0) e devolve o
   * foco ao editor. Usado pelo popover das alças de linha.
   */
  const insertRowAt = (index: number, place: "before" | "after") => {
    // Coloca o cursor na primeira célula da linha de referência.
    if (!moveCursorToCell(index, 0)) return;
    runTableCommand(() =>
      place === "before"
        ? editor.chain().addRowBefore().run()
        : editor.chain().addRowAfter().run(),
    );
    setTableHandleMenu(null);
  };

  /**
   * Insere uma nova coluna À ESQUERDA ou À DIREITA da coluna `index` (base 0) e
   * devolve o foco ao editor. Usado pelo popover das alças de coluna.
   */
  const insertColumnAt = (index: number, place: "before" | "after") => {
    // Usa a primeira linha como referência para localizar a coluna.
    if (!moveCursorToCell(0, index)) return;
    runTableCommand(() =>
      place === "before"
        ? editor.chain().addColumnBefore().run()
        : editor.chain().addColumnAfter().run(),
    );
    setTableHandleMenu(null);
  };
  /**
   * Coloca o cursor dentro da célula `cellEl` (via DOM), resolvendo a posição
   * de texto mais próxima. Evita o cálculo por `TableMap` (que retorna posições
   * relativas ao início do conteúdo e deslocava a seleção em 1, gerando
   * "TextSelection endpoint not pointing into a node with inline content").
   */
  const setCellCursor = (cellEl: HTMLElement) => {
    const inner = editor.view.posAtDOM(cellEl, 0);
    const textPos = TextSelection.near(editor.state.doc.resolve(inner), 1).from;
    editor.chain().focus().setTextSelection(textPos).run();
  };
  /**
   * Insere uma coluna à direita da ÚLTIMA coluna da tabela, mesmo quando o
   * cursor NÃO está dentro dela (o botão "+" fica fora da tabela).
   */
  const insertColumnAfterLast = () => {
    const pos = insertColPos?.tablePos;
    if (pos == null) return;
    const tableDom = editor.view.nodeDOM(pos);
    const tableEl =
      tableDom instanceof HTMLElement ? tableDom.querySelector("table") : null;
    const firstRowEl = tableEl?.querySelector("tr") ?? null;
    if (!firstRowEl || firstRowEl.children.length === 0) return;
    const lastCol = firstRowEl.children.length - 1;
    const lastCellEl = firstRowEl.children[lastCol];
    if (!(lastCellEl instanceof HTMLElement)) return;
    setCellCursor(lastCellEl);
    editor.chain().focus().addColumnAfter().run();

    // Deixa a coluna recém-inserida um pouco mais estreita que as demais (o
    // NodeView da tabela dimensiona as colunas pelo `colwidth` da primeira
    // linha).
    const newCol = lastCol + 1;
    const perCol = (containerRef.current?.clientWidth ?? 0) / 3.5;
    const newWidth = Math.max(64, Math.round(perCol * 0.7));
    const newCellEl = tableEl?.querySelector("tr")?.children[newCol];
    if (newCellEl instanceof HTMLElement) {
      try {
        const inner = editor.view.posAtDOM(newCellEl, 0);
        const textPos = TextSelection.near(
          editor.state.doc.resolve(inner),
          1,
        ).from;
        editor
          .chain()
          .focus()
          .setTextSelection(textPos)
          .setCellAttribute("colwidth", [newWidth])
          .run();
      } catch {
        // Ignora falhas de resolução de posição.
      }
    }
  };
  /**
   * Insere uma linha ABAIXO da última linha da tabela, mesmo quando o cursor
   * NÃO está dentro dela (o botão "+" fica fora da tabela). Posiciona o cursor
   * na primeira célula da última linha (via posição da tabela) e então insere.
   */
  const insertRowAfterLast = () => {
    const pos = insertRowPos?.tablePos;
    if (pos == null) return;
    const tableDom = editor.view.nodeDOM(pos);
    const tableEl =
      tableDom instanceof HTMLElement ? tableDom.querySelector("table") : null;
    const rowEls = tableEl ? Array.from(tableEl.querySelectorAll("tr")) : [];
    const lastRowEl = rowEls[rowEls.length - 1];
    const firstCellEl = lastRowEl?.children[0];
    if (!(firstCellEl instanceof HTMLElement)) return;
    setCellCursor(firstCellEl);
    editor.chain().focus().addRowAfter().run();
  };
  /** Exclui a linha `index` (base 0). Usado pelo popover das alças de linha. */
  const deleteRowAt = (index: number) => {
    if (!moveCursorToCell(index, 0)) return;
    runTableCommand(() => editor.chain().deleteRow().run());
    setTableHandleMenu(null);
  };

  /** Exclui a coluna `index` (base 0). Usado pelo popover das alças de coluna. */
  const deleteColumnAt = (index: number) => {
    if (!moveCursorToCell(0, index)) return;
    runTableCommand(() => editor.chain().deleteColumn().run());
    setTableHandleMenu(null);
  };

  /**
   * Duplica a linha `index` (insere uma cópia logo abaixo). Usa `insertContentAt`
   * na posição logo após o fim da linha de referência.
   */
  const duplicateRowAt = (index: number) => {
    const ed = editor;
    const { $from } = ed.state.selection;
    let tableDepth = -1;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      if ($from.node(depth).type.name === "table") {
        tableDepth = depth;
        break;
      }
    }
    if (tableDepth < 0) return;
    const table = $from.node(tableDepth);
    const rowType = table.type.schema.nodes.tableRow;
    const row = (table.content.content as import("@tiptap/pm/model").Node[])
      .filter((n) => n.type === rowType)[index];
    if (!row) return;

    // Reposiciona o cursor na linha de referência e insere a cópia abaixo dela.
    if (!moveCursorToCell(index, 0)) return;
    runTableCommand(() => {
      const tr = ed.state.tr;
      const $pos = tr.doc.resolve(ed.state.selection.from);
      for (let depth = $pos.depth; depth > 0; depth -= 1) {
        if ($pos.node(depth).type === rowType) {
          tr.insert($pos.after(depth), row);
          break;
        }
      }
      ed.view.dispatch(tr);
    });
    setTableHandleMenu(null);
  };

  /**
   * Duplica a coluna `index` reconstruindo a tabela com a célula repetida em
   * cada linha (preserva atributos). Usado pelo popover das alças de coluna.
   */
  const duplicateColumnAt = (index: number) => {
    const ed = editor;
    const { $from } = ed.state.selection;
    let tableDepth = -1;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      if ($from.node(depth).type.name === "table") {
        tableDepth = depth;
        break;
      }
    }
    if (tableDepth < 0) return;
    const table = $from.node(tableDepth);
    const tablePos = $from.before(tableDepth);
    const rowType = table.type.schema.nodes.tableRow;

    const newRows: import("@tiptap/pm/model").Node[] = [];
    table.forEach((row) => {
      if (row.type !== rowType) {
        newRows.push(row);
        return;
      }
      const cells = row.content.content as import("@tiptap/pm/model").Node[];
      if (index < 0 || index >= cells.length) {
        newRows.push(row);
        return;
      }
      const copy = [...cells];
      copy.splice(index + 1, 0, cells[index]);
      newRows.push(rowType.create(row.attrs, copy));
    });

    try {
      const next = table.type.create(table.attrs, newRows);
      ed.view.dispatch(
        ed.state.tr.replaceWith(tablePos, tablePos + table.nodeSize, next),
      );
    } catch {
      // Ignora se a tabela não permitir a duplicação (ex.: grid inválido).
    }
    setTableHandleMenu(null);
  };

  /** Fecha o painel de opções da célula. */
  const closeCellMenu = () => {
    setCellMenuPanelOpen(false);
    setCellMenu(null);
  };

  /** Mescla as células selecionadas (via seleção de célula/arraste). */
  const mergeSelectedCells = () => {
    runTableCommand(() => editor.chain().mergeCells().run());
    closeCellMenu();
  };

  /** Divide a célula atual (ou a seleção mesclada). */
  const splitSelectedCell = () => {
    runTableCommand(() => editor.chain().splitCell().run());
    closeCellMenu();
  };

  /** Alterna a linha do cursor entre cabeçalho (`th`) e corpo (`td`). */
  const toggleRowHeader = () => {
    runTableCommand(() => editor.chain().toggleHeaderRow().run());
    closeCellMenu();
  };

  /** Alterna a coluna do cursor entre cabeçalho (`th`) e corpo (`td`). */
  const toggleColumnHeader = () => {
    runTableCommand(() => editor.chain().toggleHeaderColumn().run());
    closeCellMenu();
  };

  /** Aplica alinhamento horizontal à célula atual (mantém o painel aberto). */
  const setCellAlignment = (align: CellAlignment) => {
    runTableCommand(() => editor.chain().setCellAttribute("align", align).run());
  };

  /** Aplica (ou limpa) a cor de fundo da célula atual (mantém o painel aberto). */
  const setCellBackground = (background: string | null) => {
    runTableCommand(() =>
      editor.chain().setCellAttribute("background", background).run(),
    );
  };
  /**
   * Move a linha/coluna arrastada para a posição alvo usando os comandos
   * `moveTableRow`/`moveTableColumn` (registrados na extensão `TableReorder`).
   */
  const commitHandleDrag = () => {
    if (!dragHandle) return;
    const { kind, from, over } = dragHandle;
    setDragHandle(null);
    if (from === over) return;
    runTableCommand(() => {
      if (kind === "row") editor.chain().moveTableRow(from, over).run();
      else editor.chain().moveTableColumn(from, over).run();
    });
  };





  /**
   * Seleciona a imagem clicada (estilo Notion): transforma o clique numa
   * `NodeSelection` sobre o nó de imagem, para que o botão de três pontos e as
   * alças de redimensionamento apareçam.
   */
  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const img = target.closest("img");
    if (!img || !editor.view.dom.contains(img)) return;
    try {
      // `posAtDOM(img, 0)` retorna a posição imediatamente ANTES do nó de
      // imagem — exatamente onde `setNodeSelection` deve apontar.
      const pos = editor.view.posAtDOM(img, 0);
      const $pos = editor.state.doc.resolve(pos);
      if ($pos.nodeAfter?.type.name === "image") {
        editor.chain().setNodeSelection(pos).run();
      }
    } catch {
      // Ignora cliques que não resolvem para uma posição válida.
    }
  };

  /**
   * Ao passar o mouse sobre uma imagem, mostra o botão de três pontos do mesmo
   * jeito que ao selecioná-la. Ignora movimentos sobre o próprio botão/popover
   * para não esconder o botão quando o usuário vai clicá-lo.
   */
  const handleImageMouseOver = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editor) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-image-menu]")) return;

    // Destaca a coluna da tabela sob o mouse (barrinha no topo com a alça).
    const cell = target.closest("td, th") as HTMLTableCellElement | null;
    if (cell && editor.view.dom.contains(cell)) {
      setHoveredColumn((prev) =>
        prev === cell.cellIndex ? prev : cell.cellIndex,
      );
      // Índice da LINHA da célula (para a barrinha vertical à esquerda).
      const row = cell.parentElement as HTMLTableRowElement | null;
      const rowIndex = row ? row.rowIndex : null;
      setHoveredRow((prev) => (prev === rowIndex ? prev : rowIndex));

      // Define a tabela alvo das alças/botões como a que está sob o mouse, para
      // que apareçam no hover mesmo sem foco. Recalcula só quando muda.
      const tableEl = cell.closest("table") as HTMLTableElement | null;
      if (tableEl && tableEl !== hoveredTableElRef.current) {
        hoveredTableElRef.current = tableEl;
        updateTableHandlesRef.current?.();
      }
    } else {
      // Fora de uma célula (parágrafo, botão "+ coluna", gutter): apenas limpa o
      // destaque. NÃO limpa `hoveredTableElRef` nem recalcula aqui — recalcular
      // ao passar o mouse no botão (fora da tabela) causava reflow e a rolagem
      // horizontal da tabela voltava ao início. A tabela alvo é limpa só ao
      // sair do container (`handleImageMouseLeave`).
      setHoveredColumn(null);
      setHoveredRow(null);
    }

    const img = target.closest("img");
    if (!img || !editor.view.dom.contains(img)) return;
    try {
      const pos = editor.view.posAtDOM(img, 0);
      const $pos = editor.state.doc.resolve(pos);
      if ($pos.nodeAfter?.type.name === "image") {
        hoveredImagePosRef.current = pos;
        updateImageMenuPosition();
      }
    } catch {
      // Ignora posições inválidas.
    }
  };

  /** Ao sair da imagem (ou do container), esconde o botão de hover. */
  const handleImageMouseLeave = () => {
    setHoveredColumn(null);
    setHoveredRow(null);
    if (hoveredTableElRef.current !== null) {
      hoveredTableElRef.current = null;
      updateTableHandlesRef.current?.();
    }
    if (hoveredImagePosRef.current == null) return;
    hoveredImagePosRef.current = null;
    updateImageMenuPosition();
  };

  /** Botão compacto do menu flutuante (seleção de texto). */
  const menuButton = (
    label: string,
    icon: React.ReactNode,
    isActive: boolean,
    onRun: () => void,
  ) => (
    <button
      type="button"
      // `onMouseDown` + preventDefault evita que o clique roube o foco/seleção
      // do editor antes do comando ser aplicado.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onRun}
      title={label}
      aria-label={label}
      aria-pressed={isActive}
      className={cn(
        "flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
        isActive && "bg-accent text-foreground",
      )}
    >
      {icon}
    </button>
  );

  const html = editor.getHTML();
  const { done, total } = countTasksFromHtml(html);
  /**
   * Célula ativa (onde está o cursor), em índices DOM (`rowIndex`/`cellIndex`,
   * os mesmos usados pelas alças). Calculado a cada render (o componente
   * re-renderiza a cada transação) para manter as barrinhas da coluna/linha
   * visíveis mesmo sem hover.
   */
  const activeCell = (() => {
    try {
      const { from } = editor.state.selection;
      const dom = editor.view.domAtPos(from).node as Node;
      const el =
        dom instanceof HTMLElement ? dom : dom.parentElement;
      const cell = el?.closest("td, th") as HTMLTableCellElement | null;
      if (!cell) return null;
      const row = cell.parentElement as HTMLTableRowElement | null;
      return row ? { row: row.rowIndex, col: cell.cellIndex } : null;
    } catch {
      return null;
    }
  })();

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {/* Área editável (montada só no cliente para evitar mismatch de hidratação) */}
      <div
        ref={containerRef}
        onClick={handleContainerClick}
        onMouseOver={handleImageMouseOver}
        onMouseLeave={handleImageMouseLeave}
        className={cn(
          "relative w-full px-1 py-1 text-sm outline-none",
          className ?? "min-h-[280px] flex-1",
        )}
      >
        {mounted ? (
          <>
            {/* Overlays flutuantes agrupados em `display: contents` para que as
                atualizações do React nos overlays (ex.: mostrar/ocultar o botão
                "+ coluna" ao sair da última coluna) não mexam na posição do
                `EditorContent` — o que reposicionava a rolagem da tabela. */}
            <div className="contents">
            {/* Botão "+" flutuante: aparece à esquerda da linha onde está o
                cursor, no estilo do Notion. Abre o popover de inserção. */}
            {plusPos && !menuOpen ? (
              <button
                ref={plusButtonRef}
                type="button"
                aria-label="Inserir bloco"
                title="Inserir imagem"
                // preventDefault mantém o foco/cursor no editor ao clicar.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setUploadError(null);
                  setInsertTab("menu");
                  setMenuOpen(true);
                }}
                className="absolute z-20 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded border bg-popover text-muted-foreground opacity-70 shadow-sm transition-colors hover:bg-accent hover:text-foreground hover:opacity-100"
                style={{
                  // Alinha o "+" à MESMA altura da alça de arraste (centro do
                  // bloco) para os dois botões ficarem lado a lado sem desvio.
                  top: blockHandle?.top ?? plusPos.top,
                  // No gutter imediatamente à ESQUERDA do bloco. Fora de
                  // colunas coincide com a margem fixa; dentro de uma coluna
                  // acompanha a borda esquerda do conteúdo daquela coluna.
                  left:
                    blockHandle !== null
                      ? blockHandle.left - CONTENT_LEFT
                      : PLUS_GUTTER_LEFT,
                }}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            ) : null}

            {/* Alça de arraste do bloco (à direita do "+"). Arrasta o bloco sob
                o cursor para reordenar (estilo Notion). */}
            {blockHandle && !menuOpen ? (
              <button
                type="button"
                draggable
                // Marca que a alça foi pressionada (sem `preventDefault`, que
                // suprimiria o arraste nativo). Mantém a alça visível mesmo se o
                // editor perder o foco no `mousedown`.
                onPointerDown={() => {
                  handlePressedRef.current = true;
                }}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", "block");
                  setBlockDrag({
                    from: blockHandle.pos,
                    over: null,
                    mode: "above",
                    side: "left",
                    left: blockHandle.left,
                  });
                }}
                onDragEnd={() => {
                  handlePressedRef.current = false;
                  setBlockDrag(null);
                  setBlockDropTop(null);
                  setBlockDropSide(null);
                  // Recalcula a posição da alça (o foco pode ter mudado).
                  updatePlusPosition();
                }}
                aria-label="Arrastar bloco"
                title="Arrastar para mover o bloco"
                className={cn(
                  "absolute z-20 flex h-5 w-5 -translate-y-1/2 cursor-grab items-center justify-center rounded border bg-popover text-muted-foreground opacity-70 shadow-sm transition-colors hover:bg-accent hover:text-foreground hover:opacity-100 active:cursor-grabbing",
                  blockDrag?.from === blockHandle.pos && "opacity-40",
                )}
                style={{
                  top: blockHandle.top,
                  left: blockHandle.left - CONTENT_LEFT + BLOCK_HANDLE_LEFT,
                }}
              >
                <GripVertical className="h-3.5 w-3.5" />
              </button>
            ) : null}

            {/* Linha indicadora da posição de soltura do bloco arrastado
                (empilhamento acima/abaixo). Alinha ao gutter do bloco de
                origem, acompanhando a coluna quando o arraste parte dela. */}
            {blockDrag && blockDropTop !== null ? (
              <div
                aria-hidden
                className="pointer-events-none absolute z-20 h-0.5 bg-primary"
                style={{
                  top: blockDropTop,
                  left: blockDrag.left - CONTENT_LEFT + BLOCK_HANDLE_LEFT,
                  right: 4,
                }}
              />
            ) : null}

            {/* Barra indicadora do layout lado a lado: posiciona o bloco à
                esquerda/direita do bloco alvo. */}
            {blockDrag && blockDropSide !== null ? (
              <div
                aria-hidden
                className="pointer-events-none absolute z-20 w-0.5 bg-primary"
                style={{
                  top: blockDropSide.top,
                  height: blockDropSide.height,
                  left: blockDropSide.left,
                }}
              />
            ) : null}

            {/* Popover de inserção de blocos (imagem e tabela). */}
            {menuOpen && plusPos ? (
              <div
                ref={popoverRef}
                id={POPOVER_ID}
                role="dialog"
                aria-label="Inserir bloco"
                className="absolute z-30 w-72 max-w-[calc(100vw-1rem)] overflow-hidden rounded-lg border bg-popover p-3 text-popover-foreground shadow-xl"
                style={{
                  top: plusPos.top,
                  left: CONTENT_LEFT,
                  // Perto do fim da tela, abre para cima (ancorado pela base).
                  transform: menuFlipUp ? "translateY(-100%)" : undefined,
                }}
              >
                <div className="mb-2 flex items-center gap-2">
                  <ImageIcon className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm font-semibold">
                    {insertTab === "menu" ? "Inserir bloco" : "Adicionar imagem"}
                  </span>
                  {insertTab !== "menu" ? (
                    <button
                      type="button"
                      onClick={() => setInsertTab("menu")}
                      aria-label="Voltar"
                      title="Voltar"
                      className="ml-auto flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      ←
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setMenuOpen(false)}
                    aria-label="Fechar"
                    title="Fechar"
                    className={cn(
                      "flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground",
                      insertTab === "menu" ? "ml-auto" : "ml-1",
                    )}
                  >
                    ×
                  </button>
                </div>

                {/* Menu principal: escolha do tipo de bloco. */}
                {insertTab === "menu" ? (
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      onClick={() => setInsertTab("image")}
                      className="flex w-full items-center gap-3 rounded-md px-2 py-1 text-left text-sm transition-colors hover:bg-accent"
                    >
                      <span className="flex h-5 w-5 flex-none items-center justify-center">
                        <ImageIcon className="h-4 w-4" />
                      </span>
                      <span className="font-medium">Imagem</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        insertTable(
                          TABLE_DEFAULT_ROWS,
                          TABLE_DEFAULT_COLS,
                          TABLE_DEFAULT_HEADER,
                        );
                        setMenuOpen(false);
                        setInsertTab("menu");
                      }}
                      className="flex w-full items-center gap-3 rounded-md px-2 py-1 text-left text-sm transition-colors hover:bg-accent"
                    >
                      <span className="flex h-5 w-5 flex-none items-center justify-center">
                        <Table2 className="h-4 w-4" />
                      </span>
                      <span className="font-medium">Tabela</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        insertCodeBlock("");
                        setMenuOpen(false);
                        setInsertTab("menu");
                      }}
                      className="flex w-full items-center gap-3 rounded-md px-2 py-1 text-left text-sm transition-colors hover:bg-accent"
                    >
                      <span className="flex h-5 w-5 flex-none items-center justify-center">
                        <Code className="h-4 w-4" />
                      </span>
                      <span className="font-medium">Código</span>
                    </button>
                  </div>
                ) : null}

                {/* Aba: inserir imagem. */}
                {insertTab === "image" ? (
                  <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleFileSelected(file);
                  }}
                />

                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex w-full items-center justify-center gap-2 rounded-md border bg-background px-3 py-2 text-sm transition-colors hover:bg-accent disabled:opacity-60"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Enviando...
                    </>
                  ) : (
                    <>
                      <ImageIcon className="h-4 w-4" />
                      Enviar do computador
                    </>
                  )}
                </button>

                <div className="my-2 flex items-center gap-2 text-[11px] text-muted-foreground">
                  <span className="h-px flex-1 bg-border" />
                  ou
                  <span className="h-px flex-1 bg-border" />
                </div>

                <input
                  type="url"
                  placeholder="Cole a URL da imagem"
                  className="h-[30px] w-full rounded-md border bg-background px-3 text-sm outline-none"
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    const url = e.currentTarget.value.trim();
                    if (!url) return;
                    insertImage(url);
                    setMenuOpen(false);
                  }}
                />

                {uploadError ? (
                  <p className="mt-2 text-xs text-destructive">{uploadError}</p>
                ) : (
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    PNG, JPG, WEBP, GIF ou SVG até 5 MB. Armazenado no Supabase
                    Storage.
                  </p>
                )}
                  </>
                ) : null}
              </div>
            ) : null}

            {/* Botão de três pontos no canto superior direito da imagem
                selecionada. Abre o popover de configurações da imagem. */}
            {imageMenuPos && !imageMenuOpen ? (
              <button
                ref={imageMenuButtonRef}
                type="button"
                data-image-menu
                aria-label="Configurações da imagem"
                title="Configurações da imagem"
                // preventDefault mantém a seleção da imagem no editor.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setImageMenuOpen(true)}
                className="absolute z-20 -translate-x-full flex h-6 w-6 items-center justify-center rounded border bg-popover/90 text-muted-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-accent hover:text-foreground"
                style={{ top: imageMenuPos.top, left: imageMenuPos.left }}
              >
                <MoreVertical className="h-4 w-4" />
              </button>
            ) : null}

            {/* Popover de configurações da imagem (por enquanto: excluir). */}
            {imageMenuOpen && imageMenuPos ? (
              <div
                id={IMAGE_MENU_ID}
                role="dialog"
                data-image-menu
                aria-label="Configurações da imagem"
                className="absolute z-30 w-48 -translate-x-full overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-xl"
                style={{ top: imageMenuPos.top, left: imageMenuPos.left }}
              >
                <button
                  type="button"
                  onClick={deleteSelectedImage}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-destructive transition-colors hover:bg-accent"
                >
                  <Trash2 className="h-4 w-4" />
                  Excluir imagem
                </button>
              </div>
            ) : null}

            {/* Botão de linguagem no canto superior direito do bloco de código
                sob o cursor. Abre o dropdown de troca de linguagem. */}
            {codeMenuPos && !codeMenuOpen ? (
              <button
                ref={codeMenuButtonRef}
                type="button"
                data-code-menu
                aria-label="Linguagem do bloco de código"
                title="Alterar linguagem"
                // preventDefault mantém o foco/cursor no bloco de código.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setCodeMenuOpen(true)}
                className="absolute z-20 flex -translate-x-full items-center gap-1 whitespace-nowrap rounded border bg-popover/90 px-1.5 py-0.5 text-[11px] text-muted-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-accent hover:text-foreground"
                style={{ top: codeMenuPos.top, left: codeMenuPos.left }}
              >
                {codeLanguageLabel(
                  editor.getAttributes("codeBlock").language ?? "",
                )}
                <ChevronDown className="h-3 w-3" />
              </button>
            ) : null}

            {/* Dropdown de seleção de linguagem do bloco de código. */}
            {codeMenuOpen && codeMenuPos ? (
              <div
                id={CODE_MENU_ID}
                role="dialog"
                data-code-menu
                aria-label="Linguagem do bloco de código"
                onMouseDown={(e) => e.preventDefault()}
                className="absolute z-30 max-h-64 w-40 -translate-x-full overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-xl"
                style={{ top: codeMenuPos.top, left: codeMenuPos.left }}
              >
                {CODE_LANGUAGES.map((lang) => {
                  const current =
                    (editor.getAttributes("codeBlock").language ?? "") ===
                    lang.value;
                  return (
                    <button
                      key={lang.value || "plain"}
                      type="button"
                      onClick={() => {
                        editor
                          .chain()
                          .focus()
                          .updateAttributes("codeBlock", {
                            language: lang.value,
                          })
                          .run();
                        setCodeMenuOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent",
                        current && "font-medium text-foreground",
                      )}
                    >
                      <Check
                        className={cn(
                          "h-3.5 w-3.5 flex-none",
                          current ? "opacity-100" : "opacity-0",
                        )}
                      />
                      {lang.label}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* Alças de COLUNA: um botão de 6 pontos acima de cada coluna.
                Clique abre o popover (inserir/excluir/duplicar). Arrastar
                reordena a coluna. Ao passar o mouse sobre QUALQUER célula da
                coluna, aparece uma barrinha no topo dela com a alça. */}
            {tableColHandles.map((h) => {
              // Não desenha a alça/barrinha de colunas fora da área visível da
              // tabela (ex.: roladas para fora à direita).
              if (h.visible === false) return null;
              // O botão de arrastar aparece ao passar o mouse sobre a barrinha da
              // coluna, e permanece enquanto o menu/arraste está em andamento.
              const showHandle =
                (hoveredHandle?.kind === "col" &&
                  hoveredHandle.index === h.index) ||
                (tableHandleMenu?.kind === "col" &&
                  tableHandleMenu.index === h.index) ||
                (dragHandle?.kind === "col" &&
                  (dragHandle.from === h.index || dragHandle.over === h.index));
              // Barrinha (e sua área de hover) visível quando o mouse está sobre
              // a coluna.
              const showBarArea =
                hoveredColumn === h.index || activeCell?.col === h.index;
              return (
                <div key={`col-${h.index}`}>
                  {showBarArea ? (
                    <>
                      {/* Recorte sem cor na linha de topo da célula (16px,
                          centrado na coluna) para a barrinha não encostar na
                          borda. */}
                      <div
                        aria-hidden
                        className="pointer-events-none absolute z-10 bg-card"
                        style={{
                          top: h.top - 1,
                          left: h.left - 8,
                          width: 16,
                          height: 3,
                        }}
                      />
                      <div
                        // Área de hover (transparente) da barrinha: mais alta
                        // que a linha visível para facilitar o hover; revela a
                        // alça.
                        onMouseEnter={() =>
                          setHoveredHandle({ kind: "col", index: h.index })
                        }
                        onMouseLeave={() => setHoveredHandle(null)}
                        className="absolute z-20 cursor-pointer"
                        style={{
                          top: h.top - 8,
                          // Área de hover da barrinha: 16px de largura,
                          // centralizada na coluna.
                          left: h.left - 8,
                          width: 16,
                          height: 18,
                        }}
                      >
                        <span
                          className={cn(
                            "absolute left-[2px] top-[8px] block rounded-full bg-faint-foreground transition-colors",
                            !showHandle && "hover:bg-foreground/70",
                            showHandle && "opacity-0",
                          )}
                          // Linha colorida: 12px, centralizada (2px sem cor de
                          // cada lado).
                          style={{ height: 2, width: 12 }}
                        />
                      </div>
                    </>
                  ) : null}
                  <button
                    type="button"
                    data-table-handle
                    draggable
                    aria-label={`Opções da coluna ${h.index + 1}`}
                    title="Clique para opções · arraste para mover"
                    // preventDefault mantém o foco/cursor no editor.
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() =>
                      setHoveredHandle({ kind: "col", index: h.index })
                    }
                    onMouseLeave={() => setHoveredHandle(null)}
                    onDragStart={() =>
                      setDragHandle({ kind: "col", from: h.index, over: h.index })
                    }
                    onDragOver={(e) => {
                      if (dragHandle?.kind !== "col") return;
                      e.preventDefault();
                      if (dragHandle.over !== h.index) {
                        setDragHandle({ ...dragHandle, over: h.index });
                      }
                    }}
                    onDragEnd={commitHandleDrag}
                    onDrop={(e) => {
                      e.preventDefault();
                      commitHandleDrag();
                    }}
                    onClick={() =>
                      setTableHandleMenu((prev) =>
                        prev && prev.kind === "col" && prev.index === h.index
                          ? null
                          : { ...h, kind: "col" },
                      )
                    }
                    className={cn(
                      "absolute z-20 flex cursor-grab items-center justify-center rounded border bg-popover text-muted-foreground shadow-sm transition-opacity active:cursor-grabbing",
                      showHandle ? "opacity-100" : "pointer-events-none opacity-0",
                      dragHandle?.kind === "col" && dragHandle.over === h.index
                        ? "ring-2 ring-[hsl(var(--table-select))]"
                        : "",
                    )}
                    style={{
                      // Centralizado SOBRE a linha de topo da primeira célula
                      // da coluna.
                      top: h.top,
                      left: h.left,
                      width: TABLE_HANDLE_SIZE,
                      height: TABLE_COL_HANDLE_HEIGHT,
                      transform: "translate(-50%, -50%)",
                    }}
                  >
                    <GripHorizontal className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}

            {/* Botão "+" para inserir uma coluna à direita da última coluna:
                faixa vertical com a ALTURA da tabela, dentro da margem da
                página. A faixa fica sempre presente como área de hover e se
                revela ao passar o mouse sobre a última coluna OU sobre a
                própria faixa. */}
            {insertColPos && tableColHandles.length > 0 ? (
              <button
                type="button"
                aria-label="Inserir coluna à direita"
                title="Inserir coluna à direita"
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setInsertColHover(true)}
                onMouseLeave={() => setInsertColHover(false)}
                onClick={insertColumnAfterLast}
                className={cn(
                  "absolute z-20 flex w-5 items-center justify-center rounded border transition-colors",
                  hoveredColumn === tableColHandles.length - 1 ||
                    insertColHover
                    ? "border-transparent bg-muted/40 text-muted-foreground hover:border-border hover:bg-accent hover:text-foreground"
                    : "border-transparent bg-transparent text-transparent",
                )}
                style={{
                  top: insertColPos.top,
                  left: insertColPos.left,
                  height: insertColPos.height,
                }}
              >
                <Plus className="h-4 w-4" />
              </button>
            ) : null}

            {/* Botão "+" para inserir uma linha ABAIXO da última linha: faixa
                horizontal com a LARGURA da tabela. A faixa fica sempre presente
                como área de hover e se revela ao passar o mouse sobre a última
                linha OU sobre a própria faixa. */}
            {insertRowPos && tableRowHandles.length > 0 ? (
              <button
                type="button"
                aria-label="Inserir linha abaixo"
                title="Inserir linha abaixo"
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setInsertRowHover(true)}
                onMouseLeave={() => setInsertRowHover(false)}
                onClick={insertRowAfterLast}
                className={cn(
                  "absolute z-20 flex h-5 items-center justify-center rounded border transition-colors",
                  hoveredRow === tableRowHandles.length - 1 || insertRowHover
                    ? "border-transparent bg-muted/40 text-muted-foreground hover:border-border hover:bg-accent hover:text-foreground"
                    : "border-transparent bg-transparent text-transparent",
                )}
                style={{
                  top: insertRowPos.top,
                  left: insertRowPos.left,
                  width: insertRowPos.width,
                }}
              >
                <Plus className="h-4 w-4" />
              </button>
            ) : null}

            {/* Alças de LINHA: um botão de 6 pontos à esquerda de cada linha.
                Clique abre o popover (inserir/excluir/duplicar). Arrastar
                reordena a linha. Ao passar o mouse sobre qualquer célula da
                linha, aparece uma barrinha vertical à esquerda dela. */}
            {tableRowHandles.map((h) => {
              const active =
                (hoveredHandle?.kind === "row" &&
                  hoveredHandle.index === h.index) ||
                (tableHandleMenu?.kind === "row" &&
                  tableHandleMenu.index === h.index) ||
                (dragHandle?.kind === "row" &&
                  (dragHandle.from === h.index || dragHandle.over === h.index));
              // Barrinha (e área de hover) visível quando o mouse está sobre a
              // linha.
              const showBarArea =
                hoveredRow === h.index || activeCell?.row === h.index;
              const rowHeight = h.height ?? TABLE_HANDLE_SIZE;
              const barLen = Math.min(12, Math.max(6, rowHeight - 4));
              return (
                <div key={`row-${h.index}`}>
                  {showBarArea ? (
                    <>
                      {/* Recorte sem cor na linha esquerda da célula (16px,
                          centrado na linha) para a barrinha não encostar na
                          borda. */}
                      <div
                        aria-hidden
                        className="pointer-events-none absolute z-10 bg-card"
                        style={{
                          left: h.left - 1,
                          top: h.top - 8,
                          width: 3,
                          height: 16,
                        }}
                      />
                      <div
                        // Área de hover (transparente) da barrinha; revela a
                        // alça da linha.
                        onMouseEnter={() =>
                          setHoveredHandle({ kind: "row", index: h.index })
                        }
                        onMouseLeave={() => setHoveredHandle(null)}
                        className="absolute z-20 cursor-pointer"
                        style={{
                          left: h.left - 8,
                          top: h.top - 8,
                          width: 18,
                          height: 16,
                        }}
                      >
                        <span
                          className={cn(
                            "absolute left-[8px] top-[2px] block rounded-full bg-faint-foreground transition-colors",
                            !active && "hover:bg-foreground/70",
                            active && "opacity-0",
                          )}
                          // Linha colorida: 12px (ou menos em linhas baixas),
                          // centralizada (2px sem cor de cada lado).
                          style={{ width: 2, height: barLen }}
                        />
                      </div>
                    </>
                  ) : null}
                  <button
                    type="button"
                    data-table-handle
                    draggable
                    aria-label={`Opções da linha ${h.index + 1}`}
                    title="Clique para opções · arraste para mover"
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() =>
                      setHoveredHandle({ kind: "row", index: h.index })
                    }
                    onMouseLeave={() => setHoveredHandle(null)}
                    onDragStart={() =>
                      setDragHandle({ kind: "row", from: h.index, over: h.index })
                    }
                    onDragOver={(e) => {
                      if (dragHandle?.kind !== "row") return;
                      e.preventDefault();
                      if (dragHandle.over !== h.index) {
                        setDragHandle({ ...dragHandle, over: h.index });
                      }
                    }}
                    onDragEnd={commitHandleDrag}
                    onDrop={(e) => {
                      e.preventDefault();
                      commitHandleDrag();
                    }}
                    onClick={() =>
                      setTableHandleMenu((prev) =>
                        prev && prev.kind === "row" && prev.index === h.index
                          ? null
                          : { ...h, kind: "row" },
                      )
                    }
                    className={cn(
                      "absolute z-20 flex cursor-grab items-center justify-center rounded border bg-popover text-muted-foreground shadow-sm transition-opacity active:cursor-grabbing",
                      active ? "opacity-100" : "pointer-events-none opacity-0",
                      dragHandle?.kind === "row" && dragHandle.over === h.index
                        ? "ring-2 ring-[hsl(var(--table-select))]"
                        : "",
                    )}
                    style={{
                      top: h.top,
                      left: h.left,
                      width: TABLE_ROW_HANDLE_WIDTH,
                      height: TABLE_HANDLE_SIZE,
                      transform: "translate(-50%, -50%)",
                    }}
                  >
                    <GripVertical className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}

            {/* Popover da alça selecionada: inserir linha/coluna antes/depois. */}
            {tableHandleMenu ? (
              <div
                id={TABLE_HANDLE_MENU_ID}
                data-table-handle
                role="dialog"
                aria-label={
                  tableHandleMenu.kind === "col"
                    ? "Opções da coluna"
                    : "Opções da linha"
                }
                className="absolute z-30 w-44 overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-xl"
                style={{
                  top:
                    tableHandleMenu.kind === "col"
                      ? tableHandleMenu.top
                      : tableHandleMenu.top - TABLE_HANDLE_SIZE / 2,
                  left:
                    tableHandleMenu.kind === "col"
                      ? tableHandleMenu.left
                      : tableHandleMenu.left + TABLE_HANDLE_SIZE / 2 + 4,
                  // Coluna: abre centralizado abaixo da alça. Linha: abre à
                  // direita da alça, alinhado ao topo dela.
                  transform:
                    tableHandleMenu.kind === "col"
                      ? "translate(-50%, 100%)"
                      : "translate(0, 0)",
                }}
              >
                {tableHandleMenu.kind === "col" ? (
                  <>
                    <button
                      type="button"
                      onClick={() => insertColumnAt(tableHandleMenu.index, "before")}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                    >
                      <ArrowLeft className="h-4 w-4" />
                      Inserir à esquerda
                    </button>
                    <button
                      type="button"
                      onClick={() => insertColumnAt(tableHandleMenu.index, "after")}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                    >
                      <ArrowRight className="h-4 w-4" />
                      Inserir à direita
                    </button>
                    <button
                      type="button"
                      onClick={() => duplicateColumnAt(tableHandleMenu.index)}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                    >
                      <Copy className="h-4 w-4" />
                      Duplicar coluna
                    </button>
                    <div className="my-1 h-px bg-border" />
                    <button
                      type="button"
                      onClick={() => deleteColumnAt(tableHandleMenu.index)}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-destructive transition-colors hover:bg-destructive/10"
                    >
                      <Trash2 className="h-4 w-4" />
                      Excluir coluna
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => insertRowAt(tableHandleMenu.index, "before")}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                    >
                      <ArrowUp className="h-4 w-4" />
                      Inserir acima
                    </button>
                    <button
                      type="button"
                      onClick={() => insertRowAt(tableHandleMenu.index, "after")}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                    >
                      <ArrowDown className="h-4 w-4" />
                      Inserir abaixo
                    </button>
                    <button
                      type="button"
                      onClick={() => duplicateRowAt(tableHandleMenu.index)}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                    >
                      <Copy className="h-4 w-4" />
                      Duplicar linha
                    </button>
                    <div className="my-1 h-px bg-border" />
                    <button
                      type="button"
                      onClick={() => deleteRowAt(tableHandleMenu.index)}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-destructive transition-colors hover:bg-destructive/10"
                    >
                      <Trash2 className="h-4 w-4" />
                      Excluir linha
                    </button>
                  </>
                )}
                <div className="my-1 h-px bg-border" />
                <button
                  type="button"
                  onClick={() => {
                    runTableCommand(() => editor.chain().deleteTable().run());
                    setTableHandleMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-destructive transition-colors hover:bg-destructive/10"
                >
                  <Eraser className="h-4 w-4" />
                  Excluir tabela

            {/* Botão "⋮" da CÉLULA ativa: abre o menu contextual com
                mesclar/dividir, cabeçalho, alinhamento e cor de fundo. */}
            {cellMenu ? (
              <button
                type="button"
                data-table-cell-menu
                aria-label="Opções da célula"
                title="Opções da célula"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setCellMenuPanelOpen((prev) => !prev)}
                className="absolute z-20 flex h-5 w-5 items-center justify-center rounded text-faint-foreground transition-colors hover:bg-accent hover:text-foreground"
                style={{
                  top: cellMenu.top,
                  left: cellMenu.left,
                  transform: "translate(-100%, 0)",
                }}
              >
                <MoreVertical className="h-3.5 w-3.5" />
              </button>
            ) : null}

            {/* Painel do menu contextual da célula. */}
            {cellMenu && cellMenuPanelOpen ? (
              <div
                data-table-cell-menu
                role="dialog"
                aria-label="Opções da célula"
                className="absolute z-30 w-52 overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-xl"
                style={{
                  top: cellMenu.top + 22,
                  left: cellMenu.left,
                  transform: "translate(-100%, 0)",
                }}
              >
                <button
                  type="button"
                  onClick={toggleRowHeader}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                >
                  <Rows3 className="h-4 w-4" />
                  Alternar cabeçalho da linha
                </button>
                <button
                  type="button"
                  onClick={toggleColumnHeader}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                >
                  <Columns3 className="h-4 w-4" />
                  Alternar cabeçalho da coluna
                </button>
                <div className="my-1 h-px bg-border" />
                <button
                  type="button"
                  onClick={mergeSelectedCells}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                >
                  <SquareStack className="h-4 w-4" />
                  Mesclar células
                </button>
                <button
                  type="button"
                  onClick={splitSelectedCell}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                >
                  <SplitSquareHorizontal className="h-4 w-4" />
                  Dividir célula
                </button>
                <div className="my-1 h-px bg-border" />
                <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                  Alinhamento
                </div>
                <div className="flex items-center gap-1 px-1 pb-1">
                  <button
                    type="button"
                    aria-label="Alinhar à esquerda"
                    onClick={() => setCellAlignment("left")}
                    className="flex h-[30px] flex-1 items-center justify-center rounded transition-colors hover:bg-accent"
                  >
                    <AlignLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Centralizar"
                    onClick={() => setCellAlignment("center")}
                    className="flex h-[30px] flex-1 items-center justify-center rounded transition-colors hover:bg-accent"
                  >
                    <AlignCenter className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Alinhar à direita"
                    onClick={() => setCellAlignment("right")}
                    className="flex h-[30px] flex-1 items-center justify-center rounded transition-colors hover:bg-accent"
                  >
                    <AlignRight className="h-4 w-4" />
                  </button>
                </div>
                <div className="my-1 h-px bg-border" />
                <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                  Cor de fundo
                </div>
                <div className="grid grid-cols-8 gap-1 px-1 pb-1">
                  {CELL_BACKGROUND_PALETTE.map((color) => (
                    <button
                      key={color.value}
                      type="button"
                      aria-label={`Cor ${color.label}`}
                      title={color.label}
                      onClick={() => setCellBackground(color.value)}
                      className="h-5 w-5 rounded border transition-transform hover:scale-110"
                      style={{ backgroundColor: color.value }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setCellBackground(null)}
                  className="mt-1 flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                >
                  <Eraser className="h-4 w-4" />
                  Remover cor
                </button>
              </div>
            ) : null}

                </button>
              </div>
            ) : null}

            {/* Menu flutuante de formatação: aparece ao lado do texto selecionado.
                Concentra TODAS as ações que antes ficavam na barra fixa. */}
            <BubbleMenu
              editor={editor}
              options={BUBBLE_MENU_OPTIONS}
              shouldShow={bubbleMenuShouldShow}
              className="flex flex-wrap items-center gap-0.5 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
            >
              {menuButton(
                "Negrito (Ctrl+B)",
                <Bold className="h-3.5 w-3.5" />,
                editor.isActive("bold"),
                () => editor.chain().focus().toggleBold().run(),
              )}
              {menuButton(
                "Itálico (Ctrl+I)",
                <Italic className="h-3.5 w-3.5" />,
                editor.isActive("italic"),
                () => editor.chain().focus().toggleItalic().run(),
              )}
              {menuButton(
                "Sublinhado (Ctrl+U)",
                <UnderlineIcon className="h-3.5 w-3.5" />,
                editor.isActive("underline"),
                () => editor.chain().focus().toggleUnderline().run(),
              )}
              {menuButton(
                "Tachado",
                <Strikethrough className="h-3.5 w-3.5" />,
                editor.isActive("strike"),
                () => editor.chain().focus().toggleStrike().run(),
              )}
              <span className="mx-0.5 h-5 w-px bg-border" />
              {menuButton(
                "Título",
                <Heading2 className="h-3.5 w-3.5" />,
                editor.isActive("heading"),
                () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
              )}
              {menuButton(
                "Lista",
                <List className="h-3.5 w-3.5" />,
                editor.isActive("bulletList"),
                () => editor.chain().focus().toggleBulletList().run(),
              )}
              {menuButton(
                "Lista numerada",
                <ListOrdered className="h-3.5 w-3.5" />,
                editor.isActive("orderedList"),
                () => editor.chain().focus().toggleOrderedList().run(),
              )}
              {menuButton(
                "Tarefa",
                <ListChecks className="h-3.5 w-3.5" />,
                editor.isActive("taskList"),
                () => editor.chain().focus().toggleTaskList().run(),
              )}
              {menuButton(
                "Citação",
                <Quote className="h-3.5 w-3.5" />,
                editor.isActive("blockquote"),
                () => editor.chain().focus().toggleBlockquote().run(),
              )}
              {menuButton(
                "Código",
                <Code className="h-3.5 w-3.5" />,
                editor.isActive("code") || editor.isActive("codeBlock"),
                () => editor.chain().focus().toggleCode().run(),
              )}
              <span className="mx-0.5 h-5 w-px bg-border" />
              {menuButton(
                "Link (Ctrl+K)",
                <Link2 className="h-3.5 w-3.5" />,
                editor.isActive("link"),
                promptForLink,
              )}
              {menuButton(
                "Limpar formatação",
                <Eraser className="h-3.5 w-3.5" />,
                false,
                () => editor.chain().focus().unsetAllMarks().run(),
              )}
              <span className="mx-0.5 h-5 w-px bg-border" />
              {menuButton(
                "Desfazer (Ctrl+Z)",
                <Undo2 className="h-3.5 w-3.5" />,
                false,
                () => editor.chain().focus().undo().run(),
              )}
              {menuButton(
                "Refazer (Ctrl+Shift+Z)",
                <Redo2 className="h-3.5 w-3.5" />,
                false,
                () => editor.chain().focus().redo().run(),
              )}
            </BubbleMenu>
            </div>

            <EditorContent editor={editor} />
          </>
        ) : null}
      </div>

      {/* Rodapé: progresso de tarefas (alinhado ao conteúdo, com a mesma margem) */}
      <div className="flex flex-wrap items-center gap-3 pl-10 pr-10 text-[11px] text-muted-foreground">
        {total > 0 ? (
          <span className={cn(done === total && "text-success")}>
            {done}/{total} concluídas
          </span>
        ) : null}
      </div>
    </div>
  );
}
