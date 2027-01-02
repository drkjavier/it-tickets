import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getAuthUser } from "@/lib/auth";
import { forbiddenResponse, unauthorizedResponse } from "@/lib/auth/middleware";
import type { ApiResponse, TicketStatus } from "@/types";

/** Estado inicial de un técnico sin tickets en un estado concreto. */
const ZERO_BY_STATUS: Record<TicketStatus, number> = {
  CREATED: 0,
  EN_COURSE: 0,
  IN_REVIEW: 0,
  REJECTED: 0,
  TERMINATED: 0,
};

export async function GET(request: NextRequest) {
  try {
    const user = await getAuthUser();

    if (!user) {
      return unauthorizedResponse();
    }

    if (user.role !== "ADMIN") {
      return forbiddenResponse();
    }

    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");

    // Allowlist de estados: un valor inválido respondería 500 desde Prisma.
    if (status && !(Object.keys(ZERO_BY_STATUS) as string[]).includes(status)) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: "Estado no válido" },
        { status: 400 }
      );
    }

    const technicians = await prisma.user.findMany({
      where: { role: { in: ["IT", "ADMIN"] } },
      select: { id: true, name: true, email: true, role: true },
    });

    // Agregación única: tickets por técnico y por estado, sin filas de tickets.
    // El `where` acota a técnicos existentes: los tickets sin asignar nunca
    // aparecen aquí. `totals.active` suma solo lo de estos grupos y, más abajo,
    // solo los sin asignar; cada ticket cuenta una sola vez. Si cambia este
    // filtro, revisa también el `count` de "Sin asignar" para no duplicar.
    const groups = await prisma.ticket.groupBy({
      by: ["assignedToId", "status"],
      where: { assignedToId: { in: technicians.map((t) => t.id) } },
      _count: { _all: true },
    });

    const countsByTechnician = new Map<string, Record<TicketStatus, number>>();
    for (const group of groups) {
      if (!group.assignedToId) continue;
      const byStatus =
        countsByTechnician.get(group.assignedToId) ?? { ...ZERO_BY_STATUS };
      byStatus[group.status as TicketStatus] = group._count._all;
      countsByTechnician.set(group.assignedToId, byStatus);
    }

    // Las 5 cifras de las tarjetas del dashboard, salidas de los mismos grupos.
    const totals = {
      totalAssigned: 0,
      inProgress: 0,
      inReview: 0,
      completed: 0,
      active: 0,
    };
    for (const technician of technicians) {
      const byStatus = countsByTechnician.get(technician.id);
      if (!byStatus) continue;
      for (const ticketStatus of Object.keys(byStatus) as TicketStatus[]) {
        const count = byStatus[ticketStatus];
        totals.totalAssigned += count;
        if (ticketStatus === "EN_COURSE") totals.inProgress += count;
        if (ticketStatus === "IN_REVIEW") totals.inReview += count;
        if (ticketStatus === "TERMINATED") totals.completed += count;
        if (ticketStatus !== "TERMINATED") totals.active += count;
      }
    }

    // Sin asignar: complemento de los grupos de arriba (que excluyen los sin
    // asignar) para que Activos incluya también lo que no tiene técnico.
    totals.active += await prisma.ticket.count({
      where: { assignedToId: null, status: { not: "TERMINATED" } },
    });

    // Vista previa al elegir estado: solo los 5 primeros tickets de cada
    // técnico; el total sale de la agregación, no de estas filas.
    // Una única consulta para todos los técnicos (sin N+1); el top 5 por
    // técnico se parte en el servidor conservando el orden global.
    const previews = status
      ? await (async () => {
          const rows = await prisma.ticket.findMany({
            where: {
              assignedToId: { in: technicians.map((t) => t.id) },
              status: status as TicketStatus,
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: {
              id: true,
              code: true,
              title: true,
              priority: true,
              assignedToId: true,
            },
          });
          const byTech = new Map<string, typeof rows>();
          for (const row of rows) {
            const list = byTech.get(row.assignedToId!) ?? [];
            if (list.length < 5) list.push(row);
            byTech.set(row.assignedToId!, list);
          }
          return technicians.map((technician) => ({
            technicianId: technician.id,
            total:
              countsByTechnician.get(technician.id)?.[status as TicketStatus] ??
              0,
            tickets: (byTech.get(technician.id) ?? []).map(
              ({ id, code, title, priority }) => ({ id, code, title, priority })
            ),
          }));
        })()
      : undefined;

    return NextResponse.json<ApiResponse>({
      success: true,
      data: {
        technicians: technicians.map((technician) => ({
          ...technician,
          byStatus: countsByTechnician.get(technician.id) ?? {
            ...ZERO_BY_STATUS,
          },
        })),
        totals,
        ...(previews ? { previews } : {}),
      },
    });
  } catch (error) {
    return NextResponse.json<ApiResponse>(
      { success: false, error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
