import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { type AuthPayload, findActiveUserById, verifyAuthToken } from '../middleware/auth';

let io: SocketIOServer | null = null;

export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.corsOrigins.length === 1 ? env.corsOrigins[0] : env.corsOrigins,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    const authHeader = socket.handshake.headers.authorization;
    const bearerToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : undefined;
    const token =
      (typeof socket.handshake.auth?.token === 'string'
        ? socket.handshake.auth.token.trim()
        : undefined) || bearerToken;

    if (!token) {
      return next(new Error('AUTH_REQUIRED'));
    }

    let decoded: AuthPayload;
    try {
      decoded = verifyAuthToken(token);
    } catch {
      return next(new Error('AUTH_INVALID'));
    }

    try {
      const activeUser = await findActiveUserById(decoded.userId);
      if (!activeUser) {
        logger.warn('socket', 'Rejected socket auth for missing userId', { userId: decoded.userId });
        return next(new Error('AUTH_USER_NOT_FOUND'));
      }
      socket.data.user = activeUser;
      return next();
    } catch {
      return next(new Error('AUTH_CHECK_FAILED'));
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
      if (!telemetry || typeof telemetry !== 'object' || Array.isArray(telemetry)) {
        return;
      }
      // Echo only safe numeric/status telemetry fields across user's active dashboard tabs
      io?.to(room).emit('voice:telemetry', {
        audioLevel: typeof telemetry.audioLevel === 'number' ? telemetry.audioLevel : undefined,
        micActive: typeof telemetry.micActive === 'boolean' ? telemetry.micActive : undefined,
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
