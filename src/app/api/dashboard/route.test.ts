import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma", () => ({
  default: {
    ticket: {
      groupBy: vi.fn(),
      findMany: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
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

const IT_USER = {
  id: "user-it-1",
  email: "it@example.com",
  name: "IT One",
  role: "IT" as const,
};

function jsonResponse(response: Response) {
  return response.json() as Promise<{
    success: boolean;
    data?: {
      totalMyTickets: number;
      ticketsByStatus: Record<string, number>;
      assignedTickets?: {
        total: number;
        byStatus: Record<string, number>;
      };
    };
  }>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

/**
 * Simula la agregación de la ruta: devuelve los grupos según quién pregunte
 * (tickets creados vs. tickets asignados).
 */
function mockGroupsByOwner(assigned: unknown[], created: unknown[] = []) {
  vi.mocked(prisma.ticket.groupBy).mockImplementation((async (args: never) => {
    const where = (args as unknown as { where: Record<string, string> }).where;
    return where.assignedToId ? assigned : created;
  }) as never);
}

describe("GET /api/dashboard - tickets asignados", () => {
  it("miles de asignados: los asignados se resuelven con una agregación groupBy, no cargando filas", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(IT_USER);

    // El usuario tiene 3 tickets asignados repartidos en dos estados.
    mockGroupsByOwner(
      [
        { status: "CREATED", _count: { _all: 2 } },
        { status: "IN_REVIEW", _count: { _all: 1 } },
      ],
      [{ status: "CREATED", _count: { _all: 5 } }]
    );
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);

    const response = await GET();
    const body = await jsonResponse(response);

    // Criterio: el tiempo de respuesta no crece con el número de tickets
    // asignados => la ruta no debe traer filas de tickets asignados.
    const rowLoadingCalls = vi
      .mocked(prisma.ticket.findMany)
      .mock.calls.filter(
        ([args]) =>
          args?.where !== undefined && "assignedToId" in (args.where as object)
      );
    expect(rowLoadingCalls).toHaveLength(0);

    expect(prisma.ticket.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ["status"],
        where: expect.objectContaining({ assignedToId: IT_USER.id }),
      })
    );

    expect(body.data?.assignedTickets).toEqual({
      total: 3,
      byStatus: {
        CREATED: 2,
        EN_COURSE: 0,
        IN_REVIEW: 1,
        REJECTED: 0,
        TERMINATED: 0,
      },
    });
  });

  it("assigned devuelto: total y desglose por estado con los 5 estados y el mismo formato", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(IT_USER);
    mockGroupsByOwner(
      [
        { status: "TERMINATED", _count: { _all: 5 } },
        { status: "CREATED", _count: { _all: 4 } },
        { status: "EN_COURSE", _count: { _all: 3 } },
        { status: "IN_REVIEW", _count: { _all: 2 } },
        { status: "REJECTED", _count: { _all: 1 } },
      ],
      [{ status: "CREATED", _count: { _all: 6 } }]
    );

    const body = await jsonResponse(await GET());

    expect(body.data?.assignedTickets).toEqual({
      total: 15,
      byStatus: {
        CREATED: 4,
        EN_COURSE: 3,
        IN_REVIEW: 2,
        REJECTED: 1,
        TERMINATED: 5,
      },
    });
  });

  it("assigned devuelto: el total es la suma de los grupos, sin consulta extra", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(IT_USER);
    mockGroupsByOwner(
      [
        { status: "CREATED", _count: { _all: 7 } },
        { status: "TERMINATED", _count: { _all: 2 } },
      ],
      [{ status: "CREATED", _count: { _all: 1 } }]
    );

    const body = await jsonResponse(await GET());

    expect(body.data?.assignedTickets?.total).toBe(9);

    // Una sola consulta de asignados: no hay segunda query para el total.
    const assignedQueries = vi
      .mocked(prisma.ticket.groupBy)
      .mock.calls.filter(
        ([args]) =>
          (args as unknown as { where: Record<string, string> }).where
            .assignedToId !== undefined
      );
    expect(assignedQueries).toHaveLength(1);
  });

  it.each(["IT", "ADMIN"] as const)(
    "%s sin tickets asignados: total 0 y los 5 estados en 0",
    async (role) => {
      vi.mocked(getAuthUser).mockResolvedValue({ ...IT_USER, role });
      mockGroupsByOwner([], [{ status: "CREATED", _count: { _all: 4 } }]);
      vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);

      const body = await jsonResponse(await GET());

      expect(body.data?.assignedTickets).toEqual({
        total: 0,
        byStatus: {
          CREATED: 0,
          EN_COURSE: 0,
          IN_REVIEW: 0,
          REJECTED: 0,
          TERMINATED: 0,
        },
      });
    }
  );

  it("USER: la respuesta no incluye la sección assignedTickets", async () => {
    vi.mocked(getAuthUser).mockResolvedValue({
      ...IT_USER,
      role: "USER" as const,
    });
    mockGroupsByOwner(
      [{ status: "CREATED", _count: { _all: 2 } }],
      [{ status: "CREATED", _count: { _all: 8 } }]
    );

    const body = await jsonResponse(await GET());

    expect(body.data).not.toHaveProperty("assignedTickets");
    expect(body.data?.totalMyTickets).toBe(8);
  });

  it("sin sesión: responde 401", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(null);

    const response = await GET();
    const body = (await response.json()) as { success: boolean };

    expect(response.status).toBe(401);
    expect(body.success).toBe(false);
    // Sin sesión no se debe llegar a tocar la base de datos.
    expect(prisma.ticket.groupBy).not.toHaveBeenCalled();
    expect(prisma.ticket.findMany).not.toHaveBeenCalled();
  });
});
