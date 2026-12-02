// src/jobs/housekeepingJob.js
//
// Daily cleaning for occupied rooms.
// Runs every day at 06:00 (Africa/Lagos) and once on server start (a restart after 06:00
// would otherwise skip the day). Creates one 'stayover_clean' task per in-house room;
// running it again the same day creates nothing new.

import cron from 'node-cron';
import { generateStayoverTasks } from '../services/housekeepingService.js';

const run = async (when) => {
  try {
    const { created } = await generateStayoverTasks();
    console.log(`[housekeeping-job] ${when}: ${created} daily clean task(s) created`);
  } catch (err) {
    console.error('[housekeeping-job] failed:', err.message);
  }
};

export const initHousekeepingJob = () => {
  cron.schedule('0 6 * * *', () => run('daily'), { timezone: 'Africa/Lagos' });
  run('startup');
};
