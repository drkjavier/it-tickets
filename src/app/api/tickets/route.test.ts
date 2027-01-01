import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma", () => ({
  default: {
    ticket: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    project: {
      findUnique: vi.fn(),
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

const SOLICITANTE = {
  id: "user-1",
  email: "ana@example.com",
  name: "Ana",
  role: "USER" as const,
};

const FULL_TICKET = {
  id: "t1",
  code: "WEB-1",
  title: "Fallo en login",
  description: "<p>Descripción larga que no debe viajar en el listado</p>",
  priority: "HIGH",
  status: "CREATED",
  createdAt: new Date("2024-05-01T10:00:00.000Z"),
  updatedAt: new Date("2024-05-02T10:00:00.000Z"),
  projectId: "p1",
  createdById: "user-1",
  assignedToId: null,
  project: { id: "p1", name: "Web", abbreviation: "WEB" },
  createdBy: { id: "user-1", name: "Ana", email: "ana@example.com" },
  assignedTo: null,
  _count: { comments: 4, subtasks: 1 },
};

interface ListBody {
  success: boolean;
  data?: Record<string, unknown>[];
  error?: string;
  total?: number;
  page?: number;
  pageSize?: number;
  totalPages?: number;
  statusCounts?: Record<string, number>;
}

function listRequest(query: string) {
  return new NextRequest(`http://localhost/api/tickets${query}`);
}

function jsonResponse(response: Response) {
  return response.json() as Promise<ListBody>;
}

/**
 * Simula una base que solo devuelve las columnas seleccionadas: si la ruta
 * pide la descripción, la traerá; si no, la respuesta no la tendrá.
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
        else if (value && typeof value === "object" && "select" in value) {
          projected[key] = projectRow(
            row[key] as Record<string, unknown>,
            (value as { select: Record<string, unknown> }).select
          );
        }
      }
      return projected;
    });
  }) as never);
}

function projectRow(
  row: Record<string, unknown>,
  select: Record<string, unknown>
) {
  const projected: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(select)) {
    if (value === true) projected[key] = row[key];
  }
  return projected;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.ticket.count).mockResolvedValue(0 as never);
  vi.mocked(prisma.ticket.groupBy).mockResolvedValue([] as never);
});

describe("GET /api/tickets - Mis Tickets (resumen)", () => {
  it("resumen: la primera página trae como máximo 25 tickets", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    // La base devuelve ya la página acotada: el límite tiene que estar en la
    // consulta, no recortando en memoria.
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);

    const body = await jsonResponse(
      await GET(listRequest("?filter=my-tickets&summary=true"))
    );

    expect(prisma.ticket.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 25 })
    );
    expect(body.success).toBe(true);
  });

  it("resumen: ordena por fecha de creación descendente", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);

    await jsonResponse(await GET(listRequest("?filter=my-tickets&summary=true")));

    const orderBy = (
      vi.mocked(prisma.ticket.findMany).mock.calls[0]?.[0] as {
        orderBy?: { createdAt?: string }[];
      }
    ).orderBy;
    // El primer criterio sigue siendo la fecha de creación descendente.
    expect(orderBy?.[0]).toEqual({ createdAt: "desc" });
  });

  it("resumen: desempata por id para no duplicar ni perder tickets entre páginas", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);

    await jsonResponse(await GET(listRequest("?filter=my-tickets&summary=true&page=2")));

    // Dos tickets con la misma fecha no se repiten ni se pierden: el id rompe
    // el empate para que la frontera entre páginas sea estable.
    const orderBy = (
      vi.mocked(prisma.ticket.findMany).mock.calls[0]?.[0] as {
        orderBy?: unknown;
      }
    ).orderBy;
    expect(orderBy).toEqual([{ createdAt: "desc" }, { id: "desc" }]);
  });

  it("resumen: la respuesta incluye total, page, pageSize y totalPages", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.ticket.count).mockResolvedValue(60 as never);

    const body = await jsonResponse(
      await GET(listRequest("?filter=my-tickets&summary=true"))
    );

    // Primera página: 25 por página sobre 60 tickets => 3 páginas.
    expect({ ...body }).toMatchObject({
      success: true,
      total: 60,
      page: 1,
      pageSize: 25,
      totalPages: 3,
    });
  });

  it("resumen: los tickets no incluyen la descripción", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    mockProjectedFindMany([FULL_TICKET]);

    const body = await jsonResponse(
      await GET(listRequest("?filter=my-tickets&summary=true"))
    );

    expect(body.data?.[0]).toBeDefined();
    expect(body.data?.[0]).not.toHaveProperty("description");
  });

  it("resumen: cada ticket trae los campos de la tarjeta (código, título, prioridad, estado, proyecto, fecha, comentarios)", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    mockProjectedFindMany([FULL_TICKET]);

    const body = await jsonResponse(
      await GET(listRequest("?filter=my-tickets&summary=true"))
    );
    const item = body.data?.[0] as Record<string, unknown>;

    expect(Object.keys(item).sort()).toEqual([
      "_count",
      "code",
      "createdAt",
      "id",
      "priority",
      "project",
      "status",
      "title",
    ]);
    expect(item.code).toBe("WEB-1");
    expect(item.title).toBe("Fallo en login");
    expect(item.priority).toBe("HIGH");
    expect(item.status).toBe("CREATED");
    expect(item.createdAt).toBe("2024-05-01T10:00:00.000Z");
    expect(item.project).toEqual({ id: "p1", name: "Web", abbreviation: "WEB" });
    expect(item._count).toEqual({ comments: 4 });
  });

  it("resumen con filter=my-tickets: solo tickets creados por el solicitante", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);

    await jsonResponse(await GET(listRequest("?filter=my-tickets&summary=true")));

    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { createdById: "user-1" } })
    );
    // El total también se calcula sobre los mismos tickets del solicitante.
    expect(prisma.ticket.count).toHaveBeenCalledWith({
      where: { createdById: "user-1" },
    });
  });

  it("resumen: page=2 salta 25 y devuelve la segunda tanda", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.ticket.count).mockResolvedValue(60 as never);

    const body = await jsonResponse(
      await GET(listRequest("?filter=my-tickets&summary=true&page=2"))
    );

    // La página 2 empieza donde terminó la 1: 25 tickets ya servidos.
    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 25, take: 25 })
    );
    expect({ page: body.page, totalPages: body.totalPages }).toEqual({
      page: 2,
      totalPages: 3,
    });
  });

  it("resumen: el filtro de estado acota la consulta a ese estado", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);

    const body = await jsonResponse(
      await GET(listRequest("?filter=my-tickets&summary=true&status=EN_COURSE"))
    );

    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { createdById: "user-1", status: "EN_COURSE" },
      })
    );
    // Cambiar de pestaña vuelve a empezar por la página 1 de ese estado.
    expect(body.page).toBe(1);
  });

  it("resumen: total y totalPages respetan el estado, statusCounts lo ignora", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.ticket.count).mockResolvedValue(3 as never);
    vi.mocked(prisma.ticket.groupBy).mockResolvedValue([
      { status: "CREATED", _count: { _all: 7 } },
      { status: "EN_COURSE", _count: { _all: 3 } },
    ] as never);

    const body = await jsonResponse(
      await GET(listRequest("?filter=my-tickets&summary=true&status=EN_COURSE"))
    );

    // El total de la página es el de los tickets de ese estado: 3 sobre 25 => 1 página.
    expect(prisma.ticket.count).toHaveBeenCalledWith({
      where: { createdById: "user-1", status: "EN_COURSE" },
    });
    expect({ total: body.total, totalPages: body.totalPages }).toEqual({
      total: 3,
      totalPages: 1,
    });

    // Los contadores de las pestañas salen de una sola agregación sobre todos
    // los tickets del usuario, sin el filtro de estado.
    expect(prisma.ticket.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ by: ["status"], where: { createdById: "user-1" } })
    );
    expect(body.statusCounts).toEqual({
      CREATED: 7,
      EN_COURSE: 3,
      IN_REVIEW: 0,
      REJECTED: 0,
      TERMINATED: 0,
    });
  });

  it("resumen: statusCounts cuenta todos los estados respetando creados/asignados", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.ticket.groupBy).mockResolvedValue([
      { status: "REJECTED", _count: { _all: 2 } },
    ] as never);

    await jsonResponse(
      await GET(listRequest("?filter=my-assignments&summary=true&status=REJECTED"))
    );

    // La agregación respeta el filtro del listado... pero no el de estado.
    const groupByArgs = vi.mocked(prisma.ticket.groupBy).mock.calls[0]?.[0] as {
      where?: Record<string, unknown>;
    };
    expect(groupByArgs.where).toEqual({ assignedToId: "user-1" });
    expect(groupByArgs.where).not.toHaveProperty("status");
  });

  it("resumen con filter=my-assignments: cada tarjeta incluye el técnico asignado", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    mockProjectedFindMany([
      { ...FULL_TICKET, assignedTo: { id: "user-9", name: "Luis", email: "luis@example.com" } },
    ]);

    const body = await jsonResponse(
      await GET(listRequest("?filter=my-assignments&summary=true"))
    );

    expect(body.data?.[0]?.assignedTo).toEqual({
      id: "user-9",
      name: "Luis",
      email: "luis@example.com",
    });
  });

  it("sin el parámetro de resumen: conserva el comportamiento actual (sin límite, con descripción)", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([FULL_TICKET] as never);

    const body = await jsonResponse(await GET(listRequest("?filter=my-tickets")));

    const args = vi.mocked(prisma.ticket.findMany).mock.calls[0]?.[0] as
      | { take?: number; select?: unknown }
      | undefined;
    expect(args?.take).toBeUndefined();
    expect(args?.select).toBeUndefined();
    // Sin paginación no se pide el total.
    expect(prisma.ticket.count).not.toHaveBeenCalled();
    // Los consumidores sin paginación siguen recibiendo la descripción
    // completa; la cola ya no es uno de ellos.
    expect(body.data?.[0]).toHaveProperty(
      "description",
      FULL_TICKET.description
    );
  });
});

describe("GET /api/tickets - Cola sin asignar (resumen)", () => {
  const ADMIN = {
    id: "admin-1",
    email: "boss@example.com",
    name: "Eva",
    role: "ADMIN" as const,
  };

  it("la primera página trae como máximo 25 tickets sin asignar", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(ADMIN);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);

    await jsonResponse(await GET(listRequest("?unassigned=true&summary=true")));

    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { assignedToId: null }, take: 25 })
    );
    // El total pendiente se calcula sobre la misma cola, no sobre lo cargado.
    expect(prisma.ticket.count).toHaveBeenCalledWith({
      where: { assignedToId: null },
    });
  });

  it("page=2 salta los 25 ya servidos", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(ADMIN);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.ticket.count).mockResolvedValue(60 as never);

    const body = await jsonResponse(
      await GET(listRequest("?unassigned=true&summary=true&page=2"))
    );

    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 25, take: 25 })
    );
    expect({ page: body.page, totalPages: body.totalPages }).toEqual({
      page: 2,
      totalPages: 3,
    });
  });

  it("la tarjeta trae el solicitante y nunca la descripción", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(ADMIN);
    mockProjectedFindMany([FULL_TICKET]);

    const body = await jsonResponse(
      await GET(listRequest("?unassigned=true&summary=true"))
    );
    const item = body.data?.[0] as Record<string, unknown>;

    // El nombre del solicitante pinta en la tarjeta de la cola...
    expect(item.createdBy).toEqual({
      id: "user-1",
      name: "Ana",
      email: "ana@example.com",
    });
    // ...y la descripción no viaja: se trae al abrir el ticket.
    expect(item).not.toHaveProperty("description");
  });

  it("el total pendiente y las páginas salen del servidor", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(ADMIN);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.ticket.count).mockResolvedValue(60 as never);

    const body = await jsonResponse(
      await GET(listRequest("?unassigned=true&summary=true"))
    );

    expect({ ...body }).toMatchObject({
      success: true,
      total: 60,
      page: 1,
      pageSize: 25,
      totalPages: 3,
    });
  });
});

describe("GET /api/tickets - Tickets Tagueados (resumen)", () => {
  it("la primera página trae como máximo 25 tickets donde el usuario fue mencionado", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);

    await jsonResponse(await GET(listRequest("?filter=tagged&summary=true")));

    const taggedWhere = {
      taggedUsers: { some: { userId: "user-1" } },
    };
    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: taggedWhere, take: 25 })
    );
    // El total de páginas se calcula sobre todos los tickets tagueados.
    expect(prisma.ticket.count).toHaveBeenCalledWith({ where: taggedWhere });
  });

  it("los tickets no incluyen la descripción", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    mockProjectedFindMany([FULL_TICKET]);

    const body = await jsonResponse(
      await GET(listRequest("?filter=tagged&summary=true"))
    );
    const item = body.data?.[0] as Record<string, unknown>;

    expect(item).toBeDefined();
    expect(item).not.toHaveProperty("description");
    expect(item.code).toBe("WEB-1");
  });

  it("statusCounts cuenta todos los tickets tagueados e ignora la pestaña elegida", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(SOLICITANTE);
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.ticket.count).mockResolvedValue(2 as never);
    vi.mocked(prisma.ticket.groupBy).mockResolvedValue([
      { status: "CREATED", _count: { _all: 5 } },
      { status: "IN_REVIEW", _count: { _all: 4 } },
    ] as never);

    const body = await jsonResponse(
      await GET(listRequest("?filter=tagged&summary=true&status=IN_REVIEW"))
    );

    // La página se acota al estado elegido...
    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          taggedUsers: { some: { userId: "user-1" } },
          status: "IN_REVIEW",
        },
      })
    );
    // ...pero los contadores salen de una agregación sobre todos los
    // tickets tagueados, sin el filtro de estado.
    expect(prisma.ticket.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ["status"],
        where: { taggedUsers: { some: { userId: "user-1" } } },
      })
    );
    expect(body.statusCounts).toEqual({
      CREATED: 5,
      EN_COURSE: 0,
      IN_REVIEW: 4,
      REJECTED: 0,
      TERMINATED: 0,
    });
    expect({ total: body.total, totalPages: body.totalPages }).toEqual({
      total: 2,
      totalPages: 1,
    });
  });
});
