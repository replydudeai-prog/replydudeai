import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "node:http";

let wss: WebSocketServer | null = null;

// Track which userId each socket is authenticated as
const socketUsers = new WeakMap<WebSocket, string>();

// Handler for long-running WS actions (set by campaign routes)
let wsActionHandler: ((socket: WebSocket, userId: string, msg: Record<string, unknown>) => void) | null = null;
export function setWsActionHandler(handler: (socket: WebSocket, userId: string, msg: Record<string, unknown>) => void): void {
  wsActionHandler = handler;
}

export function attachWss(server: Server): void {
  wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (socket, req) => {
    socket.on("error", () => { /* ignore */ });
    socket.on("message", (data) => {
      try {
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        if (msg.userId && !socketUsers.has(socket)) {
          socketUsers.set(socket, msg.userId as string);
        }
        // Route actions to handler
        if (msg.action && socketUsers.has(socket)) {
          wsActionHandler?.(socket, socketUsers.get(socket)!, msg);
        }
      } catch { /* ignore */ }
    });
  });
}

/** Send a message to a specific socket */
export function sendToSocket(socket: WebSocket, event: string, data?: unknown): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ event, data }));
  }
}

/** Broadcast a JSON message to all connected clients for the given userId only. */
export function broadcast(event: string, userId?: string, data?: unknown): void {
  if (!wss) return;
  const msg = JSON.stringify({ event, userId, ...(data !== undefined ? { data } : {}) });
  for (const client of wss.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    // If userId is specified, only send to sockets registered for that user
    if (userId) {
      const clientUserId = socketUsers.get(client);
      if (clientUserId !== userId) continue;
    }
    client.send(msg);
  }
}
