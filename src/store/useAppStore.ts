import { create } from "zustand";

/** Chave de persistência do projeto ativo no Workspace. */
const ACTIVE_PROJECT_KEY = "workspace:activeProjectId";

/**
 * Foco a aplicar ao abrir um database pela paleta de busca global (Workspace).
 * Tudo opcional: um pedido de abertura sem foco apenas exibe a tela do database.
 */
export interface DatabaseFocusRequest {
  /** Ativa a aba (visualização) deste id. */
  viewId?: string;
  /** Abre o editor da propriedade (coluna) deste id. */
  editColumnId?: string;
  /** Abre a página do item (linha) deste id. */
  rowId?: string;
  /** Abre o diálogo de modelos de página. */
  openTemplates?: boolean;
}

function loadActiveProjectId(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(ACTIVE_PROJECT_KEY);
}

function saveActiveProjectId(id: string | null): void {
  if (typeof window === "undefined") return;
  if (id) window.localStorage.setItem(ACTIVE_PROJECT_KEY, id);
  else window.localStorage.removeItem(ACTIVE_PROJECT_KEY);
}

interface AppState {
  /**
   * Pedido pendente para a tela de database, disparado pela paleta de busca
   * global do Workspace. Consumido (e limpo) assim que a tela de database
   * estiver pronta.
   */
  pendingDatabaseRequest:
    | ({ type: "open"; id: string } & DatabaseFocusRequest)
    | null;
  /**
   * Projeto ativo no Workspace. `null` significa que a tela de projetos está
   * sendo exibida; com um id, a tela mostra os databases daquele projeto.
   * Persistido em localStorage.
   */
  activeProjectId: string | null;

  /** Define o projeto ativo no Workspace (null volta para a lista de projetos). */
  setActiveProjectId: (id: string | null) => void;
  /**
   * Pede a abertura de um database existente. O `focus` (opcional) indica
   * aba/propriedade/item/modelos a destacar.
   */
  requestOpenDatabase: (
    id: string,
    projectId?: string | null,
    focus?: DatabaseFocusRequest,
  ) => void;
  /** Consome (limpa) o pedido pendente da tela de database. */
  consumeDatabaseRequest: () => void;
  /**
   * Aplica as preferências salvas em localStorage no cliente.
   * Deve ser chamada apenas em um `useEffect` após a montagem, para que o
   * primeiro render do cliente coincida com o do servidor (sem hydration mismatch).
   */
  hydrate: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  // Valores iniciais determinísticos (iguais no servidor e no 1º render do cliente).
  // As preferências salvas são aplicadas depois via `hydrate()`.
  pendingDatabaseRequest: null,
  activeProjectId: null,

  setActiveProjectId: (id) => {
    saveActiveProjectId(id);
    set({ activeProjectId: id });
  },
  requestOpenDatabase: (id, projectId = null, focus = {}) => {
    saveActiveProjectId(projectId);
    set({
      activeProjectId: projectId,
      pendingDatabaseRequest: { type: "open", id, ...focus },
    });
  },
  consumeDatabaseRequest: () => set({ pendingDatabaseRequest: null }),
  hydrate: () =>
    set({
      activeProjectId: loadActiveProjectId(),
    }),
}));
