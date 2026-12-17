const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

async function seed() {
  // Stage 3: connect to MongoDB (process.env.MONGODB_URI), seed accounts/posts/trends idempotently, and disconnect.
  console.log('Seed script stub ready. MONGODB_URI configured:', Boolean(process.env.MONGODB_URI));
}

seed()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
