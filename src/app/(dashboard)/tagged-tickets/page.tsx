"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button, PageLoader } from "@/components/ui";
import { TicketList } from "@/components/dashboard/TicketList";
import type { TicketStatus, TicketSummary, TicketSummaryPage } from "@/types";

type StatusFilter = TicketStatus | "ALL";

export default function TaggedTicketsPage() {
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
        filter: "tagged",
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
          setLoadError("No se pudieron cargar tus tickets tagueados.");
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
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Tickets Tagueados</h1>
          <p className="text-muted-foreground mt-1">
            Tickets donde has sido mencionado
          </p>
        </div>
        <Link href="/tickets/new">
          <Button className="gap-2">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12h14" />
              <path d="M12 5v14" />
            </svg>
            Crear Ticket
          </Button>
        </Link>
      </div>

      {isLoading ? (
        <PageLoader />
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
