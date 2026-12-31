import { inngest } from "./client";

// La notificación por Inngest es best-effort: nunca debe tumbar la
// operación principal (crear ticket / cambiar estado). Si falta la
// INNGEST_EVENT_KEY o Inngest no está disponible, se loguea y sigue.
async function safeSend(data: Record<string, unknown>): Promise<void> {
  try {
    await inngest.send({
      name: "ticket/status-change",
      data,
    });
  } catch (error) {
    console.error(
      "[Inngest] No se pudo enviar el evento ticket/status-change:",
      JSON.stringify(data),
      error
    );
  }
}

export async function scheduleStatusChangeNotification(data: {
  ticketId: string;
  fromStatus: string;
  toStatus: string;
  userId: string;
  sentById?: string;
}) {
  await safeSend({
    ...data,
    timestamp: Date.now(),
  });
}

export async function cancelPendingNotifications(ticketId: string) {
  // Inngest handles deduplication by event ID
  // New events with the same idempotency key cancel previous ones
  await safeSend({
    ticketId,
    cancelled: true,
    timestamp: Date.now(),
  });
}
