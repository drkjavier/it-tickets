// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import AdminDashboardPage from "./page";

/** Respuesta de la API simulada, con el status que devuelve la ruta. */
function apiResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Desglose esperado: nombre visible de cada estado y su conteo. */
const STATUS_COUNTS: Array<[string, number]> = [
  ["Creado", 2],
  ["En curso", 1],
  ["En revisión", 3],
  ["Rechazado", 4],
  ["Terminado", 5],
];

/** Pinta la página con una respuesta 200 de /api/dashboard/it simulada. */
function renderWithStats(technicians: unknown[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      apiResponse(200, {
        success: true,
        data: {
          technicians,
          totals: {
            totalAssigned: 0,
            inProgress: 0,
            inReview: 0,
            completed: 0,
            active: 0,
          },
        },
      })
    )
  );
  return render(<AdminDashboardPage />);
}

describe("/admin", () => {
  it("muestra una fila por cada estado con su nombre y su conteo", async () => {
    renderWithStats([
      {
        id: "t-ana",
        name: "Ana López",
        email: "ana@example.com",
        role: "IT",
        byStatus: {
          CREATED: 2,
          EN_COURSE: 1,
          IN_REVIEW: 3,
          REJECTED: 4,
          TERMINATED: 5,
        },
      },
    ]);

    await screen.findByText("Ana López");

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(5);

    for (const [label, count] of STATUS_COUNTS) {
      const row = rows.find((r) => r.textContent?.includes(label));
      expect(row, `fila "${label}"`).toBeDefined();
      expect(within(row!).queryByText(String(count))).not.toBeNull();
    }
  });

  it("muestra los estados sin tickets con conteo 0", async () => {
    renderWithStats([
      {
        id: "t-bruno",
        name: "Bruno Díaz",
        email: "bruno@example.com",
        role: "IT",
        byStatus: {
          CREATED: 0,
          EN_COURSE: 4,
          IN_REVIEW: 0,
          REJECTED: 0,
          TERMINATED: 0,
        },
      },
    ]);

    await screen.findByText("Bruno Díaz");

    const rows = screen.getAllByRole("listitem");

    const zeroStatuses = ["Creado", "En revisión", "Rechazado", "Terminado"];
    for (const label of zeroStatuses) {
      const row = rows.find((r) => r.textContent?.includes(label));
      expect(row, `fila "${label}"`).toBeDefined();
      expect(within(row!).queryByText("0")).not.toBeNull();
    }

    expect(rows).toHaveLength(5);
  });

  it("ordena las tarjetas de técnicos de mayor a menor total de tickets", async () => {
    // Totales: Carla 9, Bruno 5, Ana 2 — llegan en otro orden a propósito.
    renderWithStats([
      {
        id: "t-ana",
        name: "Ana López",
        email: "ana@example.com",
        role: "IT",
        byStatus: {
          CREATED: 2,
          EN_COURSE: 0,
          IN_REVIEW: 0,
          REJECTED: 0,
          TERMINATED: 0,
        },
      },
      {
        id: "t-carla",
        name: "Carla Ruiz",
        email: "carla@example.com",
        role: "ADMIN",
        byStatus: {
          CREATED: 4,
          EN_COURSE: 3,
          IN_REVIEW: 2,
          REJECTED: 0,
          TERMINATED: 0,
        },
      },
      {
        id: "t-bruno",
        name: "Bruno Díaz",
        email: "bruno@example.com",
        role: "IT",
        byStatus: {
          CREATED: 1,
          EN_COURSE: 1,
          IN_REVIEW: 1,
          REJECTED: 1,
          TERMINATED: 1,
        },
      },
    ]);

    await screen.findByText("Ana López");

    // Se aserta sobre las tarjetas contenedoras (no sobre coincidencias de
    // texto sueltas) para que el orden no dependa de dónde aparezca el nombre.
    const cards = screen.getAllByTestId("technician-card");
    expect(cards).toHaveLength(3);
    expect(
      cards.map(
        (card) =>
          within(card).getByText(/^(Ana López|Carla Ruiz|Bruno Díaz)$/)
            .textContent
      )
    ).toEqual([
      "Carla Ruiz",
      "Bruno Díaz",
      "Ana López",
    ]);
  });

  it("con 403 el usuario no administrador ve el mensaje de permisos y ninguna cifra", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        apiResponse(403, { success: false, error: "No tienes permisos" })
      )
    );

    render(<AdminDashboardPage />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "No tienes permisos para ver este panel"
    );
    // Ninguna cifra de KPI a la vista.
    expect(screen.queryByText("Total Asignados")).toBeNull();
    expect(screen.queryByText("Activos")).toBeNull();
  });

  it.each([
    [
      "la petición falla",
      () => Promise.reject(new TypeError("Failed to fetch")),
    ],
    [
      "el servidor responde 500",
      () =>
        Promise.resolve(
          apiResponse(500, {
            success: false,
            error: "Error interno del servidor",
          })
        ),
    ],
    [
      "el servidor responde 401 con la sesión caducada",
      () =>
        Promise.resolve({
          ...apiResponse(401, null),
          // Sin cuerpo legible: sin el chequeo de res.ok se descartaría
          // en silencio y no se llegaría a pintar ningún mensaje.
          json: async () => {
            throw new SyntaxError("Unexpected end of JSON input");
          },
        }),
    ],
  ])(
    "si la carga falla se ve un mensaje de error y ningún cero (%s)",
    async (_case, makeResponse) => {
      vi.stubGlobal("fetch", vi.fn().mockImplementation(makeResponse));

      render(<AdminDashboardPage />);

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(
        "No se pudieron cargar las estadísticas del equipo IT."
      );
      // Ni tarjetas de KPI ni cifras en cero a la vista.
      expect(screen.queryByText("Total Asignados")).toBeNull();
      expect(screen.queryByText("0")).toBeNull();
    }
  );
});
