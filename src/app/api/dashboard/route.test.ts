import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma", () => ({
  default: {
    ticket: {
      groupBy: vi.fn(),
      findMany: vi.fn(),
      aggregate: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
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
      adminStats?: {
        rejectedByUser: { name: string; count: number }[];
        avgRating: number;
        totalRatings: number;
      };
    };
  }>;
}

beforeEach(() => {
  vi.clearAllMocks();
  // Valores por defecto: las ramas que no usan estas consultas no necesitan
  // declararlas (mockClear no restablece implementaciones).
  vi.mocked(prisma.ticket.aggregate).mockResolvedValue({
    _avg: { rating: null },
    _count: { _all: 0 },
  } as never);
  vi.mocked(prisma.user.findMany).mockResolvedValue([] as never);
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

const ADMIN_USER = {
  id: "user-admin-1",
  email: "admin@example.com",
  name: "Admin One",
  role: "ADMIN" as const,
};

describe("GET /api/dashboard - rama ADMIN", () => {
  /**
   * Responde las agregaciones de la ruta ADMIN: grupos de rechazados por
   * asignado, promedio/conteo de calificaciones y nombres de usuarios.
   */
  function mockAdminQueries({
    rejectedGroups = [] as unknown[],
    ratingAggregate = { _avg: { rating: null as number | null }, _count: { _all: 0 } },
    users = [] as unknown[],
  } = {}) {
    vi.mocked(prisma.ticket.groupBy).mockImplementation((async (args: never) => {
      const where = (args as unknown as { where: Record<string, unknown> }).where;
      if (where.status === "REJECTED") return rejectedGroups;
      if (where.assignedToId) return [{ status: "CREATED", _count: { _all: 1 } }];
      return [{ status: "CREATED", _count: { _all: 4 } }];
    }) as never);
    vi.mocked(prisma.ticket.aggregate).mockResolvedValue(ratingAggregate as never);
    vi.mocked(prisma.user.findMany).mockResolvedValue(users as never);
    vi.mocked(getAuthUser).mockResolvedValue(ADMIN_USER);
  }

  it("ADMIN: los rechazos por usuario salen de una agregación, sin cargar filas de tickets", async () => {
    mockAdminQueries({
      rejectedGroups: [
        { assignedToId: "u1", _count: { _all: 2 } },
        { assignedToId: "u2", _count: { _all: 1 } },
      ],
    });

    const body = await jsonResponse(await GET());

    // Criterio: el coste no crece con el número de tickets => no se cargan filas.
    expect(prisma.ticket.findMany).not.toHaveBeenCalled();

    // Los rechazados salen de una agregación filtrada por estado rechazado.
    const aggregationCalls = [
      ...vi.mocked(prisma.ticket.groupBy).mock.calls,
      ...vi.mocked(prisma.ticket.aggregate).mock.calls,
    ];
    const rejectedAggregation = aggregationCalls.filter(
      ([args]) =>
        (args as unknown as { where: Record<string, unknown> }).where?.status ===
        "REJECTED"
    );
    expect(rejectedAggregation.length).toBeGreaterThan(0);

    expect(body.data?.adminStats).toBeDefined();
  });

  it("ADMIN: un elemento por usuario asignado con su nombre y su número de rechazados", async () => {
    mockAdminQueries({
      rejectedGroups: [
        { assignedToId: "u1", _count: { _all: 2 } },
        { assignedToId: "u2", _count: { _all: 1 } },
      ],
      users: [
        { id: "u1", name: "Ana" },
        { id: "u2", name: "Luis" },
      ],
    });

    const body = await jsonResponse(await GET());
    const rejectedByUser = body.data?.adminStats?.rejectedByUser ?? [];

    // Un elemento por usuario asignado (no hay orden definido).
    expect(rejectedByUser).toHaveLength(2);
    expect(rejectedByUser).toEqual(
      expect.arrayContaining([
        { name: "Ana", count: 2 },
        { name: "Luis", count: 1 },
      ])
    );
  });

  it("ADMIN: sin rechazos, la lista llega vacía", async () => {
    mockAdminQueries({ rejectedGroups: [] });

    const body = await jsonResponse(await GET());

    expect(body.data?.adminStats?.rejectedByUser).toEqual([]);
  });

  it("ADMIN: un rechazo sin asignado cuenta como 'Sin asignar' en lugar de perderse", async () => {
    mockAdminQueries({
      rejectedGroups: [
        { assignedToId: null, _count: { _all: 3 } },
        { assignedToId: "u1", _count: { _all: 1 } },
      ],
      users: [{ id: "u1", name: "Ana" }],
    });

    const body = await jsonResponse(await GET());
    const rejectedByUser = body.data?.adminStats?.rejectedByUser ?? [];

    expect(rejectedByUser).toHaveLength(2);
    expect(rejectedByUser).toEqual(
      expect.arrayContaining([
        { name: "Sin asignar", count: 3 },
        { name: "Ana", count: 1 },
      ])
    );
    // El usuario sin asignado no se consulta en findMany.
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ["u1"] } } })
    );
  });

  it("ADMIN: un asignado huérfano (sin usuario) se muestra como 'Desconocido', no el id", async () => {
    mockAdminQueries({
      rejectedGroups: [{ assignedToId: "ghost", _count: { _all: 2 } }],
      users: [],
    });

    const body = await jsonResponse(await GET());
    const rejectedByUser = body.data?.adminStats?.rejectedByUser ?? [];

    expect(rejectedByUser).toEqual([{ name: "Desconocido", count: 2 }]);
  });

  it("ADMIN: los nombres se resuelven con una consulta acotada a los usuarios con rechazos", async () => {
    mockAdminQueries({
      rejectedGroups: [
        { assignedToId: "u1", _count: { _all: 2 } },
        { assignedToId: "u2", _count: { _all: 1 } },
      ],
      users: [
        { id: "u1", name: "Ana" },
        { id: "u2", name: "Luis" },
      ],
    });

    await jsonResponse(await GET());

    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ["u1", "u2"] } },
      })
    );
  });

  it("ADMIN: el promedio se redondea a 1 decimal y el total cuenta solo tickets calificados", async () => {
    mockAdminQueries({
      rejectedGroups: [{ assignedToId: "u1", _count: { _all: 1 } }],
      users: [{ id: "u1", name: "Ana" }],
      // 4.26 sobre 7 calificaciones: 4.3 redondeado a 1 decimal.
      ratingAggregate: { _avg: { rating: 4.26 }, _count: { _all: 7 } },
    });

    const body = await jsonResponse(await GET());

    // La agregación solo puede mirar tickets con calificación.
    expect(prisma.ticket.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { rating: { not: null } },
      })
    );
    expect(body.data?.adminStats?.avgRating).toBe(4.3);
    expect(body.data?.adminStats?.totalRatings).toBe(7);
  });

  it("ADMIN: sin ninguna calificación, promedio 0 y total 0", async () => {
    mockAdminQueries({
      rejectedGroups: [],
      ratingAggregate: { _avg: { rating: null }, _count: { _all: 0 } },
    });

    const body = await jsonResponse(await GET());

    expect(body.data?.adminStats?.avgRating).toBe(0);
    expect(body.data?.adminStats?.totalRatings).toBe(0);
  });

  it("ADMIN: la sección adminStats mantiene el mismo contrato JSON", async () => {
    mockAdminQueries({
      rejectedGroups: [{ assignedToId: "u1", _count: { _all: 3 } }],
      users: [{ id: "u1", name: "Ana" }],
      ratingAggregate: { _avg: { rating: 4 }, _count: { _all: 2 } },
    });

    const body = await jsonResponse(await GET());
    const adminStats = body.data?.adminStats;

    expect(adminStats).toBeDefined();
    expect(Object.keys(adminStats!).sort()).toEqual([
      "avgRating",
      "rejectedByUser",
      "totalRatings",
    ]);
    expect(Object.keys(adminStats!.rejectedByUser[0]).sort()).toEqual([
      "count",
      "name",
    ]);
  });

  it.each(["USER", "IT"] as const)(
    "%s: la respuesta no incluye adminStats",
    async (role) => {
      mockAdminQueries({
        rejectedGroups: [{ assignedToId: "u1", _count: { _all: 5 } }],
        users: [{ id: "u1", name: "Ana" }],
        ratingAggregate: { _avg: { rating: 5 }, _count: { _all: 9 } },
      });
      vi.mocked(getAuthUser).mockResolvedValue({ ...ADMIN_USER, role });

      const body = await jsonResponse(await GET());

      expect(body.data).not.toHaveProperty("adminStats");
    }
  );

  it("ADMIN: las métricas de administración se lanzan sin esperar a las propias", async () => {
    let releaseOwn!: () => void;
    const ownGate = new Promise<void>((resolve) => {
      releaseOwn = resolve;
    });

    vi.mocked(prisma.ticket.groupBy).mockImplementation((async (args: never) => {
      const where = (args as unknown as { where: Record<string, unknown> }).where;
      if (where.createdById) {
        await ownGate;
        return [{ status: "CREATED", _count: { _all: 4 } }];
      }
      if (where.status === "REJECTED") {
        return [{ assignedToId: "u1", _count: { _all: 1 } }];
      }
      return [];
    }) as never);
    vi.mocked(prisma.ticket.aggregate).mockResolvedValue(
      { _avg: { rating: 5 }, _count: { _all: 1 } } as never
    );
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: "u1", name: "Ana" },
    ] as never);
    vi.mocked(getAuthUser).mockResolvedValue(ADMIN_USER);

    const pending = GET();
    // La consulta de tickets propios sigue pendiente.
    await new Promise((resolve) => setImmediate(resolve));

    expect(prisma.ticket.aggregate).toHaveBeenCalled();
    expect(prisma.user.findMany).toHaveBeenCalled();

    releaseOwn();
    const body = await jsonResponse(await pending);
    expect(body.success).toBe(true);
    expect(body.data?.adminStats?.rejectedByUser).toEqual([
      { name: "Ana", count: 1 },
    ]);
  });
});
