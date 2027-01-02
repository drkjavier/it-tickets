"use client";

import { useEffect, useState } from "react";
import { Badge, PageLoader } from "@/components/ui";
import type { ApiResponse, Priority, TicketStatus } from "@/types";

const STATUS_LABELS: Record<TicketStatus, string> = {
  CREATED: "Creado",
  EN_COURSE: "En curso",
  IN_REVIEW: "En revisión",
  REJECTED: "Rechazado",
  TERMINATED: "Terminado",
};

/** Color sólido de la barra de cada estado. */
const STATUS_BAR_COLORS: Record<TicketStatus, string> = {
  CREATED: "bg-blue-500",
  EN_COURSE: "bg-amber-500",
  IN_REVIEW: "bg-purple-500",
  REJECTED: "bg-red-500",
  TERMINATED: "bg-green-500",
};

const ZERO_TOTALS = {
  totalAssigned: 0,
  inProgress: 0,
  inReview: 0,
  completed: 0,
  active: 0,
};

interface Technician {
  id: string;
  name: string;
  email: string;
  role: string;
  byStatus: Record<TicketStatus, number>;
}

interface PreviewTicket {
  id: string;
  code: string;
  title: string;
  priority: Priority;
}

interface TechnicianPreview {
  technicianId: string;
  total: number;
  tickets: PreviewTicket[];
}

interface ItStats {
  technicians: Technician[];
  totals: typeof ZERO_TOTALS;
  previews?: TechnicianPreview[];
}

export default function AdminDashboardPage() {
  const [stats, setStats] = useState<ItStats | null>(null);
  const [previews, setPreviews] = useState<
    Record<string, TechnicianPreview> | null
  >(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isForbidden, setIsForbidden] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [filter, setFilter] = useState<"all" | TicketStatus>("all");

  useEffect(() => {
    fetch("/api/dashboard/it")
      .then((res) => {
        // 403: la API ya rechazó a quien no es administrador; no hay cifras.
        if (res.status === 403) {
          setIsForbidden(true);
          return null;
        }
        // Cualquier otro status no-2xx (401 de sesión caducada, 500…):
        // decirlo, no intentar leer un cuerpo que puede no existir.
        if (!res.ok) {
          setLoadError(true);
          return null;
        }
        return res.json() as Promise<ApiResponse<ItStats>>;
      })
      .then((data) => {
        if (data?.success && data.data) {
          setStats(data.data);
        } else if (data) {
          // Respuesta sin cifras (500 u otra): decirlo, no pintar ceros.
          setLoadError(true);
        }
      })
      .catch(() => {
        // Sin conexión la página no puede prometer ceros.
        setLoadError(true);
      })
      .finally(() => setIsLoading(false));
  }, []);

  // Al elegir un estado, el servidor manda solo los 5 primeros tickets de
  // cada técnico; el total de cada tarjeta sale de la agregación.
  useEffect(() => {
    if (filter === "all") {
      setPreviews(null);
      return;
    }

    let cancelled = false;
    fetch(`/api/dashboard/it?status=${filter}`)
      .then((res) => res.json())
      .then((data: ApiResponse<ItStats>) => {
        if (cancelled) return;
        if (data.success && data.data?.previews) {
          setPreviews(
            Object.fromEntries(
              data.data.previews.map((preview) => [
                preview.technicianId,
                preview,
              ])
            )
          );
        } else {
          setPreviews(null);
        }
      })
      .catch(() => {
        if (!cancelled) setPreviews(null);
      });

    return () => {
      cancelled = true;
    };
  }, [filter]);

  if (isLoading) {
    return <PageLoader />;
  }

  // Un fallo de carga no puede prometer cifras: ni ceros ni vacío.
  const failure = isForbidden
    ? "No tienes permisos para ver este panel"
    : loadError
      ? "No se pudieron cargar las estadísticas del equipo IT."
      : null;

  if (failure) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Dashboard IT</h1>
          <p className="text-muted-foreground mt-1">
            Estadísticas y rendimiento del equipo IT
          </p>
        </div>
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      </div>
    );
  }

  const technicians = stats?.technicians ?? [];
  const totals = stats?.totals ?? ZERO_TOTALS;

  const totalOf = (technician: Technician) =>
    Object.values(technician.byStatus).reduce((sum, count) => sum + count, 0);

  // Lo que cada tarjeta muestra: su total, o el conteo del filtro activo.
  const countOf = (technician: Technician) =>
    filter === "all"
      ? totalOf(technician)
      : (technician.byStatus[filter] ?? 0);

  // Tarjetas de mayor a menor carga según el número visible en cada una.
  const orderedTechnicians = [...technicians].sort(
    (a, b) => countOf(b) - countOf(a)
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Dashboard IT</h1>
        <p className="text-muted-foreground mt-1">
          Estadísticas y rendimiento del equipo IT
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <div className="bg-gradient-to-br from-blue-500 to-blue-600 rounded-xl p-4 text-white shadow-lg">
          <p className="text-sm opacity-80">Total Asignados</p>
          <p className="text-3xl font-bold mt-1">{totals.totalAssigned}</p>
        </div>
        <div className="bg-gradient-to-br from-amber-500 to-orange-500 rounded-xl p-4 text-white shadow-lg">
          <p className="text-sm opacity-80">En Progreso</p>
          <p className="text-3xl font-bold mt-1">{totals.inProgress}</p>
        </div>
        <div className="bg-gradient-to-br from-purple-500 to-purple-600 rounded-xl p-4 text-white shadow-lg">
          <p className="text-sm opacity-80">En Revisión</p>
          <p className="text-3xl font-bold mt-1">{totals.inReview}</p>
        </div>
        <div className="bg-gradient-to-br from-emerald-500 to-green-600 rounded-xl p-4 text-white shadow-lg">
          <p className="text-sm opacity-80">Completados</p>
          <p className="text-3xl font-bold mt-1">{totals.completed}</p>
        </div>
        <div className="bg-gradient-to-br from-cyan-500 to-blue-600 rounded-xl p-4 text-white shadow-lg">
          <p className="text-sm opacity-80">Activos</p>
          <p className="text-3xl font-bold mt-1">{totals.active}</p>
        </div>
      </div>

      <div className="flex gap-2 flex-wrap">
        <button
          onClick={() => setFilter("all")}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${
            filter === "all"
              ? "bg-primary text-primary-foreground shadow-lg"
              : "bg-secondary text-secondary-foreground hover:bg-secondary/80"
          }`}
        >
          Todos
        </button>
        {Object.entries(STATUS_LABELS).map(([status, label]) => (
          <button
            key={status}
            onClick={() => setFilter(status as TicketStatus)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${
              filter === status
                ? "bg-primary text-primary-foreground shadow-lg"
                : "bg-secondary text-secondary-foreground hover:bg-secondary/80"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {orderedTechnicians.map((user) => {
          const total = totalOf(user);
          const count = countOf(user);
          const preview = previews?.[user.id];

          return (
            <div
              key={user.id}
              data-testid="technician-card"
              className="bg-card rounded-xl border border-border shadow-sm overflow-hidden"
            >
              <div className="p-4 border-b border-border">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-full bg-gradient-to-br from-primary to-primary/60 flex items-center justify-center text-primary-foreground font-bold text-lg">
                    {user.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-foreground truncate">
                      {user.name}
                    </p>
                    <p className="text-sm text-muted-foreground truncate">
                      {user.email}
                    </p>
                  </div>
                  <Badge
                    variant={
                      user.role === "ADMIN" ? "info" : "default"
                    }
                  >
                    {user.role === "ADMIN" ? "Admin" : "IT"}
                  </Badge>
                </div>
              </div>

              <div className="p-4 space-y-3">
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">
                    Tickets {filter === "all" ? "totales" : filter.toLowerCase()}
                  </span>
                  <span className="text-2xl font-bold text-foreground">
                    {count}
                  </span>
                </div>

                {filter === "all" && (
                  <ul className="space-y-2">
                    {Object.entries(STATUS_LABELS).map(([status, label]) => {
                      const statusCount = user.byStatus[status as TicketStatus] ?? 0;
                      return (
                        <li key={status} className="flex items-center gap-2">
                          <span className="text-xs font-medium text-foreground">
                            {label}
                          </span>
                          <div className="flex-1 h-2 bg-secondary rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${STATUS_BAR_COLORS[status as TicketStatus]}`}
                              style={{
                                width: `${(statusCount / Math.max(total, 1)) * 100}%`,
                              }}
                            />
                          </div>
                          <span className="text-xs font-medium text-muted-foreground w-6 text-right">
                            {statusCount}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {filter !== "all" && count > 0 && preview && (
                  <div className="space-y-2">
                    {preview.tickets.map((ticket) => (
                      <div
                        key={ticket.id}
                        className="flex items-center gap-2 p-2 bg-secondary/30 rounded-lg"
                      >
                        <span className="font-mono text-xs text-primary">
                          {ticket.code}
                        </span>
                        <span className="flex-1 text-sm text-foreground truncate">
                          {ticket.title}
                        </span>
                        <Badge
                          variant={
                            ticket.priority === "CRITICAL"
                              ? "danger"
                              : ticket.priority === "HIGH"
                                ? "warning"
                                : "default"
                          }
                          className="text-xs"
                        >
                          {ticket.priority === "CRITICAL"
                            ? "🔴"
                            : ticket.priority === "HIGH"
                              ? "🟠"
                              : "🟡"}
                        </Badge>
                      </div>
                    ))}
                    {preview.total > 5 && (
                      <p className="text-xs text-muted-foreground text-center">
                        +{preview.total - 5} más
                      </p>
                    )}
                  </div>
                )}

                {count === 0 && (
                  <div className="text-center py-4">
                    <p className="text-sm text-muted-foreground">
                      Sin tickets{" "}
                      {filter !== "all" ? STATUS_LABELS[filter].toLowerCase() : ""}
                    </p>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {technicians.length === 0 && (
        <div className="bg-card rounded-xl border border-border p-8 text-center">
          <p className="text-muted-foreground">No hay usuarios IT registrados</p>
        </div>
      )}
    </div>
  );
}
