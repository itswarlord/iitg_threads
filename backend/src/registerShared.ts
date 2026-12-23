import Module from 'node:module';
import path from 'node:path';

// Redirect @shared to shared/dist in plain Node.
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
