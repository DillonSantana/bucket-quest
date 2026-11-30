'use strict';

const path = require('node:path');
const { createApp } = require('./app');

const port = Number(process.env.PORT || 3000);
const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'bucketquest.db');

const { server } = createApp({ dbPath });
server.listen(port, () => {
  console.log(`BucketQuest is running at http://localhost:${port}`);
  console.log(`AI assistant: ${process.env.OLLAMA_URL || 'http://localhost:11434'} (model: ${process.env.OLLAMA_MODEL || 'llama3.2'})`);
});
