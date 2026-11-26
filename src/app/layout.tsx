import type { Metadata } from "next";
import { Inter } from "next/font/google";

import "./globals.css";

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Nottase",
  description:
    "Workspace estilo Notion: organize projetos em databases e veja os dados como tabela, kanban ou gráfico.",
  // Ícone da aba do navegador (arquivo em `public/`).
  icons: {
    icon: "/icone.png",
    shortcut: "/icone.png",
    apple: "/icone.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR" className="dark">
      <body className={`${inter.className} antialiased`}>{children}</body>
    </html>
  );
}
