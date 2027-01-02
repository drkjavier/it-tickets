// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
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

describe("/admin", () => {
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
