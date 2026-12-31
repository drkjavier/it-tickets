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

    const userTicketsByStatus = await prisma.ticket.groupBy({
      by: ["status"],
      where: { createdById: user.id },
      _count: { _all: true },
    });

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

    if (user.role === "ADMIN" || user.role === "IT") {
      const assignedTicketsByStatus = await prisma.ticket.groupBy({
        by: ["status"],
        where: { assignedToId: user.id },
        _count: { _all: true },
      });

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

    if (user.role === "ADMIN") {
      const allTickets = await prisma.ticket.findMany({
        select: {
          status: true,
          assignedToId: true,
          assignedTo: { select: { name: true } },
          rating: true,
        },
      });

      const rejectedByUser: Record<string, { name: string; count: number }> = {};
      const ratings: number[] = [];

      allTickets.forEach((ticket) => {
        if (ticket.status === "REJECTED" && ticket.assignedTo) {
          const name = ticket.assignedTo.name;
          if (!rejectedByUser[name]) {
            rejectedByUser[name] = { name, count: 0 };
          }
          rejectedByUser[name].count++;
        }

        if (ticket.rating) {
          ratings.push(ticket.rating);
        }
      });

      const avgRating =
        ratings.length > 0
          ? ratings.reduce((a, b) => a + b, 0) / ratings.length
          : 0;

      baseStats.adminStats = {
        rejectedByUser: Object.values(rejectedByUser),
        avgRating: Math.round(avgRating * 10) / 10,
        totalRatings: ratings.length,
      };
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
