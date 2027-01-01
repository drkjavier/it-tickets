"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { TicketList } from "@/components/dashboard/TicketList";
import type { TicketStatus, TicketSummary, TicketSummaryPage } from "@/types";

type StatusFilter = TicketStatus | "ALL";

export default function AssignmentsPage() {
  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const [status, setStatus] = useState<StatusFilter>("ALL");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [statusCounts, setStatusCounts] =
    useState<Record<TicketStatus, number> | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  // Cada carga de página 1 (cambio de pestaña) incrementa la versión; las
  // respuestas con versión anterior se descartan para evitar carreras.
  const versionRef = useRef(0);

  const load = useCallback(
    async (targetPage: number, targetStatus: StatusFilter, append: boolean) => {
      const params = new URLSearchParams({
        filter: "my-assignments",
        summary: "true",
        page: String(targetPage),
      });
      if (targetStatus !== "ALL") params.set("status", targetStatus);

      const controller = new AbortController();
      const version = append ? versionRef.current : ++versionRef.current;
      // Cambiar de pestaña cancela la petición anterior en curso.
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
        // Respuesta obsoleta (el filtro cambió): no tocar el estado.
        if (version !== versionRef.current) return;
        // "Cargar más" acumula; cambiar de pestaña reemplaza por la página 1.
        setTickets((prev) => (append ? [...prev, ...nextTickets] : nextTickets));
        setPage(data.page);
        setTotalPages(data.totalPages);
        setStatusCounts(data.statusCounts);
      } catch {
        if (!controller.signal.aborted)
          setLoadError("No se pudieron cargar tus asignaciones.");
      } finally {
        if (version === versionRef.current) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    void load(1, "ALL", false);
  }, [load]);

  const handleStatusChange = (next: StatusFilter) => {
    setStatus(next);
    void load(1, next, false);
  };

  const handleLoadMore = () => {
    if (isLoadingMore) return;
    void load(page + 1, status, true);
  };

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">Mis Asignaciones</h1>

      {isLoading ? (
        <div className="flex items-center justify-center h-64">
          <p className="text-gray-500">Cargando...</p>
        </div>
      ) : loadError && tickets.length === 0 ? (
        <p className="text-sm text-destructive" role="alert">
          {loadError}
        </p>
      ) : (
        <div className="space-y-6">
          {loadError && (
            <p className="text-sm text-destructive" role="alert">
              {loadError}
            </p>
          )}
          <TicketList
            tickets={tickets}
            showAssignment
            status={status}
            onStatusChange={handleStatusChange}
            statusCounts={statusCounts ?? undefined}
            hasMore={page < totalPages}
            isLoadingMore={isLoadingMore}
            onLoadMore={handleLoadMore}
          />
        </div>
      )}
    </div>
  );
}
