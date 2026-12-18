const path = require('node:path');

process.env.TSX_TSCONFIG_PATH = path.resolve(__dirname, 'tsconfig.dev.json');
require('tsx/cjs');
const { runSeed } = require('./src/seed.ts');

runSeed()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[SEED] Failed:', err);
    process.exit(1);
  });
