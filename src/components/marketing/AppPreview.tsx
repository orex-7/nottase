import { LayoutDashboard, Table2 } from "lucide-react";

/**
 * Mock estático (HTML/CSS) do Workspace: sidebar de projetos + tabela de um
 * database. Não usa screenshots — é montado com divs e os tokens de cor do tema,
 * ficando leve e consistente com o visual real do produto.
 */
const PROJECTS = [
  { name: "Pessoal", color: "#3b82f6" },
  { name: "Trabalho", color: "#22c55e" },
  { name: "Estudos", color: "#f59e0b" },
];

const ROWS = [
  { title: "Planejar sprint", status: "Em progresso" },
  { title: "Revisar metas", status: "A fazer" },
  { title: "Landing page", status: "Concluído" },
  { title: "Login Google", status: "Concluído" },
];

const STATUS_COLORS: Record<string, string> = {
  "Em progresso": "#3b82f6",
  "A fazer": "#94a3b8",
  Concluído: "#22c55e",
};

/** Prévia visual (mockup) do Workspace do app. */
export function AppPreview() {
  return (
    <div className="flex rounded-xl border bg-muted/30 p-2 shadow-2xl sm:p-3">
      {/* Sidebar de projetos */}
      <div className="hidden w-32 flex-none flex-col gap-1 border-r pr-2 sm:flex">
        <div className="mb-1 flex items-center gap-1.5">
          <span className="flex h-5 w-5 items-center justify-center rounded bg-primary/10">
            <LayoutDashboard className="h-3 w-3 text-primary" />
          </span>
          <span className="text-[11px] font-semibold">Workspace</span>
        </div>
        {PROJECTS.map((project) => (
          <div
            key={project.name}
            className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[10px] text-muted-foreground"
          >
            <span
              className="h-2 w-2 flex-none rounded-full"
              style={{ backgroundColor: project.color }}
            />
            <span className="truncate">{project.name}</span>
          </div>
        ))}
      </div>

      {/* Tabela de um database */}
      <div className="min-w-0 flex-1 rounded-lg border bg-card">
        <div className="flex items-center gap-1.5 border-b px-2 py-1.5">
          <Table2 className="h-3.5 w-3.5 flex-none text-muted-foreground" />
          <span className="truncate text-[11px] font-semibold">Tarefas</span>
        </div>
        <div className="divide-y">
          {ROWS.map((row) => (
            <div
              key={row.title}
              className="flex items-center justify-between gap-2 px-2 py-1.5"
            >
              <span className="truncate text-[10px] text-foreground">
                {row.title}
              </span>
              <span
                className="flex-none rounded-full px-1.5 py-0.5 text-[9px] font-medium text-white"
                style={{ backgroundColor: STATUS_COLORS[row.status] }}
              >
                {row.status}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
