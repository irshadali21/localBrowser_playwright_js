// bootstrap/worker.js
// Worker lifecycle - handles background tasks and cleanup

const TaskExecutor = require('../services/taskExecutor');
const ResultSubmitter = require('../services/resultSubmitter');
const TaskProcessor = require('../services/taskProcessor');
const TaskQueueService = require('../services/taskQueueService');
const TaskMaintenanceWorker = require('../services/taskMaintenanceWorker');
const StartupWorkerHandshake = require('./startupWorkerHandshake');
const browserHelper = require('../helpers/browserHelper');
const { scheduleCleanup } = require('../utils/fileCleanup');

async function startWorker() {
  const logger = console;
  const workerId = process.env.WORKER_ID || `worker-${process.pid}`;
  
  logger.info(`[Worker] Starting worker ${workerId}`);

  // Initialize shared services
  const taskExecutor = new TaskExecutor(browserHelper);
  const resultSubmitter = process.env.LARAVEL_INTERNAL_URL && process.env.LOCALBROWSER_SECRET
    ? new ResultSubmitter({ laravelUrl: process.env.LARAVEL_INTERNAL_URL, secret: process.env.LOCALBROWSER_SECRET })
    : null;

  // Storage cleanup
  const storageType = process.env.STORAGE_TYPE || 'local';
  const enableCleanup = process.env.ENABLE_LOCAL_CLEANUP !== 'false';
  
  if (storageType === 'local' && enableCleanup) {
    const intervalHours = parseInt(process.env.CLEANUP_INTERVAL_HOURS) || 6;
    const maxAgeHours = parseInt(process.env.CLEANUP_MAX_AGE_HOURS) || 24;
    scheduleCleanup(intervalHours, maxAgeHours);
    logger.info(`[Storage] Local cleanup: Every ${intervalHours}h, max ${maxAgeHours}h`);
  } else {
    logger.info(`[Storage] Using ${storageType} storage - cleanup ${enableCleanup ? 'disabled' : 'disabled'}`);
  }

  // Task processor
  let taskProcessor = null;
  let taskMaintenanceWorker = null;

  if (process.env.ENABLE_TASK_PROCESSOR !== 'false') {
    const taskQueueService = new TaskQueueService({ logger });

    taskProcessor = new TaskProcessor({
      taskQueueService,
      taskExecutor,
      resultSubmitter,
      logger,
      intervalMs: parseInt(process.env.TASK_PROCESSOR_INTERVAL_MS) || 5000,
      maxConcurrent: parseInt(process.env.MAX_CONCURRENT_TASKS) || 3,
    });

    taskMaintenanceWorker = new TaskMaintenanceWorker({
      taskQueueService,
      logger,
      stuckTaskIntervalMs: parseInt(process.env.STUCK_TASK_CHECK_INTERVAL_MS) || 300000,
      stuckTaskThresholdMinutes: parseInt(process.env.STUCK_TASK_THRESHOLD_MINUTES) || 30,
      cleanupIntervalMs: parseInt(process.env.TASK_CLEANUP_INTERVAL_MS) || 3600000,
      cleanupOlderThanDays: parseInt(process.env.TASK_CLEANUP_DAYS) || 7,
    });

    taskProcessor.start();
    taskMaintenanceWorker.start();
    logger.info('[TaskProcessor] Started background workers');
  }

  // Startup handshake
  if (process.env.LARAVEL_INTERNAL_URL && process.env.LOCALBROWSER_SECRET) {
    const handshake = new StartupWorkerHandshake({
      laravelUrl: process.env.LARAVEL_INTERNAL_URL,
      secret: process.env.LOCALBROWSER_SECRET,
      workerId,
      logger,
    });

    try {
      const initialTasks = await handshake.execute();
      logger.info(`[Worker] Handshake complete. ${initialTasks.length} task(s) assigned.`);

      if (initialTasks.length > 0) {
        setImmediate(async () => {
          logger.info('[Worker] Processing initial tasks...');
          for (const task of initialTasks) {
            try {
              const result = await taskExecutor.execute(task);
              await resultSubmitter?.submit(result);
              logger.info(`[Worker] Task ${task.id} completed`);
            } catch (error) {
              logger.error(`[Worker] Task ${task.id} failed:`, error.message);
            }
          }
        });
      }
    } catch (error) {
      logger.error('[Worker] Handshake failed:', error.message);
    }
  }

  // Graceful shutdown
  const shutdown = () => {
    logger.info('[Worker] Shutting down...');
    taskProcessor?.stop();
    taskMaintenanceWorker?.stop();
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', () => { shutdown(); process.exit(0); });

  return { taskProcessor, taskMaintenanceWorker };
}

module.exports = { startWorker };
