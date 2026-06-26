import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { requestLogger, sessionMiddleware, errorHandler } from './middleware';
import authRouter from './routes/auth';
import mealsRouter from './routes/meals';
import dashboardRouter from './routes/dashboard';
import goalsRouter from './routes/goals';
import customFoodsRouter from './routes/customFoods';

const app = express();

// Core middleware
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(cookieParser());
app.use(requestLogger);

// Public routes (no auth required)
app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Auth routes are public (no session required)
app.use('/api/auth', authRouter);

// Session middleware for all protected routes
app.use('/api', (req, res, next) => {
  // Skip session validation for auth routes
  if (req.path.startsWith('/auth')) {
    return next();
  }
  return sessionMiddleware(req, res, next);
});

// Protected routes
app.use('/api/meals', mealsRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/goals', goalsRouter);
app.use('/api/custom-foods', customFoodsRouter);

// Error handling middleware (must be last)
app.use(errorHandler);

export default app;
