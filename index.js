// index.js
// Entry point - separates HTTP layer from worker lifecycle

const { createApp } = require('./bootstrap/app');
const { startWorker } = require('./bootstrap/worker');

const PORT = process.env.PORT || 5000;

// Create and start Express app
const app = createApp();
const server = app.listen(PORT, async () => {
  console.log(`Server running on port ${PORT}`);
  
  try {
    await startWorker();
    console.log(`Server ready on port ${PORT}`);
  } catch (error) {
    console.error('Failed to start worker:', error.message);
  }
});

// Server error handling
server.on('error', (error) => {
  console.error('[Server] Error:', error.message);
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use`);
    process.exit(1);
  }
});

// Prevent process crashes
process.on('uncaughtException', (error) => console.error('[Process] Uncaught Exception:', error.message));
process.on('unhandledRejection', (reason) => console.error('[Process] Unhandled Rejection:', reason));
