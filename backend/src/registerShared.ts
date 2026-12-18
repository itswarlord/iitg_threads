import Module from 'node:module';
import path from 'node:path';

// Compiled dist/*.js keeps require('@shared'); redirect it to shared/dist/index.js under plain Node.
if (path.extname(__filename) === '.js') {
  const sharedEntry = path.resolve(__dirname, '../../shared/dist/index.js');
  const mod = Module as unknown as {
    _resolveFilename: (
      request: string,
      parent: unknown,
      isMain: boolean,
      options: unknown,
    ) => string;
  };
  const originalResolveFilename = mod._resolveFilename;
  mod._resolveFilename = function (request, parent, isMain, options) {
    if (request === '@shared') {
      return sharedEntry;
    }
    return originalResolveFilename.call(this, request, parent, isMain, options);
  };
}
