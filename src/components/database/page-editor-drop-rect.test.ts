import { describe, expect, it } from "vitest";

import { horizontalDropRect } from "@/components/database/PageEditor";

/**
 * Stub de `getBoundingClientRect` para um elemento, com o retângulo horizontal
 * informado. Apenas `left`, `right`, `width` (e os demais campos exigidos pelo
 * tipo) importam para `horizontalDropRect`.
 */
function withRect(
  el: HTMLElement,
  rect: { left: number; width: number },
): HTMLElement {
  el.getBoundingClientRect = () =>
    ({
      left: rect.left,
      right: rect.left + rect.width,
      width: rect.width,
      top: 0,
      bottom: 100,
      height: 100,
      x: rect.left,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  return el;
}

describe("horizontalDropRect", () => {
  it("usa o próprio elemento quando não é um container de redimensionamento", () => {
    const p = withRect(document.createElement("p"), { left: 48, width: 600 });
    expect(horizontalDropRect(p)).toEqual({ left: 48, right: 648, width: 600 });
  });

  it("usa o conteúdo (wrapper) quando o bloco é uma imagem redimensionável", () => {
    // Container de largura TOTAL (a página toda), com a imagem centralizada.
    const container = withRect(document.createElement("div"), {
      left: 48,
      width: 600,
    });
    container.matches = (sel: string) => sel === "[data-resize-container]";
    const wrapper = withRect(document.createElement("div"), {
      left: 250,
      width: 200,
    });
    wrapper.setAttribute("data-resize-wrapper", "");
    container.appendChild(wrapper);

    // Deve medir a IMAGEM (250..450), não o container (48..648).
    expect(horizontalDropRect(container)).toEqual({
      left: 250,
      right: 450,
      width: 200,
    });
  });

  it("recorre ao próprio elemento quando não há wrapper", () => {
    const container = withRect(document.createElement("div"), {
      left: 10,
      width: 300,
    });
    container.matches = (sel: string) => sel === "[data-resize-container]";
    expect(horizontalDropRect(container)).toEqual({
      left: 10,
      right: 310,
      width: 300,
    });
  });
});
