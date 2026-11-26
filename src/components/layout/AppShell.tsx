"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { Menu } from "lucide-react";

import { DatabaseView } from "@/components/database/DatabaseView";
import { UserMenu } from "@/components/layout/UserMenu";
import { useAppStore } from "@/store/useAppStore";
import { useIsDesktop } from "@/lib/use-is-desktop";
import { useIsWideViewport } from "@/lib/use-media-query";

const LOGO_SRC = "/logo.png";
const LOGO_WIDTH = 2172;
const LOGO_HEIGHT = 724;

interface AppShellProps {
  userName: string;
  userEmail: string;
  /** Foto do usuário (provedor OAuth); `null` = usar o ícone padrão. */
  userAvatar: string | null;
}

/**
 * Casca do app autenticado (`/app`). Em telas largas a navegação lateral
 * (sidebar) fica fixa à esquerda e hospeda o logo + perfil no topo. Em telas
 * estreitas (navegador/celular) exibe um cabeçalho com o logo, o perfil e o
 * botão que abre a navegação off-canvas.
 *
 * `isDesktop` (shell Electron) é separado de `isWideViewport` (largura da
 * tela): no navegador `isDesktop` é sempre `false`, mas a sidebar continua
 * aparecendo quando a viewport tem largura suficiente.
 */
export function AppShell({ userName, userEmail, userAvatar }: AppShellProps) {
  const isDesktop = useIsDesktop();
  const isWideViewport = useIsWideViewport();
  const hydrate = useAppStore((s) => s.hydrate);
  /** Navegação off-canvas do celular (sidebar/gaveta aberta). */
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);

  // Aplica as preferências salvas (projeto ativo) só após a montagem, evitando
  // divergência entre o HTML do servidor e o primeiro render do cliente.
  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // Esc fecha a gaveta do celular.
  useEffect(() => {
    if (!mobileNavOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMobileNavOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileNavOpen]);

  // Em telas largas a gaveta off-canvas não se aplica: se ela estiver aberta e a
  // janela crescer para o breakpoint, fecha para não sobrepor a sidebar fixa.
  useEffect(() => {
    if (isWideViewport && mobileNavOpen) setMobileNavOpen(false);
  }, [isWideViewport, mobileNavOpen]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Fundo escurecido da gaveta do celular: clique fecha. */}
      {mobileNavOpen ? (
        <div
          className="fixed inset-0 z-40 bg-black/40 md:hidden"
          onClick={closeMobileNav}
          role="presentation"
          aria-hidden="true"
        />
      ) : null}

      {/* Cabeçalho apenas em telas estreitas (oculto a partir de `md`, via CSS,
          para não piscar durante a hidratação): em telas largas o logo + perfil
          vivem no topo da sidebar, que ocupa a altura toda. */}
      <header className="app-drag relative z-30 flex shrink-0 items-center justify-between gap-3 border-b bg-background/95 px-4 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:hidden">
        <div className="app-no-drag flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Abrir navegação"
            aria-expanded={mobileNavOpen}
            title="Abrir navegação"
            className="flex h-7 w-7 flex-none items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Menu className="h-4 w-4" />
          </button>
          <Image
            src={LOGO_SRC}
            alt="Nottase"
            width={LOGO_WIDTH}
            height={LOGO_HEIGHT}
            sizes="96px"
            priority
            className="h-7 w-auto flex-none object-contain brightness-0 dark:brightness-100"
          />
        </div>
        <div className="app-no-drag">
          <UserMenu
            userName={userName}
            userEmail={userEmail}
            userAvatar={userAvatar}
          />
        </div>
      </header>

      <DatabaseView
        userName={userName}
        userEmail={userEmail}
        userAvatar={userAvatar}
        mobileNavOpen={mobileNavOpen}
        onCloseMobileNav={closeMobileNav}
        isDesktop={isDesktop}
        isWideViewport={isWideViewport}
      />
    </div>
  );
}
