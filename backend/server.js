const express = require('express');
const cors = require('cors');
const db = require('./db');
const readingsRouter = require('./routes/readings');
const controlRouter = require('./routes/control');

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'soil-moisture-monitoring-api',
    timestamp: new Date().toISOString()
  });
});

// Mount API routes
app.use('/api/readings', readingsRouter);
app.use('/api', controlRouter);

// Global error handler
app.use((err, req, res, next) => {
  console.error('[SERVER ERROR]', err);
  res.status(500).json({ error: 'Internal server error' });
});

async function startServer() {
  await db.initDb();
  app.listen(PORT, () => {
    console.log(`Soil Moisture API server running on http://localhost:${PORT}`);
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = { app, initDb: db.initDb };
