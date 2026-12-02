// src/server.js

import { createServer } from 'http';
import { seedPermissions } from './services/userService.js';
import { initTrialJob }    from './jobs/trialJob.js';
import { initHousekeepingJob } from './jobs/housekeepingJob.js';
import app     from './app.js';
import { env } from './config/env.js';
import { initSocket } from './socket.js';

const PORT = env.PORT;

const httpServer = createServer(app);

// Init socket.io
initSocket(httpServer, app);

// Seed permissions table on startup
seedPermissions()
  .then(() => console.log('Permissions seeded.'))
  .catch(e  => console.error('Permission seed error:', e.message));

// Start trial lifecycle job
initTrialJob();

// Daily cleaning tasks for occupied rooms
initHousekeepingJob();

httpServer.listen(PORT, () => {
  console.log('--------------------------------------------------');
  console.log('HMS Backend API');
  console.log('--------------------------------------------------');
  console.log(`Environment : ${env.NODE_ENV}`);
  console.log(`Server      : http://localhost:${PORT}`);
  console.log(`Health      : http://localhost:${PORT}/health`);
  console.log(`API Base    : http://localhost:${PORT}/api/v1`);
  console.log('--------------------------------------------------');
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received. Shutting down gracefully.');
  httpServer.close(() => {
    console.log('Server closed.');
    process.exit(0);
  });
});

process.on('unhandledRejection', (err) => {
  console.error('Unhandled Promise Rejection:', err.message);
  httpServer.close(() => process.exit(1));
});