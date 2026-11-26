"use client";

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ArrowLeft,
  Check,
  CheckSquare,
  GripVertical,
  Image as ImageIcon,
  Loader2,
  MoreVertical,
  MoveVertical,
  Pencil,
  Plus,
  Settings2,
  Smile,
  Trash2,
} from "lucide-react";

import { Chip } from "@/components/database/database-cells";
import {
  cellOf,
  columnIcon,
  formatShortDate,
  optionsForColumn,
  tagById,
} from "@/components/database/database-fields";
import { PageEditor } from "@/components/database/PageEditor";
import { COVER_PRESETS } from "@/lib/cover-presets";
import { ICON_OPTIONS, pageIcon } from "@/lib/database-icons";
import { uploadPageImage } from "@/lib/images";
import { ensureHtml } from "@/lib/markdown";
import { cn } from "@/lib/utils";
import {
  PAGE_CONTENT_KEY,
  PAGE_COVER_KEY,
  PAGE_COVER_POSITION_KEY,
  PAGE_ICON_KEY,
  type CellValue,
  type Column,
  type DbRow,
} from "@/types/database";

interface RowPageContentProps {
  row: DbRow;
  columns: Column[];
  /** Fecha o modal da página. */
  onClose: () => void;
  /** Persiste o conteúdo da página de uma linha. */
  onChangeContent: (rowId: string, content: string) => void;
  /** Persiste a URL da imagem de capa da página (vazio = remover). */
  onChangeCover: (rowId: string, url: string) => void;
  /** Persiste o ajuste vertical da capa (posição do `object-position`, em %). */
  onChangeCoverPosition: (rowId: string, position: string) => void;
  /** Persiste o ícone (nome lucide) da página (vazio = padrão). */
  onChangeIcon: (rowId: string, icon: string) => void;
  /** Reordena as propriedades (colunas) pela lista de ids. */
  onReorderColumns: (orderedIds: string[]) => void;
  /** Atualiza os dados de uma propriedade (ex.: renomear). */
  onUpdateColumn: (columnId: string, patch: Partial<Column>) => void;
  /** Exclui uma propriedade (coluna). */
  onRemoveColumn: (columnId: string) => void;
  /** Adiciona uma nova propriedade (coluna) ao database. */
  onAddColumn: () => void;
  /** Abre o editor completo da propriedade. */
  onEditColumn: (columnId: string) => void;
  /** Atualiza o valor de uma célula (propriedade) de uma linha. */
  onUpdateCell: (rowId: string, columnId: string, value: CellValue) => void;
  /**
   * Centraliza o conteúdo (página com largura máxima ao centro). Usado pelo
   * layout "centralizado" — a página ocupa a área toda (como o "full"), mas o
   * conteúdo fica numa coluna centralizada.
   */
  centered?: boolean;
}

/**
 * Conteúdo da "página" de um item (estilo Notion) — usado no modal flutuante.
 *
 * Importante: este componente vive no nível de módulo (e não dentro de
 * `DatabaseTable`) de propósito. Componentes definidos no corpo de outro
 * componente ganham uma nova identidade a cada render do pai, o que obriga o
 * React a desmontar/remontar a subárvore inteira — destruindo o foco e o cursor
 * do `PageEditor` a cada digitação (a cada autosave o pai re-renderiza).
 */
export function RowPageContent({
  row,
  columns,
  onClose,
  onChangeContent,
  onChangeCover,
  onChangeCoverPosition,
  onChangeIcon,
  onReorderColumns,
  onUpdateColumn,
  onRemoveColumn,
  onAddColumn,
  onEditColumn,
  onUpdateCell,
  centered = false,
}: RowPageContentProps) {
  /** Id da propriedade (coluna) sendo arrastada para reordenar. */
  const [dragColId, setDragColId] = useState<string | null>(null);
  /** Id da propriedade antes da qual o item arrastado será solto (null = fim). */
  const [dropColBeforeId, setDropColBeforeId] = useState<string | null>(null);
  /** Id da propriedade cujo menu (renomear/editar/excluir) está aberto. */
  const [menuColId, setMenuColId] = useState<string | null>(null);
  /** Posição (viewport) do menu da propriedade. */
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
  } | null>(null);
  /** Id da propriedade com o nome em edição inline. */
  const [renamingColId, setRenamingColId] = useState<string | null>(null);
  /** Id da propriedade cujo editor de valor (popover por tipo) está aberto. */
  const [valueColId, setValueColId] = useState<string | null>(null);
  /** Posição (viewport) do editor de valor. */
  const [valuePos, setValuePos] = useState<{
    top: number;
    left: number;
  } | null>(null);
  /** `true` enquanto a imagem de capa está sendo enviada. */
  const [uploadingCover, setUploadingCover] = useState(false);
  /** `true` enquanto uma imagem de ícone personalizado está sendo enviada. */
  const [uploadingIcon, setUploadingIcon] = useState(false);
  /** URL da imagem de ícone enviada, aguardando o botão "Salvar". */
  const [pendingIconUrl, setPendingIconUrl] = useState<string | null>(null);
  /** Mensagem de erro do upload da capa (pt-BR), ou `null`. */
  const [coverError, setCoverError] = useState<string | null>(null);
  /** `true` quando o modo "reposicionar" está ativo (arrastar a capa). */
  const [repositioning, setRepositioning] = useState(false);
  /** `true` quando o popover de opções da capa ("Trocar imagem") está aberto. */
  const [openCoverMenu, setOpenCoverMenu] = useState(false);
  /** Aba ativa do popover da capa: galeria de presets ou upload. */
  const [coverTab, setCoverTab] = useState<"gallery" | "upload">("gallery");
  /** Url do preset cuja imagem falhou ao carregar (escondida no grid, ou `null`). */
  const [brokenPresets, setBrokenPresets] = useState<Record<string, boolean>>({});
  /** `true` quando o popover de escolha do ícone da página está aberto. */
  const [openIconPicker, setOpenIconPicker] = useState(false);
  /** Aba ativa do popover de ícone: grade de ícones ou upload. */
  const [iconPickerTab, setIconPickerTab] = useState<"icons" | "upload">(
    "icons",
  );
  /** Filtro de busca de ícone (pelo nome) no popover. */
  const [iconQuery, setIconQuery] = useState("");
  /** `true` quando o popover do menu (três pontos) da página está aberto. */
  const [openPageMenu, setOpenPageMenu] = useState(false);
  /** Nó editável do nome da página (contentEditable). */
  const titleRef = useRef<HTMLSpanElement>(null);
  /** Input de arquivo escondido usado para escolher a imagem de capa. */
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** Input de arquivo escondido usado para escolher um ícone personalizado. */
  const iconInputRef = useRef<HTMLInputElement>(null);
  /** Estado do arraste de reposição (origem Y/posição e último valor enviado). */
  const coverDragRef = useRef<{
    startY: number;
    originPos: number;
    lastPos: number;
  } | null>(null);

  // Fecha os popovers (menu da propriedade e editor de valor) ao clicar fora.
  useEffect(() => {
    if (!menuColId && !valueColId) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (
        target?.closest("[data-prop-menu]") ||
        target?.closest("[data-prop-menu-trigger]") ||
        target?.closest("[data-value-popover]") ||
        target?.closest("[data-value-trigger]")
      ) {
        return;
      }
      setMenuColId(null);
      setValueColId(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [menuColId, valueColId]);
  const titleColumn = columns[0] ?? null;
  const titleValue = (() => {
    const first = columns[0];
    const raw = first ? cellOf(row, first.id) : "";
    return Array.isArray(raw) ? raw.join(", ") : String(raw ?? "");
  })();

  // Mantém o texto do título sincronizado com o valor da linha sem sobrescrever
  // o que o usuário está digitando (só atualiza quando o campo não está em foco).
  useEffect(() => {
    const el = titleRef.current;
    if (!el || document.activeElement === el) return;
    if (el.textContent !== titleValue) el.textContent = titleValue;
  }, [titleValue]);

  const pageIconName = (() => {
    const raw = row.values[PAGE_ICON_KEY];
    return typeof raw === "string" ? raw : "";
  })();
  /** `true` quando o ícone guardado é a URL de uma imagem enviada. */
  const pageIconIsImage = /^https?:\/\//.test(pageIconName);
  const PageIcon = pageIcon(pageIconName);

  /** Ícones filtrados pelo termo de busca (nome, sem diferenciar maiúsculas). */
  const filteredIconOptions = (() => {
    const q = iconQuery.trim().toLowerCase();
    if (!q) return ICON_OPTIONS;
    return ICON_OPTIONS.filter((option) =>
      option.name.toLowerCase().includes(q),
    );
  })();

  const content = (() => {
    const raw = row.values[PAGE_CONTENT_KEY];
    return typeof raw === "string" ? ensureHtml(raw) : "";
  })();

  const cover = (() => {
    const raw = row.values[PAGE_COVER_KEY];
    return typeof raw === "string" ? raw : "";
  })();

  /** Ajuste vertical da capa (0–100). Valor inválido/ausente = 50 (centro). */
  const coverPosition = (() => {
    const raw = row.values[PAGE_COVER_POSITION_KEY];
    const parsed = typeof raw === "string" ? Number.parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) ? Math.min(100, Math.max(0, parsed)) : 50;
  })();

  /**
   * Inicia o arraste de reposição: guarda a origem Y e a posição atual. Só age
   * quando o modo "reposicionar" está ativo.
   */
  const handleCoverPointerDown = (event: ReactPointerEvent<HTMLImageElement>) => {
    if (!repositioning) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    coverDragRef.current = {
      startY: event.clientY,
      originPos: coverPosition,
      lastPos: coverPosition,
    };
  };

  /** Arrasta a capa para cima/baixo, convertendo o deslocamento em % (0–100). */
  const handleCoverPointerMove = (event: ReactPointerEvent<HTMLImageElement>) => {
    const drag = coverDragRef.current;
    if (!drag) return;
    const height = event.currentTarget.clientHeight || 1;
    // Arrastar para baixo move a imagem para baixo e revela o topo → diminui a %.
    const delta = ((event.clientY - drag.startY) / height) * 100;
    const next = Math.min(100, Math.max(0, Math.round(drag.originPos - delta)));
    if (next === drag.lastPos) return;
    drag.lastPos = next;
    onChangeCoverPosition(row.id, String(next));
  };

  /** Encerra o arraste de reposição. */
  const handleCoverPointerUp = (event: ReactPointerEvent<HTMLImageElement>) => {
    if (!coverDragRef.current) return;
    coverDragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  /** Faz upload do arquivo escolhido e persiste a URL como capa da página. */
  const handleCoverSelected = async (file: File) => {
    setCoverError(null);
    setUploadingCover(true);
    try {
      const { url } = await uploadPageImage(file);
      onChangeCover(row.id, url);
    } catch (err) {
      setCoverError(
        err instanceof Error ? err.message : "Falha ao enviar a imagem.",
      );
    } finally {
      setUploadingCover(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  /** Faz upload do arquivo escolhido e guarda a URL aguardando salvar. */
  const handleIconSelected = async (file: File) => {
    setCoverError(null);
    setUploadingIcon(true);
    try {
      const { url } = await uploadPageImage(file);
      setPendingIconUrl(url);
    } catch (err) {
      setCoverError(
        err instanceof Error ? err.message : "Falha ao enviar a imagem.",
      );
    } finally {
      setUploadingIcon(false);
      if (iconInputRef.current) iconInputRef.current.value = "";
    }
  };

  /**
   * Adiciona uma capa **aleatória** a partir das imagens do projeto (a galeria
   * de presets). Ignora imagens que já falharam ao carregar e evita repetir a
   * capa atual quando há mais de uma opção.
   */
  const handleAddRandomCover = () => {
    const available = COVER_PRESETS.filter(
      (preset) => !brokenPresets[preset.url],
    );
    if (available.length === 0) return;
    const pool =
      available.length > 1 && cover
        ? available.filter((preset) => preset.url !== cover)
        : available;
    const preset = pool[Math.floor(Math.random() * pool.length)];
    onChangeCover(row.id, preset.url);
  };

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleCoverSelected(file);
        }}
      />
      <input
        ref={iconInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleIconSelected(file);
        }}
      />
      {/* Barra do topo (em fluxo, ACIMA da capa): botão de voltar à esquerda e
          "mais opções" à direita. */}
      <div className="flex flex-none items-center justify-between px-3 py-1">
        <div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Voltar para a tabela"
            title="Voltar para a tabela"
            className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        </div>
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenPageMenu((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={openPageMenu}
            aria-label="Mais opções da página"
            title="Mais opções"
            className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
          {openPageMenu ? (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setOpenPageMenu(false)}
                role="presentation"
              />
              <div
                role="menu"
                aria-label="Mais opções da página"
                className="absolute right-0 top-full z-50 mt-1 w-56 rounded-md border bg-popover p-1 shadow-md"
              />
            </>
          ) : null}
        </div>
      </div>
      {/* Região rolável da página INTEIRA: capa + título + propriedades +
          conteúdo rolam juntos. A barra de botões acima fica fora dela, logo
          permanece fixa ao rolar. */}
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
      {cover ? (
        <div className="group relative w-full flex-none">
          {/* Capa de ponta a ponta do painel da página. Usa <img> simples (não
              next/image) para evitar configurar o domínio do Supabase.
              Limitação conhecida: trocar/remover a capa não exclui o objeto
              antigo do Storage. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={cover}
            alt="Capa da página"
            onPointerDown={handleCoverPointerDown}
            onPointerMove={handleCoverPointerMove}
            onPointerUp={handleCoverPointerUp}
            onPointerCancel={handleCoverPointerUp}
            draggable={false}
            style={{ objectPosition: `center ${coverPosition}%` }}
            className={cn(
              "h-48 w-full object-cover md:h-64",
              repositioning &&
                "cursor-grab touch-none select-none active:cursor-grabbing",
            )}
          />
          {repositioning ? (
            <div className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded bg-background/90 px-2 py-1 text-xs font-medium text-muted-foreground shadow-sm">
              Arraste a imagem para reposicionar
            </div>
          ) : null}
          <div
            className={cn(
              "absolute bottom-2 right-2 flex items-center gap-1 transition-opacity",
              repositioning
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100 focus-within:opacity-100",
            )}
          >
            <button
              type="button"
              onClick={() => setRepositioning((v) => !v)}
              aria-pressed={repositioning}
              aria-label="Reposicionar imagem"
              title="Reposicionar"
              className={cn(
                "flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium shadow-sm",
                repositioning
                  ? "bg-primary text-primary-foreground hover:bg-primary/90"
                  : "bg-background/90 text-foreground hover:bg-background",
              )}
            >
              <MoveVertical className="h-3.5 w-3.5" />
              Reposicionar
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setCoverTab("gallery");
                  setOpenCoverMenu((v) => !v);
                }}
                aria-haspopup="menu"
                aria-expanded={openCoverMenu}
                aria-label="Opções da imagem da capa"
                title="Trocar imagem"
                className="flex items-center gap-1.5 rounded bg-background/90 px-2 py-1 text-xs font-medium text-foreground shadow-sm hover:bg-background"
              >
                <ImageIcon className="h-3.5 w-3.5" />
                Trocar imagem
              </button>
              {openCoverMenu ? (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setOpenCoverMenu(false)}
                    role="presentation"
                  />
                  <div
                    role="menu"
                    aria-label="Opções da imagem da capa"
                    className="absolute right-0 top-full z-50 mt-1 flex w-72 max-w-[calc(100vw-1rem)] flex-col rounded-md border bg-popover text-left text-sm shadow-md"
                  >
                    <div className="flex flex-none items-center gap-1 border-b p-2">
                      <button
                        type="button"
                        onClick={() => setCoverTab("gallery")}
                        aria-pressed={coverTab === "gallery"}
                        className={cn(
                          "rounded px-2 py-1.5 text-sm font-medium",
                          coverTab === "gallery"
                            ? "bg-accent text-foreground"
                            : "text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      >
                        Galeria
                      </button>
                      <button
                        type="button"
                        onClick={() => setCoverTab("upload")}
                        aria-pressed={coverTab === "upload"}
                        className={cn(
                          "rounded px-2 py-1.5 text-sm font-medium",
                          coverTab === "upload"
                            ? "bg-accent text-foreground"
                            : "text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      >
                        Fazer upload
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenCoverMenu(false);
                          onChangeCover(row.id, "");
                        }}
                        aria-label="Remover capa"
                        title="Remover capa"
                        className="ml-auto flex h-8 w-8 flex-none items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="max-h-[40vh] min-h-0 flex-1 overflow-y-auto p-2">
                      {coverTab === "gallery" ? (
                        <div className="grid grid-cols-3 gap-1">
                          {COVER_PRESETS.map((preset) => {
                            if (brokenPresets[preset.url]) return null;
                            const active = cover === preset.url;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                aria-label={preset.label}
                                title={preset.label}
                                aria-pressed={active}
                                onClick={() => {
                                  onChangeCover(row.id, preset.url);
                                  setOpenCoverMenu(false);
                                }}
                                className={cn(
                                  "overflow-hidden rounded border hover:opacity-90",
                                  active
                                    ? "ring-2 ring-primary"
                                    : "border-input",
                                )}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={preset.url}
                                  alt=""
                                  loading="lazy"
                                  onError={() =>
                                    setBrokenPresets((prev) => ({
                                      ...prev,
                                      [preset.url]: true,
                                    }))
                                  }
                                  className="h-16 w-full object-cover"
                                />
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={uploadingCover}
                          onClick={() => {
                            setOpenCoverMenu(false);
                            fileInputRef.current?.click();
                          }}
                          className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-accent disabled:opacity-60"
                        >
                          {uploadingCover ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ImageIcon className="h-3.5 w-3.5 flex-none" />
                          )}
                          Fazer upload
                        </button>
                      )}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      {/* Conteúdo da página; no layout centralizado fica numa coluna central,
          enquanto a capa acima ocupa a largura toda do painel. */}
      <div
        className={cn(
          "flex flex-col",
          centered && "mx-auto w-full max-w-4xl",
        )}
      >
        {coverError ? (
          <p className="px-5 pt-1 text-xs text-destructive" role="alert">
            {coverError}
          </p>
        ) : null}
        <div
          className={cn(
            "group/header pl-3 pr-3 md:pl-[3.75rem] md:pr-5",
            cover ? "pt-0" : "pt-2",
          )}
        >
          {/* Linha acima do nome: revela no hover os botões de ícone e de capa.
              Depois de escolher um ícone, ele passa a ser exibido acima do
              título (clicável, reabre o seletor). Com imagem de capa, ele é
              puxado para cima para ficar meio sobreposto à parte debaixo dela. */}
          {pageIconName ? (
            <div className={cn("relative z-10 w-fit", cover ? "-mt-8" : "mt-3")}>
              <button
                type="button"
                onClick={() => {
                  setIconPickerTab("icons");
                  setIconQuery("");
                  setPendingIconUrl(null);
                  setOpenIconPicker(true);
                }}
                aria-haspopup="menu"
                aria-expanded={openIconPicker}
                aria-label="Escolher ícone da página"
                title="Escolher ícone"
                className="flex items-center justify-center rounded"
              >
                {pageIconIsImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={pageIconName}
                    alt=""
                    className="h-14 w-14 rounded object-cover"
                  />
                ) : (
                  <PageIcon className="h-14 w-14 text-muted-foreground" />
                )}
              </button>
            </div>
          ) : null}
          {/* Linha do botão "Adicionar ícone": fica ABAIXO da capa (nunca por
              cima dela), logo antes do nome da página. */}
          <div className={cn("flex items-center gap-1", pageIconName ? "mt-1" : "mt-3")}>
            <div className="relative flex-none">
              {!pageIconName ? (
                <button
                  type="button"
                  onClick={() => {
                    setIconPickerTab("icons");
                    setIconQuery("");
                    setPendingIconUrl(null);
                    setOpenIconPicker((v) => !v);
                  }}
                  aria-haspopup="menu"
                  aria-expanded={openIconPicker}
                  aria-label="Adicionar ícone"
                  title="Adicionar ícone"
                  className="flex h-[30px] items-center gap-1.5 rounded px-2 text-xs font-medium text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover/header:opacity-100"
                >
                  <Smile className="h-3.5 w-3.5" />
                  Adicionar ícone
                </button>
              ) : null}
              {openIconPicker ? (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setOpenIconPicker(false)}
                    role="presentation"
                  />
                  <div
                    role="menu"
                    aria-label="Escolher ícone da página"
                    className="absolute left-0 top-full z-50 mt-1 flex w-96 flex-col rounded-md border bg-popover shadow-md"
                  >
                    <div className="flex flex-none items-center gap-1 border-b p-2">
                      <button
                        type="button"
                        onClick={() => setIconPickerTab("icons")}
                        aria-pressed={iconPickerTab === "icons"}
                        className={cn(
                          "rounded px-2 py-1.5 text-sm font-medium",
                          iconPickerTab === "icons"
                            ? "bg-accent text-foreground"
                            : "text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      >
                        Ícones
                      </button>
                      <button
                        type="button"
                        onClick={() => setIconPickerTab("upload")}
                        aria-pressed={iconPickerTab === "upload"}
                        className={cn(
                          "rounded px-2 py-1.5 text-sm font-medium",
                          iconPickerTab === "upload"
                            ? "bg-accent text-foreground"
                            : "text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      >
                        Fazer upload
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeIcon(row.id, "");
                          setOpenIconPicker(false);
                        }}
                        aria-label="Remover ícone"
                        title="Remover ícone"
                        className="ml-auto flex h-8 w-8 flex-none items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    {iconPickerTab === "icons" ? (
                      <div className="flex-none p-2">
                        <input
                          type="text"
                          value={iconQuery}
                          onChange={(e) => setIconQuery(e.target.value)}
                          placeholder="Buscar ícone..."
                          aria-label="Buscar ícone"
                          className="w-full rounded border border-input bg-transparent px-2 py-1.5 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
                        />
                      </div>
                    ) : null}
                    <div className="max-h-[40vh] min-h-0 flex-1 overflow-y-auto p-2">
                      {iconPickerTab === "icons" ? (
                        <div className="grid grid-cols-8 gap-1">
                          {filteredIconOptions.map((option) => {
                            const Icon = option.icon;
                            const active = pageIconName === option.name;
                            return (
                              <button
                                key={option.name}
                                type="button"
                                aria-label={option.name}
                                title={option.name}
                                aria-pressed={active}
                                onClick={() => {
                                  onChangeIcon(row.id, option.name);
                                  setOpenIconPicker(false);
                                }}
                                className={cn(
                                  "flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground",
                                  active && "bg-accent text-foreground",
                                )}
                              >
                                <Icon className="h-4 w-4" />
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-3 px-2 py-4 text-center">
                          {pendingIconUrl || uploadingIcon ? (
                            <div className="flex h-40 w-full items-center justify-center overflow-hidden rounded-md border bg-muted/40 text-muted-foreground">
                              {uploadingIcon ? (
                                <Loader2 className="h-6 w-6 animate-spin" />
                              ) : (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={pendingIconUrl ?? ""}
                                  alt="Prévia do ícone"
                                  className="h-full w-full object-contain"
                                />
                              )}
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => iconInputRef.current?.click()}
                              className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-input text-muted-foreground hover:bg-accent hover:text-foreground"
                            >
                              <ImageIcon className="h-8 w-8" />
                              <span className="text-sm font-medium">
                                Fazer upload
                              </span>
                            </button>
                          )}
                          <div className="flex w-full items-center justify-between gap-2">
                            <button
                              type="button"
                              disabled={!pendingIconUrl}
                              onClick={() => setPendingIconUrl(null)}
                              className="rounded border border-input px-3 py-1.5 text-sm font-medium text-foreground hover:bg-accent disabled:opacity-60"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={!pendingIconUrl}
                              onClick={() => {
                                if (!pendingIconUrl) return;
                                onChangeIcon(row.id, pendingIconUrl);
                                setOpenIconPicker(false);
                              }}
                              className="rounded bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                            >
                              Salvar
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
            {!cover ? (
              <button
                type="button"
                disabled={uploadingCover}
                onClick={handleAddRandomCover}
                aria-label="Adicionar capa"
                title="Adicionar capa aleatória"
                className="flex h-[30px] items-center gap-1.5 rounded px-2 text-xs font-medium text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover/header:opacity-100 disabled:opacity-60"
              >
                {uploadingCover ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ImageIcon className="h-3.5 w-3.5" />
                )}
                Adicionar capa
              </button>
            ) : null}
          </div>
          <div className={cn("mb-3 pb-3", pageIconName ? "mt-8" : "mt-2")}>
            <span
              ref={titleRef}
              contentEditable={Boolean(titleColumn)}
              suppressContentEditableWarning
              role="textbox"
              aria-label="Nome da página"
              data-placeholder="Sem título"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.currentTarget.textContent = titleValue;
                  e.currentTarget.blur();
                }
              }}
              onBlur={(e) => {
                if (!titleColumn) return;
                const next = e.currentTarget.textContent ?? "";
                if (next !== titleValue) {
                  onUpdateCell(row.id, titleColumn.id, next);
                }
              }}
              className="inline-block min-h-[2.25rem] min-w-[1ch] cursor-text whitespace-pre-wrap break-words rounded text-2xl font-semibold text-foreground caret-foreground outline-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]"
            />
          </div>
        </div>

      <div className="px-5 pb-5">
      <div className="flex flex-col pl-3 pr-3 md:pl-[2.5rem] md:pr-[2.5rem]">
        {columns.map((column, index) => {
          const raw = cellOf(row, column.id);
          const isList = Array.isArray(raw);
          const Icon = columnIcon(column);
          /** Abre o menu da propriedade ancorado no elemento clicado. */
          const openMenu = (event: ReactMouseEvent<HTMLElement>) => {
            const rect = event.currentTarget.getBoundingClientRect();
            setMenuColId(menuColId === column.id ? null : column.id);
            setMenuPos({ top: rect.bottom + 4, left: rect.left });
          };
          /** Abre o editor de valor (conforme o tipo) ancorado no clique. */
          const openValueEditor = (event: ReactMouseEvent<HTMLElement>) => {
            const rect = event.currentTarget.getBoundingClientRect();
            setValueColId(valueColId === column.id ? null : column.id);
            setValuePos({ top: rect.bottom + 4, left: rect.left });
          };
          /** Opção selecionada (select/status) resolvida pelo id guardado. */
          const currentOption =
            column.type === "select" || column.type === "status"
              ? optionsForColumn(column).find((o) => o.id === raw) ?? null
              : null;
          return (
            <div
              key={column.id}
              onDragOver={(event) => {
                if (!dragColId) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                const rect = event.currentTarget.getBoundingClientRect();
                const after = event.clientY - rect.top > rect.height / 2;
                const nextBefore = after
                  ? (columns[index + 1]?.id ?? null)
                  : column.id;
                setDropColBeforeId((cur) =>
                  cur === nextBefore ? cur : nextBefore,
                );
              }}
              onDrop={(event) => {
                event.preventDefault();
                const draggedId =
                  event.dataTransfer.getData("text/plain") || dragColId;
                const beforeId = dropColBeforeId;
                setDragColId(null);
                setDropColBeforeId(null);
                if (!draggedId || draggedId === beforeId) return;
                const ids = columns
                  .map((c) => c.id)
                  .filter((id) => id !== draggedId);
                const at = beforeId ? ids.indexOf(beforeId) : -1;
                ids.splice(at === -1 ? ids.length : at, 0, draggedId);
                onReorderColumns(ids);
              }}
              className={cn(
                "relative -mx-2 group flex items-start gap-2 rounded-md px-2 py-2 text-sm transition-colors hover:bg-accent/40",
                dragColId === column.id && "opacity-40",
              )}
            >
              {/* Indicador de soltura: linha reta própria (não usa `border-t`,
                  que herdava os cantos arredondados do fundo de hover). */}
              {dragColId &&
              dragColId !== column.id &&
              dropColBeforeId === column.id ? (
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 -top-px h-0.5 bg-primary"
                />
              ) : null}
              {/* Ícone da propriedade; ao passar o mouse sobre a linha ele é
                  substituído pela alça de arraste (mesmo espaço). */}
              <span className="relative mt-0.5 flex h-4 w-4 flex-none items-center justify-center text-muted-foreground">
                <Icon className="h-3.5 w-3.5 transition-opacity group-hover:opacity-0" />
                <button
                  type="button"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", column.id);
                    event.dataTransfer.effectAllowed = "move";
                    setDragColId(column.id);
                  }}
                  onDragEnd={() => {
                    setDragColId(null);
                    setDropColBeforeId(null);
                  }}
                  aria-label={`Arrastar ${column.name} para reordenar`}
                  title="Arrastar para reordenar"
                  className="absolute inset-0 flex cursor-grab items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground active:cursor-grabbing group-hover:opacity-100"
                >
                  <GripVertical className="h-3.5 w-3.5" />
                </button>
              </span>
              {renamingColId === column.id ? (
                <input
                  autoFocus
                  defaultValue={column.name}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => {
                    onUpdateColumn(column.id, { name: e.currentTarget.value });
                    setRenamingColId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.currentTarget.blur();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setRenamingColId(null);
                    }
                  }}
                  aria-label="Nome da propriedade"
                  className="w-24 flex-none rounded bg-transparent px-1 text-sm text-foreground outline-none focus:bg-accent md:w-32"
                />
              ) : (
                <button
                  type="button"
                  data-prop-menu-trigger
                  onClick={openMenu}
                  className="w-24 flex-none truncate text-left text-muted-foreground hover:text-foreground md:w-32"
                >
                  {column.name}
                </button>
              )}
              {menuColId === column.id && menuPos ? (
                <div
                  data-prop-menu
                  role="menu"
                  className="fixed z-50 w-52 max-w-[calc(100vw-1rem)] rounded-md border bg-popover p-1 text-left text-sm shadow-md"
                  style={{ top: menuPos.top, left: menuPos.left }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setRenamingColId(column.id);
                      setMenuColId(null);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent"
                  >
                    <Pencil className="h-3.5 w-3.5 flex-none" />
                    Renomear
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onEditColumn(column.id);
                      setMenuColId(null);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent"
                  >
                    <Settings2 className="h-3.5 w-3.5 flex-none" />
                    Editar propriedade
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onRemoveColumn(column.id);
                      setMenuColId(null);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="h-3.5 w-3.5 flex-none" />
                    Excluir
                  </button>
                </div>
              ) : null}
              {/* Valor da propriedade: toda a área à direita também abre o menu. */}
              {/* Valor da propriedade: abre um editor conforme o tipo. */}
              <button
                type="button"
                data-value-trigger
                onClick={openValueEditor}
                className="min-w-0 flex-1 cursor-pointer text-left"
              >
                {column.type === "relation" ? (
                  raw.length === 0 ? (
                    <span className="text-muted-foreground">Sem valor</span>
                  ) : (
                    <span className="text-muted-foreground">
                      {raw.length}{" "}
                      {raw.length === 1 ? "item relacionado" : "itens relacionados"}
                    </span>
                  )
                ) : column.type === "rollup" ? (
                  <span className="text-muted-foreground">Valor calculado</span>
                ) : isList ? (
                  raw.length === 0 ? (
                    <span className="text-muted-foreground">Sem valor</span>
                  ) : (
                    <span className="flex flex-wrap items-center gap-1">
                      {raw.map((id) => {
                        const opt =
                          optionsForColumn(column).find((o) => o.id === id) ??
                          tagById(id);
                        return opt ? <Chip key={id} option={opt} /> : null;
                      })}
                    </span>
                  )
                ) : column.type === "select" || column.type === "status" ? (
                  currentOption ? (
                    <Chip option={currentOption} />
                  ) : (
                    <span className="text-muted-foreground">Sem valor</span>
                  )
                ) : column.type === "date" ? (
                  raw ? (
                    formatShortDate(String(raw))
                  ) : (
                    <span className="text-muted-foreground">Sem valor</span>
                  )
                ) : column.type === "checkbox" ? (
                  raw === "true" || raw === "1" ? (
                    <CheckSquare className="h-4 w-4 text-success" />
                  ) : (
                    <span className="text-muted-foreground">Sem valor</span>
                  )
                ) : String(raw ?? "") !== "" ? (
                  <span className="block break-words">{String(raw ?? "")}</span>
                ) : (
                  <span className="text-muted-foreground">Sem valor</span>
                )}
              </button>
              {valueColId === column.id && valuePos ? (
                <div
                  data-value-popover
                  className="fixed z-50 w-56 max-w-[calc(100vw-1rem)] rounded-md border bg-popover p-1 text-left text-sm shadow-md"
                  style={{ top: valuePos.top, left: valuePos.left }}
                >
                  {column.type === "select" || column.type === "status" ? (
                    optionsForColumn(column).length === 0 ? (
                      <p className="px-2 py-1.5 text-xs text-muted-foreground">
                        Nenhuma opção.
                      </p>
                    ) : (
                      optionsForColumn(column).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            onUpdateCell(
                              row.id,
                              column.id,
                              raw === opt.id ? "" : opt.id,
                            );
                            setValueColId(null);
                          }}
                          className="flex w-full items-center rounded px-2 py-1.5 text-left hover:bg-accent"
                        >
                          <Chip option={opt} />
                          {raw === opt.id ? (
                            <Check className="ml-auto h-3.5 w-3.5" />
                          ) : null}
                        </button>
                      ))
                    )
                  ) : column.type === "multi_select" ? (
                    optionsForColumn(column).length === 0 ? (
                      <p className="px-2 py-1.5 text-xs text-muted-foreground">
                        Nenhuma opção.
                      </p>
                    ) : (
                      optionsForColumn(column).map((opt) => {
                        const active = isList && raw.includes(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              const list = Array.isArray(raw) ? raw : [];
                              onUpdateCell(
                                row.id,
                                column.id,
                                active
                                  ? list.filter((x) => x !== opt.id)
                                  : [...list, opt.id],
                              );
                            }}
                            className="flex w-full items-center rounded px-2 py-1.5 text-left hover:bg-accent"
                          >
                            <Chip option={opt} />
                            {active ? (
                              <Check className="ml-auto h-3.5 w-3.5" />
                            ) : null}
                          </button>
                        );
                      })
                    )
                  ) : column.type === "date" ? (
                    <input
                      type="date"
                      autoFocus
                      value={typeof raw === "string" ? raw : ""}
                      onChange={(e) =>
                        onUpdateCell(row.id, column.id, e.target.value)
                      }
                      aria-label={column.name}
                      className="w-full rounded bg-transparent px-2 py-1.5 text-sm text-foreground outline-none"
                    />
                  ) : column.type === "checkbox" ? (
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateCell(
                          row.id,
                          column.id,
                          raw === "true" || raw === "1" ? "" : "true",
                        );
                        setValueColId(null);
                      }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-accent"
                    >
                      <CheckSquare className="h-4 w-4" />
                      {raw === "true" || raw === "1" ? "Desmarcar" : "Marcar"}
                    </button>
                  ) : column.type === "relation" ? (
                    <p className="px-2 py-1.5 text-xs text-muted-foreground">
                      Edite a relação na tabela.
                    </p>
                  ) : column.type === "rollup" ? (
                    <p className="px-2 py-1.5 text-xs text-muted-foreground">
                      Propriedade calculada — não editável.
                    </p>
                  ) : (
                    <input
                      autoFocus
                      type={column.type === "number" ? "number" : "text"}
                      defaultValue={
                        Array.isArray(raw) ? raw.join(", ") : String(raw ?? "")
                      }
                      onChange={(e) =>
                        onUpdateCell(row.id, column.id, e.target.value)
                      }
                      aria-label={column.name}
                      className="w-full rounded bg-transparent px-2 py-1.5 text-sm text-foreground outline-none"
                    />
                  )}
                </div>
              ) : null}
            </div>
          );
        })}

        {/* Adiciona uma nova propriedade, logo abaixo da última da lista. */}
        <button
          type="button"
          onClick={onAddColumn}
          aria-label="Adicionar propriedade"
          title="Adicionar propriedade"
          className="-mx-2 flex items-center gap-2 rounded-md px-2 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
        >
          <Plus className="h-3.5 w-3.5 flex-none" />
          Adicionar propriedade
        </button>
      </div>

      <div className="flex flex-col space-y-3">
        <PageEditor
          value={content}
          onChange={(v) => onChangeContent(row.id, v)}
          placeholder="Clique aqui para começar a escrever..."
          ariaLabel="Conteúdo da página"
        />
      </div>
      </div>
      </div>
      </div>
    </div>
  );
}
