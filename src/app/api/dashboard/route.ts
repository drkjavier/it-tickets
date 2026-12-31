import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getAuthUser } from "@/lib/auth";
import { unauthorizedResponse } from "@/lib/auth/middleware";
import type { ApiResponse, TicketStatus } from "@/types";

export async function GET() {
  try {
    const user = await getAuthUser();

    if (!user) {
      return unauthorizedResponse();
    }

    // Agregación acotada de la rama ADMIN: no se cargan filas de tickets.
    async function loadAdminStats() {
      // Sin filtro assignedToId: la ruta de estado no exige asignación para
      // llegar a REJECTED, así que un rechazo sin asignado debe contar.
      const rejectedGroups = await prisma.ticket.groupBy({
        by: ["assignedToId"],
        where: { status: "REJECTED" },
        _count: { _all: true },
      });

      const assigneeIds = rejectedGroups
        .map((group) => group.assignedToId)
        .filter((id): id is string => id !== null);
      const assignees =
        assigneeIds.length > 0
          ? await prisma.user.findMany({
              where: { id: { in: assigneeIds } },
              select: { id: true, name: true },
            })
          : [];
      const namesById = new Map(assignees.map((assignee) => [assignee.id, assignee.name]));

      const ratingStats = await prisma.ticket.aggregate({
        where: { rating: { not: null } },
        _avg: { rating: true },
        _count: { _all: true },
      });
      const avgRating = ratingStats._avg.rating;

      return {
        rejectedByUser: rejectedGroups.map((group) => ({
          // assignedToId null => "Sin asignar"; usuario no encontrado (borrado
          // en cascada/dato huérfano) => "Desconocido" para no exponer el id.
          name:
            group.assignedToId === null
              ? "Sin asignar"
              : namesById.get(group.assignedToId) ?? "Desconocido",
          count: group._count._all,
        })),
        avgRating: avgRating !== null ? Math.round(avgRating * 10) / 10 : 0,
        totalRatings: ratingStats._count._all,
      };
    }

    // Las tres ramas se lanzan a la vez: ninguna espera a la anterior.
    const ownTicketsPromise = prisma.ticket.groupBy({
      by: ["status"],
      where: { createdById: user.id },
      _count: { _all: true },
    });
    // Consumo temprano del rechazo: si una rama posterior lanza antes del
    // await posterior, evita un unhandledRejection.
    ownTicketsPromise.catch(() => {});
    const assignedTicketsPromise =
      user.role === "ADMIN" || user.role === "IT"
        ? prisma.ticket.groupBy({
            by: ["status"],
            where: { assignedToId: user.id },
            _count: { _all: true },
          })
        : null;
    assignedTicketsPromise?.catch(() => {});
    const adminStatsPromise =
      user.role === "ADMIN" ? loadAdminStats() : null;
    // Cualquier rechazo se consume aquí y se relanza en el await posterior,
    // evitando unhandledRejection si el flujo falla antes de ese punto.
    adminStatsPromise?.catch(() => {});

    const userTicketsByStatus = await ownTicketsPromise;

    const ticketsByStatus: Record<TicketStatus, number> = {
      CREATED: 0,
      EN_COURSE: 0,
      IN_REVIEW: 0,
      REJECTED: 0,
      TERMINATED: 0,
    };

    let totalMyTickets = 0;
    userTicketsByStatus.forEach((group) => {
      ticketsByStatus[group.status as TicketStatus] = group._count._all;
      totalMyTickets += group._count._all;
    });

    const baseStats: {
      totalMyTickets: number;
      ticketsByStatus: Record<TicketStatus, number>;
      assignedTickets?: {
        total: number;
        byStatus: Record<TicketStatus, number>;
      };
      adminStats?: {
        rejectedByUser: { name: string; count: number }[];
        avgRating: number;
        totalRatings: number;
      };
    } = {
      totalMyTickets,
      ticketsByStatus,
    };

    if (assignedTicketsPromise) {
      const assignedTicketsByStatus = await assignedTicketsPromise;

      const assignedByStatus: Record<TicketStatus, number> = {
        CREATED: 0,
        EN_COURSE: 0,
        IN_REVIEW: 0,
        REJECTED: 0,
        TERMINATED: 0,
      };

      let totalAssignedTickets = 0;
      assignedTicketsByStatus.forEach((group) => {
        if (group.status in assignedByStatus) {
          assignedByStatus[group.status as TicketStatus] = group._count._all;
        }
        totalAssignedTickets += group._count._all;
      });

      baseStats.assignedTickets = {
        total: totalAssignedTickets,
        byStatus: assignedByStatus,
      };
    }

    if (adminStatsPromise) {
      baseStats.adminStats = await adminStatsPromise;
    }

    return NextResponse.json<ApiResponse>({
      success: true,
      data: baseStats,
    });
  } catch (error) {
    return NextResponse.json<ApiResponse>(
      { success: false, error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
