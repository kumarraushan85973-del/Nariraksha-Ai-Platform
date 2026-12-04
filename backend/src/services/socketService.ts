import type { Server as HttpServer } from 'node:http';
import jwt from 'jsonwebtoken';
import { Server as SocketIOServer } from 'socket.io';
import { env } from '../config/env';
import { logger } from '../config/logger';
import type { AuthPayload } from '../middleware/auth';

let io: SocketIOServer | null = null;

export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.frontendOrigin,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  io.use((socket, next) => {
    const token =
      (socket.handshake.auth?.token as string | undefined) ||
      (socket.handshake.headers.authorization?.replace('Bearer ', '') as string | undefined);

    if (!token) {
      return next(new Error('AUTH_REQUIRED'));
    }

    try {
      const payload = jwt.verify(token, env.jwtSecret) as AuthPayload;
      socket.data.user = payload;
      return next();
    } catch {
      return next(new Error('AUTH_INVALID'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as AuthPayload;
    const room = `user:${user.userId}`;
    socket.join(room);
    logger.info('socket', 'Client connected to real-time safety stream', { userId: user.userId });

    socket.emit('system:connected', {
      connectedAt: new Date().toISOString(),
      userId: user.userId,
    });

    socket.on('voice:telemetry', (telemetry: Record<string, unknown>) => {
      // Echo/broadcast live telemetry across user's active dashboard tabs
      io?.to(room).emit('voice:telemetry', {
        ...telemetry,
        serverTimestamp: new Date().toISOString(),
      });
    });

    socket.on('disconnect', () => {
      logger.info('socket', 'Client disconnected from real-time stream', { userId: user.userId });
    });
  });

  return io;
}

export function emitToUser(userId: string, event: string, data: unknown): void {
  if (!io) return;
  io.to(`user:${userId}`).emit(event, data);
}
