import { describe, expect, it } from 'vitest';
// @ts-expect-error -- start.mjs is an untyped ESM script
import {
  getDirectBinaryCandidate,
  getNativeServiceCommands,
  isLocalHost,
  parseEnvFile,
  parseServiceEndpoint,
} from '../scripts/start.mjs';

describe('scripts/start.mjs helpers', () => {
  describe('parseEnvFile', () => {
    it('parses standard, quoted, exported, and commented entries', () => {
      const parsed = parseEnvFile(`
        # comment
        MONGODB_URI=mongodb://localhost:27017/x_clone
        export REDIS_URL="redis://127.0.0.1:6380"
        QUOTED='hello world'
        TRAILING=value # inline comment
        EMPTY=
      `);
      expect(parsed).toEqual({
        MONGODB_URI: 'mongodb://localhost:27017/x_clone',
        REDIS_URL: 'redis://127.0.0.1:6380',
        QUOTED: 'hello world',
        TRAILING: 'value',
        EMPTY: '',
      });
    });
  });

  describe('isLocalHost', () => {
    it('identifies local hosts and rejects remote hosts', () => {
      expect(isLocalHost('localhost')).toBe(true);
      expect(isLocalHost('127.0.0.1')).toBe(true);
      expect(isLocalHost('::1')).toBe(true);
      expect(isLocalHost('[::1]')).toBe(true);
      expect(isLocalHost('0.0.0.0')).toBe(true);
      expect(isLocalHost('cluster0.mongodb.net')).toBe(false);
      expect(isLocalHost('10.0.0.5')).toBe(false);
    });
  });

  describe('parseServiceEndpoint', () => {
    it('parses defaults, auth with @, IPv6, replica sets, and SRV for mongo', () => {
      expect(parseServiceEndpoint(undefined, 'mongo')).toEqual({
        host: 'localhost',
        port: 27017,
        isLocal: true,
        isSrv: false,
      });
      expect(parseServiceEndpoint('mongodb://user:p@ss@127.0.0.1:27018/x_clone', 'mongo')).toEqual({
        host: '127.0.0.1',
        port: 27018,
        isLocal: true,
        isSrv: false,
      });
      expect(parseServiceEndpoint('mongodb://[::1]:27019/x_clone', 'mongo')).toEqual({
        host: '::1',
        port: 27019,
        isLocal: true,
        isSrv: false,
      });
      expect(
        parseServiceEndpoint('mongodb://localhost:27017,db.example.com:27017/x_clone', 'mongo'),
      ).toEqual({
        host: 'localhost',
        port: 27017,
        isLocal: false,
        isSrv: false,
      });
      expect(parseServiceEndpoint('mongodb+srv://user:pass@cluster.mongodb.net/db', 'mongo')).toEqual({
        host: '',
        port: 27017,
        isLocal: false,
        isSrv: true,
      });
    });

    it('parses local, custom-port, rediss, and malformed URLs for redis', () => {
      expect(parseServiceEndpoint('redis://localhost:6380', 'redis')).toEqual({
        host: 'localhost',
        port: 6380,
        isLocal: true,
        isSrv: false,
      });
      expect(parseServiceEndpoint('rediss://default:secret@redis.example.com:6380', 'redis')).toEqual({
        host: 'redis.example.com',
        port: 6380,
        isLocal: false,
        isSrv: false,
      });
      expect(parseServiceEndpoint('not-a-valid-url', 'redis')).toEqual({
        host: 'localhost',
        port: 6379,
        isLocal: true,
        isSrv: false,
      });
    });
  });

  describe('OS command selection', () => {
    it('returns non-interactive native commands for linux, darwin, and win32', () => {
      const linuxMongo = getNativeServiceCommands('mongo', 'linux');
      expect(linuxMongo.some((c: { args: string[] }) => c.args.includes('-n'))).toBe(true);
      expect(getNativeServiceCommands('redis', 'linux').some((c: { args: string[] }) => c.args.includes('redis-server'))).toBe(true);

      expect(getNativeServiceCommands('mongo', 'darwin')[0].cmd).toBe('brew');
      expect(getNativeServiceCommands('redis', 'darwin')[0].cmd).toBe('brew');

      expect(getNativeServiceCommands('mongo', 'win32')[0]).toMatchObject({ cmd: 'net', args: ['start', 'MongoDB'] });
      expect(getNativeServiceCommands('redis', 'win32').map((c: { args: string[] }) => c.args[1])).toEqual(['Redis', 'Memurai']);
    });

    it('builds safe localhost-bound direct binary invocations', () => {
      expect(
        getDirectBinaryCandidate('mongo', 'win32', { host: 'localhost', port: 27018 }, 'C:\\data'),
      ).toEqual({
        cmd: 'mongod.exe',
        args: ['--dbpath', 'C:\\data', '--port', '27018', '--bind_ip', '127.0.0.1'],
      });
      expect(
        getDirectBinaryCandidate('redis', 'linux', { host: '::1', port: 6380 }, '/tmp/m'),
      ).toEqual({
        cmd: 'redis-server',
        args: ['--port', '6380', '--bind', '::1'],
      });
    });
  });
});
