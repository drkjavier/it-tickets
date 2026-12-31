import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma", () => ({
  default: {
    ticket: {
      findUnique: vi.fn(),
      update: vi.fn(),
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

const USER = {
  id: "user-1",
  email: "ana@example.com",
  name: "Ana",
  role: "USER" as const,
};

const LONG_DESCRIPTION =
  "<p>" + "Descripción larga del ticket. ".repeat(400) + "</p>";

const FULL_TICKET = {
  id: "t1",
  code: "WEB-1",
  title: "Fallo en login",
  description: LONG_DESCRIPTION,
  priority: "HIGH",
  status: "CREATED",
  createdAt: new Date("2024-05-01T10:00:00.000Z"),
  project: { id: "p1", name: "Web", abbreviation: "WEB" },
  createdBy: { id: "user-1", name: "Ana", email: "ana@example.com" },
  assignedTo: null,
  subtasks: [],
  comments: [],
  taggedUsers: [],
  statusHistory: [],
  resolutions: [],
};

function detailRequest(id: string) {
  return new NextRequest(`http://localhost/api/tickets/${id}`);
}

const detailParams = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/tickets/[id] - detalle", () => {
  it("detalle: devuelve la descripción completa del ticket", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(USER);
    vi.mocked(prisma.ticket.findUnique).mockResolvedValue(FULL_TICKET as never);

    const response = await GET(detailRequest("t1"), detailParams("t1"));
    const body = (await response.json()) as {
      success: boolean;
      data?: { description?: string };
    };

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    // El listado deja de traer la descripción, pero el detalle no cambia.
    expect(body.data?.description).toBe(LONG_DESCRIPTION);
  });

  it("detalle: sin sesión responde 401 y no consulta la base", async () => {
    vi.mocked(getAuthUser).mockResolvedValue(null);

    const response = await GET(detailRequest("t1"), detailParams("t1"));

    expect(response.status).toBe(401);
    expect(prisma.ticket.findUnique).not.toHaveBeenCalled();
  });
});
