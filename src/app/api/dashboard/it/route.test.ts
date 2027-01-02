import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma", () => ({
  default: {
    ticket: {
      groupBy: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
    },
  },
}));

vi.mock("@/lib/auth", () => ({
  getAuthUser: vi.fn(),
  verifyToken: vi.fn(),
}));

import { GET } from "./route";
import prisma from "@/lib/prisma";
import { getAuthUser } from "@/lib/auth";

const ADMIN = {
  id: "admin-1",
  email: "boss@example.com",
  name: "Eva",
  role: "ADMIN" as const,
};

const TECHNICIANS = [
  { id: "it-1", name: "Luis", email: "luis@example.com", role: "IT" },
  { id: "admin-2", name: "Marta", email: "marta@example.com", role: "ADMIN" },
];

interface ItStatsBody {
  success: boolean;
  error?: string;
  data?: {
    technicians: Array<{
      id: string;
      name: string;
      email: string;
      role: string;
      byStatus: Record<string, number>;
    }>;
    totals?: {
      totalAssigned: number;
      inProgress: number;
      inReview: number;
      completed: number;
      active: number;
    };
    previews?: Array<{
      technicianId: string;
      total: number;
      tickets: Array<{ id: string; code: string; title: string; priority: string }>;
    }>;
  };
}

function statsRequest(query = "") {
  return new NextRequest(`http://localhost/api/dashboard/it${query}`);
}

function jsonResponse(response: Response) {
  return response.json() as Promise<ItStatsBody>;
}

/** Grupo de la agregación: `count` tickets de un técnico en un estado. */
function group(assignedToId: string | null, status: string, count: number) {
  return { assignedToId, status, _count: { _all: count } };
}

/** Los 5 tickets que pintan la tarjeta de la vista previa. */
const FIVE_PREVIEW_TICKETS = [
  { id: "t5", code: "WEB-5", title: "Error al exportar", priority: "MEDIUM", assignedToId: "it-1", description: "larguísima" },
  { id: "t4", code: "API-4", title: "Timeout en login", priority: "CRITICAL", assignedToId: "it-1", description: "larguísima" },
  { id: "t3", code: "API-3", title: "500 al guardar", priority: "HIGH", assignedToId: "it-1", description: "larguísima" },
  { id: "t2", code: "WEB-2", title: "Fallo de sesión", priority: "LOW", assignedToId: "it-1", description: "larguísima" },
  { id: "t1", code: "WEB-1", title: "Fallo en login", priority: "HIGH", assignedToId: "it-1", description: "larguísima" },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAuthUser).mockResolvedValue(ADMIN);
  vi.mocked(prisma.user.findMany).mockResolvedValue(TECHNICIANS as never);
  vi.mocked(prisma.ticket.groupBy).mockResolvedValue([] as never);
  vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);
  vi.mocked(prisma.ticket.count).mockResolvedValue(0 as never);
});

/**
 * Simula una base que proyecta según `select`: lo que la ruta no pide no
 * viaja en la respuesta (mismo patrón que `tickets/route.test.ts`).
 */
function mockProjectedFindMany(rows: Record<string, unknown>[]) {
  vi.mocked(prisma.ticket.findMany).mockImplementation((async (args: never) => {
    const select = (args as unknown as {
      select?: Record<string, unknown>;
    }).select;
    if (!select) return rows;
    return rows.map((row) => {
      const projected: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(select)) {
        if (value === true) projected[key] = row[key];
      }
      return projected;
    });
  }) as never);
}

describe("GET /api/dashboard/it", () => {
  it("las cifras salen de una agregación por técnico y estado, sin cargar filas de tickets", async () => {
    const body = await jsonResponse(await GET(statsRequest()));

    // Criterio: el coste no crece con el número de tickets del sistema.
    expect(body.success).toBe(true);
    expect(prisma.ticket.findMany).not.toHaveBeenCalled();

    // Una sola agregación con el número de tickets por técnico y por estado.
    expect(prisma.ticket.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ["assignedToId", "status"],
        where: expect.objectContaining({
          assignedToId: { in: ["it-1", "admin-2"] },
        }),
      })
    );
  });

  it("los 5 totales del dashboard cuadran con los conteos por estado (Activos incluye rechazados)", async () => {
    vi.mocked(prisma.ticket.groupBy).mockResolvedValue(
      [
        group("it-1", "CREATED", 2),
        group("it-1", "EN_COURSE", 3),
        group("it-1", "IN_REVIEW", 1),
        group("it-1", "TERMINATED", 4),
        group("it-1", "REJECTED", 2),
        group("admin-2", "EN_COURSE", 1),
        group("admin-2", "REJECTED", 5),
      ] as never
    );

    const body = await jsonResponse(await GET(statsRequest()));

    // Cifras esperadas calculadas a mano sobre los grupos anteriores:
    // 18 asignados, 4 en curso, 1 en revisión, 4 terminados,
    // activos = 18 - 4 terminados = 14 (los rechazados cuentan).
    expect(body.data?.totals).toEqual({
      totalAssigned: 18,
      inProgress: 4,
      inReview: 1,
      completed: 4,
      active: 14,
    });
  });

  it("Activos cuenta todo lo que no es Terminado: rechazados y tickets sin asignar", async () => {
    vi.mocked(prisma.ticket.groupBy).mockResolvedValue(
      [
        group("it-1", "EN_COURSE", 3),
        group("it-1", "REJECTED", 2),
        group("it-1", "TERMINATED", 4),
      ] as never
    );
    // Tickets sin técnico que todavía no están Terminado.
    vi.mocked(prisma.ticket.count).mockResolvedValue(5 as never);

    const body = await jsonResponse(await GET(statsRequest()));

    // Cifra esperada a mano: 3 en curso + 2 rechazados + 5 sin asignar = 10.
    expect(body.data?.totals?.active).toBe(10);
    expect(prisma.ticket.count).toHaveBeenCalledWith({
      where: { assignedToId: null, status: { not: "TERMINATED" } },
    });
  });

  it("Total Asignados solo cuenta tickets con técnico asignado", async () => {
    vi.mocked(prisma.ticket.groupBy).mockResolvedValue(
      [group("it-1", "CREATED", 2), group(null, "CREATED", 99)] as never
    );

    const body = await jsonResponse(await GET(statsRequest()));

    // El grupo sin asignar (99) no entra en ninguna cifra.
    expect(body.data?.totals?.totalAssigned).toBe(2);
    expect(body.data?.technicians?.[0].byStatus).toEqual({
      CREATED: 2,
      EN_COURSE: 0,
      IN_REVIEW: 0,
      REJECTED: 0,
      TERMINATED: 0,
    });
  });

  it("solo cuentan los tickets de técnicos IT y administradores", async () => {
    vi.mocked(prisma.ticket.groupBy).mockResolvedValue(
      [
        group("it-1", "EN_COURSE", 3),
        // Ticket de un usuario con rol USER: no es técnico del dashboard.
        group("user-3", "EN_COURSE", 50),
      ] as never
    );

    const body = await jsonResponse(await GET(statsRequest()));

    // La lista de técnicos sale filtrada por rol...
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { role: { in: ["IT", "ADMIN"] } },
      })
    );
    // ...y los tickets de nadie más entran en las cifras.
    expect(body.data?.totals?.totalAssigned).toBe(3);
    expect(body.data?.technicians?.map((t) => t.id)).toEqual([
      "it-1",
      "admin-2",
    ]);
  });

  it("sin sesión responde 401 y con rol distinto de ADMIN 403, sin tocar la base", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(null);
    const noSession = await GET(statsRequest());
    expect(noSession.status).toBe(401);

    for (const role of ["IT", "USER"] as const) {
      vi.mocked(getAuthUser).mockResolvedValue({ ...ADMIN, role });
      const wrongRole = await GET(statsRequest());
      expect(wrongRole.status).toBe(403);
    }

    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(prisma.ticket.groupBy).not.toHaveBeenCalled();
    expect(prisma.ticket.findMany).not.toHaveBeenCalled();
  });

  it("con estado elegido: cada técnico recibe solo los primeros 5 tickets con código, título y prioridad", async () => {
    mockProjectedFindMany(FIVE_PREVIEW_TICKETS);

    const body = await jsonResponse(
      await GET(statsRequest("?status=EN_COURSE"))
    );

    // Una única consulta para todos los técnicos (sin N+1); el top 5 por
    // técnico se parte en el servidor.
    expect(prisma.ticket.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          assignedToId: { in: ["it-1", "admin-2"] },
          status: "EN_COURSE",
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          id: true,
          code: true,
          title: true,
          priority: true,
          assignedToId: true,
        },
      })
    );

    const first = body.data?.previews?.[0];
    expect(first?.tickets).toHaveLength(5);
    expect(Object.keys(first!.tickets[0]).sort()).toEqual([
      "code",
      "id",
      "priority",
      "title",
    ]);
    // La descripción larga no viaja en la vista previa.
    expect(first!.tickets[0]).not.toHaveProperty("description");
  });

  it('el total por técnico viene de la agregación, no del preview, para calcular "+N más"', async () => {
    vi.mocked(prisma.ticket.groupBy).mockResolvedValue(
      [group("it-1", "EN_COURSE", 12)] as never
    );
    vi.mocked(prisma.ticket.findMany).mockResolvedValue(
      FIVE_PREVIEW_TICKETS as never
    );

    const body = await jsonResponse(
      await GET(statsRequest("?status=EN_COURSE"))
    );

    const preview = body.data?.previews?.find((p) => p.technicianId === "it-1");
    // Solo viajan 5 tickets, pero el total es el real: "+7 más".
    expect(preview?.tickets).toHaveLength(5);
    expect(preview?.total).toBe(12);
  });

  it("un estado inválido responde 400 sin consultar la base", async () => {
    const response = await GET(statsRequest("?status=FOO"));

    expect(response.status).toBe(400);
    expect(await jsonResponse(response)).toEqual({
      success: false,
      error: "Estado no válido",
    });
    expect(prisma.ticket.findMany).not.toHaveBeenCalled();
  });

  it("sin estado elegido no se piden filas de tickets", async () => {
    const body = await jsonResponse(await GET(statsRequest()));

    expect(prisma.ticket.findMany).not.toHaveBeenCalled();
    expect(body.data?.previews).toBeUndefined();
  });

  it("un técnico sin tickets en ese estado llega con lista vacía y total 0", async () => {
    vi.mocked(prisma.ticket.groupBy).mockResolvedValue(
      [group("it-1", "EN_COURSE", 3)] as never
    );

    const body = await jsonResponse(
      await GET(statsRequest("?status=EN_COURSE"))
    );

    const previews = body.data?.previews ?? [];
    expect(previews.map((p) => p.technicianId).sort()).toEqual([
      "admin-2",
      "it-1",
    ]);
    expect(
      previews.find((p) => p.technicianId === "admin-2")
    ).toEqual({ technicianId: "admin-2", total: 0, tickets: [] });
  });
});
