/**
 * Imagens preset de capa de página (estilo Notion), exibidas no popover
 * "Trocar imagem" do item.
 *
 * Os arquivos `.jpg` correspondentes precisam existir em
 * `public/cover-presets/` com o nome do `id` (ex.: `public/cover-presets/01.jpg`
 * para `id: "01"`) e ficam disponíveis em `/cover-presets/01.jpg`. Proporção
 * recomendada ~3:2 (ex.: 1200×800) e tamanho ≤ 300 KB por arquivo.
 *
 * Enquanto os arquivos não existirem, a UI tolera a ausência escondendo o card
 * com `onError` na thumbnail.
 */
export const COVER_PRESETS: { id: string; url: string; label: string }[] = [
  { id: "01", url: "/cover-presets/01.jpg", label: "Montanhas ao amanhecer" },
  { id: "02", url: "/cover-presets/02.jpg", label: "Praia tropical" },
  { id: "03", url: "/cover-presets/03.jpg", label: "Floresta com neblina" },
  { id: "04", url: "/cover-presets/04.jpg", label: "Céu estrelado" },
  { id: "05", url: "/cover-presets/05.jpg", label: "Cidade à noite" },
  { id: "06", url: "/cover-presets/06.jpg", label: "Campo de flores" },
  { id: "07", url: "/cover-presets/07.jpg", label: "Deserto ao pôr do sol" },
  { id: "08", url: "/cover-presets/08.jpg", label: "Ondas do oceano" },
  { id: "09", url: "/cover-presets/09.jpg", label: "Aurora boreal" },
  { id: "10", url: "/cover-presets/10.jpg", label: "Degradê abstrato" },
  { id: "11", url: "/cover-presets/11.jpg", label: "Papel texturizado" },
  { id: "12", url: "/cover-presets/12.jpg", label: "Geometria minimalista" },
];
