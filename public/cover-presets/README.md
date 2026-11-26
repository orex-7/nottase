# Presets de capa

Imagens preset de capa de página do app, servidas em `/cover-presets/`.

## Arquivos esperados

Coloque os arquivos `.jpg` aqui com os nomes referenciados por `COVER_PRESETS`
em [`src/lib/cover-presets.ts`](../../src/lib/cover-presets.ts):

| Arquivo | Tema |
| --- | --- |
| `01.jpg` | Montanhas ao amanhecer |
| `02.jpg` | Praia tropical |
| `03.jpg` | Floresta com neblina |
| `04.jpg` | Céu estrelado |
| `05.jpg` | Cidade à noite |
| `06.jpg` | Campo de flores |
| `07.jpg` | Deserto ao pôr do sol |
| `08.jpg` | Ondas do oceano |
| `09.jpg` | Aurora boreal |
| `10.jpg` | Degradê abstrato |
| `11.jpg` | Papel texturizado |
| `12.jpg` | Geometria minimalista |

Ao adicionar ou renomear presets, atualize a lista em `src/lib/cover-presets.ts`
mantendo `id`, `url` e `label` em sincronia com os nomes abaixo.

## Diretrizes

- **Proporção**: ~16:9 ou 3:2 (ex.: 1200×800) — a capa é recortada com
  `object-cover`.
- **Tamanho**: ≤ 300 KB por arquivo (as imagens são empacotadas no build web e
  no app desktop).
- **Licença**: use apenas imagens com licença livre para redistribuição
  (ex.: domínio público / CC0), já que ficam versionadas no repositório.

Enquanto os arquivos não existirem, a aba "Galeria" do popover "Trocar imagem"
exibe os cards sem imagem (a UI esconde os itens que falham ao carregar).
