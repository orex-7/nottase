import Image from "@tiptap/extension-image";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";

import {
  BlockColumn,
  BlockColumns,
  BlockColumnsCleanup,
  placeBlocksSideBySide,
} from "@/lib/editor-columns";

let editors: Editor[] = [];

function makeEditor(content: string): Editor {
  const editor = new Editor({
    extensions: [
      Document,
      Paragraph,
      Text,
      Image.configure({
        inline: false,
        allowBase64: false,
        resize: {
          enabled: true,
          directions: ["left", "right"],
          minWidth: 40,
          minHeight: 40,
          alwaysPreserveAspectRatio: true,
        },
      }),
      BlockColumns,
      BlockColumn,
    ],
    content,
  });
  editors.push(editor);
  return editor;
}

afterEach(() => {
  editors.forEach((e) => e.destroy());
  editors = [];
});

/** Posição (nível superior) do bloco cujo texto/atributo casa. */
function topLevelPos(ed: Editor, predicate: (n: any) => boolean): number {
  let found = -1;
  ed.state.doc.forEach((node, offset) => {
    if (found === -1 && predicate(node)) found = offset;
  });
  return found;
}

describe("placeBlocksSideBySide", () => {
  it("cria duas colunas iguais ao arrastar um parágrafo ao lado de outro", () => {
    const ed = makeEditor("<p>primeiro</p><p>segundo</p>");
    const from = topLevelPos(
      ed,
      (n) => n.type.name === "paragraph" && n.textContent === "segundo",
    );
    const target = topLevelPos(
      ed,
      (n) => n.type.name === "paragraph" && n.textContent === "primeiro",
    );

    expect(placeBlocksSideBySide(ed, from, target, "right")).toBe(true);

    const html = ed.getHTML();
    expect(html).toContain("data-block-columns");
    const matches = html.match(/data-block-column=/g) ?? [];
    expect(matches.length).toBe(2);
    expect(html.indexOf("primeiro")).toBeLessThan(html.indexOf("segundo"));
  });

  it("normaliza as imagens para preencherem a coluna (mesmo tamanho)", () => {
    const ed = makeEditor(
      '<img src="a.png" width="120" height="80"><img src="b.png" width="400" height="300">',
    );
    const from = topLevelPos(
      ed,
      (n) => n.type.name === "image" && n.attrs.src === "b.png",
    );
    const target = topLevelPos(
      ed,
      (n) => n.type.name === "image" && n.attrs.src === "a.png",
    );

    expect(placeBlocksSideBySide(ed, from, target, "right")).toBe(true);

    const html = ed.getHTML();
    expect(html).toContain("data-block-columns");
    const matches = html.match(/data-block-column=/g) ?? [];
    expect(matches.length).toBe(2);
    // Nenhuma imagem mantém `width`/`height` explícitos: passam a preencher a
    // coluna via `max-width:100%`, ficando do mesmo tamanho.
    expect(html).not.toMatch(/<img[^>]*\bwidth=/);
    expect(html).not.toMatch(/<img[^>]*\bheight=/);
  });

  it("acrescenta uma terceira imagem como nova coluna do layout existente", () => {
    const ed = makeEditor('<img src="a.png"><img src="b.png"><img src="c.png">');
    // Primeiro forma o par a+b.
    const posB = topLevelPos(
      ed,
      (n) => n.type.name === "image" && n.attrs.src === "b.png",
    );
    const posA = topLevelPos(
      ed,
      (n) => n.type.name === "image" && n.attrs.src === "a.png",
    );
    expect(placeBlocksSideBySide(ed, posB, posA, "right")).toBe(true);

    // Agora arrasta c para o lado do container de colunas.
    const columnsPos = topLevelPos(ed, (n) => n.type.name === "blockColumns");
    const posC = topLevelPos(
      ed,
      (n) => n.type.name === "image" && n.attrs.src === "c.png",
    );
    expect(placeBlocksSideBySide(ed, posC, columnsPos, "right", 1)).toBe(
      true,
    );

    const html = ed.getHTML();
    const matches = html.match(/data-block-column=/g) ?? [];
    expect(matches.length).toBe(3);
    // As três imagens estão no MESMO container (nenhuma empilhada fora dele).
    expect((html.match(/data-block-columns/g) ?? []).length).toBe(1);
    // Todas sem tamanho fixo (preenchem a coluna).
    expect(html).not.toMatch(/<img[^>]*\bwidth=/);
  });

  it("insere a nova coluna adjacente à coluna sob o ponteiro", () => {
    const ed = makeEditor('<img src="a.png"><img src="b.png"><img src="c.png">');
    const posA = topLevelPos(
      ed,
      (n) => n.type.name === "image" && n.attrs.src === "a.png",
    );
    const posB = topLevelPos(
      ed,
      (n) => n.type.name === "image" && n.attrs.src === "b.png",
    );
    expect(placeBlocksSideBySide(ed, posB, posA, "right")).toBe(true);

    // Insere c à ESQUERDA da coluna 0 (índice 0) → ordem c, a, b.
    const columnsPos = topLevelPos(ed, (n) => n.type.name === "blockColumns");
    const posC = topLevelPos(
      ed,
      (n) => n.type.name === "image" && n.attrs.src === "c.png",
    );
    expect(placeBlocksSideBySide(ed, posC, columnsPos, "left", 0)).toBe(true);

    const html = ed.getHTML();
    expect(html.indexOf("c.png")).toBeLessThan(html.indexOf("a.png"));
    expect(html.indexOf("a.png")).toBeLessThan(html.indexOf("b.png"));
  });

  it("não pareia um bloco com ele mesmo", () => {
    const ed = makeEditor("<p>só</p>");
    const pos = topLevelPos(ed, () => true);
    expect(placeBlocksSideBySide(ed, pos, pos, "right")).toBe(false);
    expect(ed.getHTML()).not.toContain("data-block-columns");
  });

  it("nodeDOM de uma imagem retorna um container de redimensionamento", () => {
    const ed = makeEditor('<img src="a.png" width="120" height="80">');
    const pos = topLevelPos(ed, (n) => n.type.name === "image");
    const el = ed.view.nodeDOM(pos) as HTMLElement | null;
    expect(el).not.toBeNull();
    // O NodeView de redimensionamento embrulha a imagem num container com o
    // atributo `data-resize-container`; é isso que `resolveBlockDropTarget`
    // recebe e por isso a decisão horizontal precisa do retângulo VISUAL.
    expect(el!.matches("[data-resize-container]")).toBe(true);
    expect(el!.querySelector("[data-resize-wrapper] img")).not.toBeNull();
  });

  it("posAtDOM do container aponta para o bloco e o nó é draggable", () => {
    const ed = makeEditor('<img src="a.png"><img src="b.png">');
    const container = ed.view.nodeDOM(topLevelPos(ed, (n) => n.type.name === "image")) as HTMLElement;
    const pos = ed.view.posAtDOM(container, 0);
    const $pos = ed.state.doc.resolve(pos);
    // Sobe até o bloco de nível superior que contém a posição.
    let depth = $pos.depth;
    while (depth > 1) depth -= 1;
    const blockPos = $pos.before(1);
    const node = ed.state.doc.nodeAt(blockPos);
    expect(node?.type.name).toBe("image");
    expect(node?.type.spec.draggable).toBe(true);
  });
});

/** Editor com o plugin que remove colunas esvaziadas ao excluir conteúdo. */
function makeCleanupEditor(content: string): Editor {
  const editor = new Editor({
    extensions: [
      Document,
      Paragraph,
      Text,
      Image.configure({ inline: false, allowBase64: false }),
      BlockColumns,
      BlockColumn,
      BlockColumnsCleanup,
    ],
    content,
  });
  editors.push(editor);
  return editor;
}

/** Seleciona todo o conteúdo de um parágrafo dentro de uma coluna pela posição. */
function selectAllAt(ed: Editor, pos: number, size: number): void {
  ed.commands.setTextSelection({ from: pos + 1, to: pos + size - 1 });
}

describe("BlockColumnsCleanup", () => {
  it("remove a coluna (e dissolve o layout) ao apagar o texto de uma coluna", () => {
    const ed = makeCleanupEditor(
      '<div data-block-columns><div data-block-column><p>esquerda</p></div><div data-block-column><p>direita</p></div></div>',
    );
    // Apaga "esquerda": seleciona o texto e deleta.
    let textPos = -1;
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === "text" && node.text === "esquerda") textPos = pos;
      return true;
    });
    ed.commands.setTextSelection({ from: textPos, to: textPos + "esquerda".length });
    ed.chain().deleteSelection().run();

    const html = ed.getHTML();
    // A coluna esquerda foi removida; sobrou uma única coluna, então o layout
    // é dissolvido: "direita" sobe para o nível superior.
    expect(html).not.toContain("esquerda");
    expect(html).not.toContain("data-block-columns");
    expect(html).toContain("direita");
  });

  it("remove a coluna ao excluir uma imagem de um layout lado a lado", () => {
    const ed = makeCleanupEditor(
      '<div data-block-columns><div data-block-column><img src="a.png"></div><div data-block-column><img src="b.png"></div></div>',
    );
    let imgPos = -1;
    ed.state.doc.descendants((node, pos) => {
      if (imgPos === -1 && node.type.name === "image" && node.attrs.src === "a.png") {
        imgPos = pos;
      }
      return true;
    });
    ed.chain().deleteRange({ from: imgPos, to: imgPos + 1 }).run();

    const html = ed.getHTML();
    expect(html).not.toContain("a.png");
    // Dissolve o container: a imagem restante fica no nível superior.
    expect(html).not.toContain("data-block-columns");
    expect(html).toContain("b.png");
  });

  it("mantém o layout ao apagar conteúdo quando ainda restam 2+ colunas", () => {
    const ed = makeCleanupEditor(
      '<div data-block-columns><div data-block-column><p>a</p></div><div data-block-column><p>b</p></div><div data-block-column><p>c</p></div></div>',
    );
    let posB = -1;
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === "text" && node.text === "b") posB = pos;
      return true;
    });
    ed.commands.setTextSelection({ from: posB, to: posB + 1 });
    ed.chain().deleteSelection().run();

    const html = ed.getHTML();
    expect(html).not.toContain(">b<");
    // Ainda há 2 colunas (a e c): o container NÃO é dissolvido.
    expect(html).toContain("data-block-columns");
    const matches = html.match(/data-block-column=/g) ?? [];
    expect(matches.length).toBe(2);
    expect(html).toContain("a");
    expect(html).toContain("c");
  });

  it("não remove colunas em edições que não as esvaziam", () => {
    const ed = makeCleanupEditor(
      '<div data-block-columns><div data-block-column><p>a</p></div><div data-block-column><p>b</p></div></div><p>fim</p>',
    );
    // Digita no parágrafo fora das colunas.
    const endPos = topLevelPos(ed, (n) => n.type.name === "paragraph" && n.textContent === "fim");
    ed.commands.setTextSelection(endPos + 3);
    ed.commands.insertContent("X");

    const html = ed.getHTML();
    expect(html).toContain("data-block-columns");
  });

  it("remove a coluna quando sobra só parágrafo vazio após excluir a imagem", () => {
    const ed = makeCleanupEditor(
      '<div data-block-columns><div data-block-column><img src="a.png"><p></p></div><div data-block-column><p>texto</p></div></div>',
    );
    let imgPos = -1;
    ed.state.doc.descendants((node, pos) => {
      if (imgPos === -1 && node.type.name === "image") imgPos = pos;
      return true;
    });
    ed.chain().deleteRange({ from: imgPos, to: imgPos + 1 }).run();

    const html = ed.getHTML();
    expect(html).not.toContain("a.png");
    // A coluna (parágrafo vazio) foi removida e o layout dissolvido.
    expect(html).not.toContain("data-block-columns");
    expect(html).toContain("texto");
  });
});
