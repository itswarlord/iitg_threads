const path = require('node:path');

process.env.TSX_TSCONFIG_PATH = path.resolve(__dirname, 'tsconfig.dev.json');
require('tsx/cjs');
require('./src/seed.ts');
