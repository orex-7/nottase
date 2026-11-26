import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PageEditor } from "@/components/database/PageEditor";

/** Define `getBoundingClientRect` de um elemento com um retângulo fixo. */
function setRect(
  el: Element,
  rect: { left: number; top: number; width: number; height: number },
): void {
  el.getBoundingClientRect = () =>
    ({
      left: rect.left,
      top: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      width: rect.width,
      height: rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({}),
    }) as DOMRect;
}

function dragEvent(type: string, clientX = 0, clientY = 0): Event {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = {
    effectAllowed: "",
    dropEffect: "",
    setData: () => {},
    getData: () => "",
  };
  Object.assign(ev, { clientX, clientY, dataTransfer });
  return ev;
}

describe("PageEditor — arraste NATIVO de imagem", () => {
  it("solta a imagem ao lado da outra (lado a lado) em vez de empilhar", async () => {
    const { container } = render(
      <PageEditor value={'<img src="a.png"><img src="b.png">'} onChange={() => {}} />,
    );

    const editorEl = await waitFor(() => {
      const el = container.querySelector<HTMLElement>(".tiptap-content");
      expect(el).not.toBeNull();
      expect(container.querySelectorAll("img").length).toBe(2);
      return el!;
    });

    const containers = container.querySelectorAll<HTMLElement>(
      "[data-resize-container]",
    );
    const first = containers[0];
    const second = containers[1];
    // Cada container ocupa a página toda (600); as imagens (wrappers) ficam
    // centralizadas e menores (200), começando em left=248 (48 + 200).
    setRect(first, { left: 48, top: 100, width: 600, height: 200 });
    setRect(second, { left: 48, top: 340, width: 600, height: 200 });
    // Imagens (wrappers) centralizadas e menores: 200 de largura, iniciando em
    // 248 (48 + (600 - 200) / 2). É o retângulo do wrapper que decide "lado a
    // lado" x "empilhar".
    const firstWrapper = first.querySelector("[data-resize-wrapper]");
    const secondWrapper = second.querySelector("[data-resize-wrapper]");
    if (firstWrapper)
      setRect(firstWrapper, { left: 248, top: 100, width: 200, height: 200 });
    if (secondWrapper)
      setRect(secondWrapper, { left: 248, top: 340, width: 200, height: 200 });
    // Simula o arraste nativo: dragstart no container da SEGUNDA imagem.
    second.dispatchEvent(dragEvent("dragstart"));
    // Deixa o React aplicar o estado de arraste (refs sincronizadas por efeito)
    // antes do dragover/drop, como acontece no navegador.
    await new Promise((r) => setTimeout(r, 0));

    // Solta na METADE DIREITA da primeira imagem (clientX=430 fica à direita do
    // centro visual da imagem, que vai de 248 a 448).
    editorEl.dispatchEvent(dragEvent("dragover", 430, 200));
    editorEl.dispatchEvent(dragEvent("drop", 430, 200));

    await waitFor(() => {
      expect(editorEl.querySelector("[data-block-columns]")).not.toBeNull();
      expect(editorEl.querySelectorAll("[data-block-column]").length).toBe(2);
    });
  });
});
