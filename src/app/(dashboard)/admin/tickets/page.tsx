"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Badge, Modal, PageLoader, Select } from "@/components/ui";
import type {
  ApiResponse,
  TicketSummary,
  TicketSummaryPage,
  TicketWithRelations,
} from "@/types";

const STATUS_LABELS: Record<TicketSummary["status"], string> = {
  CREATED: "Creado",
  EN_COURSE: "En curso",
  IN_REVIEW: "En revisión",
  REJECTED: "Rechazado",
  TERMINATED: "Terminado",
};

const PRIORITY_LABELS: Record<TicketSummary["priority"], string> = {
  LOW: "Baja",
  MEDIUM: "Media",
  HIGH: "Alta",
  CRITICAL: "Crítica",
};

interface User {
  id: string;
  name: string;
  email: string;
  role: string;
}

/** Descripción del ticket abierto: solo llega al abrir la tarjeta. */
interface DetailState {
  id: string;
  status: "loading" | "ready" | "error";
  description: string;
}

export default function AdminTicketsPage() {
  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<TicketSummary | null>(
    null
  );
  const [detail, setDetail] = useState<DetailState | null>(null);
  const [assigneeId, setAssigneeId] = useState("");
  const [isAssigning, setIsAssigning] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  // Cada carga de página 1 incrementa la versión; las respuestas con versión
  // anterior se descartan para evitar carreras.
  const versionRef = useRef(0);

  const load = useCallback(async (targetPage: number, append: boolean) => {
    const params = new URLSearchParams({
      unassigned: "true",
      summary: "true",
      page: String(targetPage),
    });

    const controller = new AbortController();
    const version = append ? versionRef.current : ++versionRef.current;
    if (!append) abortRef.current?.abort();
    abortRef.current = controller;

    if (append) setIsLoadingMore(true);
    else setIsLoading(true);
    setLoadError(null);

    try {
      const res = await fetch(`/api/tickets?${params}`, {
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as TicketSummaryPage;
      const nextTickets = data.data;
      if (!data.success || !Array.isArray(nextTickets)) return;
      if (version !== versionRef.current) return;
      // "Cargar más" acumula; la primera carga reemplaza.
      setTickets((prev) => (append ? [...prev, ...nextTickets] : nextTickets));
      setTotal(data.total);
      setPage(data.page);
      setPageSize(data.pageSize);
      setTotalPages(data.totalPages);
    } catch {
      if (!controller.signal.aborted)
        setLoadError("No se pudieron cargar los tickets sin asignar.");
    } finally {
      if (version === versionRef.current) {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    }
  }, []);

  const loadUsers = useCallback(async () => {
    try {
      const res = await fetch("/api/users");
      const data = (await res.json()) as ApiResponse<User[]>;
      if (data.success && data.data) {
        setUsers(data.data.filter((u) => u.role === "IT" || u.role === "ADMIN"));
      }
    } catch {
      // Sin técnicos disponibles el selector queda vacío; la cola sigue sirviendo.
    }
  }, []);

  useEffect(() => {
    void load(1, false);
    void loadUsers();
  }, [load, loadUsers]);

  const handleLoadMore = () => {
    if (isLoadingMore) return;
    void load(page + 1, true);
  };

  /** Abre el modal y trae la descripción completa en ese momento. */
  const openTicket = useCallback((ticket: TicketSummary) => {
    setSelectedTicket(ticket);
    setAssigneeId("");
    setDetail({ id: ticket.id, status: "loading", description: "" });

    void (async () => {
      try {
        const res = await fetch(`/api/tickets/${ticket.id}`);
        const data = (await res.json()) as ApiResponse<TicketWithRelations>;
        if (!res.ok || !data.success || !data.data) throw new Error("detail");
        const description = data.data.description;
        // Solo pinta si sigue abierto el mismo ticket (no una respuesta vieja).
        setDetail((prev) =>
          prev?.id === ticket.id
            ? { id: ticket.id, status: "ready", description }
            : prev
        );
      } catch {
        setDetail((prev) =>
          prev?.id === ticket.id ? { ...prev, status: "error" } : prev
        );
      }
    })();
  }, []);

  const handleAssign = async () => {
    if (!selectedTicket || !assigneeId) return;

    setIsAssigning(true);
    try {
      const response = await fetch(`/api/tickets/${selectedTicket.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assignedToId: assigneeId }),
      });

      const data = (await response.json()) as ApiResponse;
      if (data.success) {
        // El ticket deja de estar pendiente: sale de la cola y baja el total.
        const nextTotal = Math.max(total - 1, 0);
        setTickets((prev) => prev.filter((t) => t.id !== selectedTicket.id));
        setTotal(nextTotal);
        setTotalPages(Math.ceil(nextTotal / pageSize));
        setSelectedTicket(null);
        setAssigneeId("");
      }
    } finally {
      setIsAssigning(false);
    }
  };

  const itUsers = users.filter((u) => u.role === "IT");

  if (isLoading) {
    return <PageLoader />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Tickets Sin Asignar</h1>
        <p className="text-muted-foreground mt-1">
          {total} ticket{total !== 1 ? "s" : ""} pendiente
          {total !== 1 ? "s" : ""} de asignar
        </p>
      </div>

      {loadError && tickets.length === 0 ? (
        <div className="bg-card rounded-xl border border-border p-8 text-center">
          <p className="text-sm text-destructive" role="alert">
            {loadError}
          </p>
          <Button
            variant="outline"
            className="mt-4"
            onClick={() => void load(1, false)}
          >
            Reintentar
          </Button>
        </div>
      ) : tickets.length === 0 ? (
        <div className="bg-card rounded-xl border border-border p-8 text-center">
          <div className="w-16 h-16 rounded-full bg-green-500/10 mx-auto mb-4 flex items-center justify-center">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-green-500">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
              <path d="m9 11 3 3L22 4" />
            </svg>
          </div>
          <h3 className="text-lg font-semibold text-foreground mb-2">¡Todo asignado!</h3>
          <p className="text-muted-foreground">No hay tickets pendientes de asignar.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {loadError && (
            <p className="text-sm text-destructive" role="alert">
              {loadError}
            </p>
          )}
          {tickets.map((ticket) => (
            <div
              key={ticket.id}
              className="bg-card border border-border rounded-xl p-4 hover:border-primary/50 transition-colors"
            >
              <div className="flex justify-between items-start mb-3">
                <div className="flex items-center gap-3">
                  <span className="font-mono font-bold text-sm px-2 py-1 rounded-md bg-primary/10 text-primary">
                    {ticket.code}
                  </span>
                  <Badge
                    variant={
                      ticket.priority === "CRITICAL"
                        ? "danger"
                        : ticket.priority === "HIGH"
                          ? "warning"
                          : "default"
                    }
                  >
                    {PRIORITY_LABELS[ticket.priority]}
                  </Badge>
                  <Badge variant="info">{STATUS_LABELS[ticket.status]}</Badge>
                </div>
                <Button size="sm" onClick={() => openTicket(ticket)}>
                  Asignar
                </Button>
              </div>
              <h3 className="font-semibold text-foreground mb-2">{ticket.title}</h3>
              <div className="flex items-center gap-4 text-sm text-muted-foreground">
                <div className="flex items-center gap-1.5">
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
                  </svg>
                  <span>{ticket.project.name}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="8" r="5" />
                    <path d="M20 21a8 8 0 0 0-16 0" />
                  </svg>
                  <span>{ticket.createdBy?.name ?? "—"}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect width="18" height="18" x="3" y="4" rx="2" ry="2" />
                    <line x1="16" x2="16" y1="2" y2="6" />
                    <line x1="8" x2="8" y1="2" y2="6" />
                    <line x1="3" x2="21" y1="10" y2="10" />
                  </svg>
                  <span>{new Date(ticket.createdAt).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" })}</span>
                </div>
              </div>
            </div>
          ))}

          {page < totalPages && (
            <div className="flex justify-center pt-2">
              <Button
                variant="outline"
                onClick={handleLoadMore}
                isLoading={isLoadingMore}
              >
                Cargar más
              </Button>
            </div>
          )}
        </div>
      )}

      <Modal
        isOpen={!!selectedTicket}
        onClose={() => {
          setSelectedTicket(null);
          setAssigneeId("");
        }}
        title="Asignar Ticket"
        size="xl"
      >
        {selectedTicket && (
          <div className="space-y-4">
            <div className="p-4 bg-gradient-to-r from-primary/5 to-primary/10 rounded-xl border border-primary/20">
              <div className="flex items-center gap-2 mb-2">
                <span className="font-mono font-bold text-sm px-2 py-0.5 rounded-md bg-primary/20 text-primary">
                  {selectedTicket.code}
                </span>
                <Badge
                  variant={
                    selectedTicket.priority === "CRITICAL"
                      ? "danger"
                      : selectedTicket.priority === "HIGH"
                        ? "warning"
                        : "default"
                  }
                >
                  {PRIORITY_LABELS[selectedTicket.priority]}
                </Badge>
                <Badge variant="info">{STATUS_LABELS[selectedTicket.status]}</Badge>
              </div>
              <h3 className="font-semibold text-foreground text-lg mb-2">{selectedTicket.title}</h3>
              <p className="text-sm text-muted-foreground mb-3">{selectedTicket.project.name}</p>

              {detail?.status === "loading" && (
                <p className="text-sm text-muted-foreground">Cargando descripción…</p>
              )}
              {detail?.status === "error" && (
                <div className="text-sm">
                  <p className="text-destructive" role="alert">
                    No se pudo cargar la descripción del ticket.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    onClick={() => openTicket(selectedTicket)}
                  >
                    Reintentar
                  </Button>
                </div>
              )}
              {detail?.status === "ready" && (
                <div
                  className="prose prose-sm max-w-none p-3 bg-card/50 rounded-lg text-sm"
                  dangerouslySetInnerHTML={{ __html: detail.description }}
                />
              )}
            </div>

            <Select
              label="Asignar a"
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              options={[
                { value: "", label: "Selecciona un usuario..." },
                ...itUsers.map((u) => ({
                  value: u.id,
                  label: `${u.name} (${u.email})`,
                })),
              ]}
            />

            <div className="flex gap-3 justify-end pt-2">
              <Button variant="ghost" onClick={() => { setSelectedTicket(null); setAssigneeId(""); }}>
                Cancelar
              </Button>
              <Button onClick={handleAssign} isLoading={isAssigning} disabled={!assigneeId}>
                Asignar
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
