import fs from 'node:fs';
import path from 'node:path';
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
import messagingRoutes from './routes/messagingRoutes';
import sandboxRoutes from './routes/sandbox';
import sosRoutes from './routes/sosRoutes';
import voiceRoutes from './routes/voice';
import webhooksRoutes from './routes/webhooksRoutes';
import { openApiSpec } from './services/openapi';

export function createApp() {
  const app = express();

  // Required behind Render / reverse proxies for accurate IP rate limiting and HTTPS webhook URLs
  app.set('trust proxy', 1);

  const apiHelmet = helmet();
  const docsHelmet = helmet({
    contentSecurityPolicy: false, // Allow Swagger UI inline scripts/styles on /api/docs only
  });
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/docs')) {
      docsHelmet(req, res, next);
      return;
    }
    apiHelmet(req, res, next);
  });

  app.use(
    cors({
      origin: env.corsOrigins.length === 1 ? env.corsOrigins[0] : env.corsOrigins,
      credentials: true,
    })
  );

  // Larger JSON body limit exclusively for extended SOS video/audio evidence uploads
  app.post('/api/emergency/:alertId/evidence', express.json({ limit: '65mb' }));

  // Capture raw body buffer for Meta X-Hub-Signature-256 HMAC verification
  app.use(
    express.json({
      limit: '5mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  // Twilio StatusCallback webhooks deliver application/x-www-form-urlencoded payloads
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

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

  // Global Universal Messaging, SOS Activation & Provider Webhooks
  app.use('/api/messaging', messagingRoutes);
  app.use('/api/sos', sosRoutes);
  app.use('/api/webhooks', webhooksRoutes);

  // Optional single-service production mode (Render Web Service serving built React frontend)
  const frontendDist = path.resolve(__dirname, '..', '..', '..', 'frontend', 'dist');
  if (env.serveFrontend && fs.existsSync(frontendDist)) {
    app.use(
      '/assets',
      express.static(path.join(frontendDist, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(
      express.static(frontendDist, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.use((req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: 'Endpoint not found', code: 'NOT_FOUND' });
  });

  app.use(errorHandler);
  return app;
}
