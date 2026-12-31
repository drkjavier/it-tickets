import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma", () => ({
  default: {
    ticket: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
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

    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { createdAt: "desc" } })
    );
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
    // Los consumidores actuales (admin, cola, asignaciones) siguen recibiendo
    // la descripción completa.
    expect(body.data?.[0]).toHaveProperty(
      "description",
      FULL_TICKET.description
    );
  });
});
