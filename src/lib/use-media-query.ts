"use client";

import { useEffect, useState } from "react";

/**
 * Indica se a viewport satisfaz uma media query CSS.
 *
 * A leitura acontece no cliente (após a montagem) para não divergir do HTML do
 * servidor: no primeiro render o valor é sempre `false` (seguro para SSR) e é
 * atualizado em seguida com o valor real. Acompanha mudanças de tamanho da
 * janela para reagir a redimensionamento e rotação de tela.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    setMatches(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);

  return matches;
}

/**
 * Breakpoint `md` do Tailwind (768px): a partir daqui a navegação lateral
 * aparece fixa (no fluxo), em vez da gaveta off-canvas do celular. É o mesmo
 * limite usado pelas classes `md:` da `ProjectsSidebar`, então o comportamento
 * visual e o JS ficam alinhados.
 */
export function useIsWideViewport(): boolean {
  return useMediaQuery("(min-width: 768px)");
}
