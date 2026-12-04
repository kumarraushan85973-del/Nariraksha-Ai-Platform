import { io, type Socket } from 'socket.io-client';

let socketInstance: Socket | null = null;

export function connectSocket(token: string): Socket {
  if (socketInstance && socketInstance.connected) {
    return socketInstance;
  }
  if (socketInstance) {
    socketInstance.disconnect();
  }

  const wsUrl = import.meta.env.VITE_WS_URL || undefined;
  socketInstance = io(wsUrl, {
    auth: { token },
    transports: ['websocket', 'polling'],
  });

  return socketInstance;
}

export function disconnectSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}

export function getSocket(): Socket | null {
  return socketInstance;
}
