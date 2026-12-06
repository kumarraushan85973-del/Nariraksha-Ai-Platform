import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import { apiRateLimiter } from './middleware/rateLimiter';
import authRoutes from './routes/auth';
import contactsRoutes from './routes/contacts';
import dashboardRoutes from './routes/dashboard';
import emergencyRoutes from './routes/emergency';
import healthRoutes from './routes/health';
import integrationsRoutes from './routes/integrations';
import locationRoutes from './routes/location';
import sandboxRoutes from './routes/sandbox';
import voiceRoutes from './routes/voice';
import { openApiSpec } from './services/openapi';

export function createApp() {
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: false, // Allow Swagger UI assets cleanly
    })
  );
  app.use(
    cors({
      origin: env.frontendOrigin,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '25mb' }));
  app.use('/api', apiRateLimiter);

  // OpenAPI / Swagger Docs
  app.get('/api/docs.json', (_req, res) => {
    res.json(openApiSpec);
  });
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  // Core REST Routes
  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api', dashboardRoutes);
  app.use('/api/voice', voiceRoutes);
  app.use('/api/emergency', emergencyRoutes);
  app.use('/api/contacts', contactsRoutes);
  app.use('/api/location', locationRoutes);
  app.use('/api/integrations', integrationsRoutes);
  app.use('/api/sandbox', sandboxRoutes);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Endpoint not found', code: 'NOT_FOUND' });
  });

  app.use(errorHandler);
  return app;
}
