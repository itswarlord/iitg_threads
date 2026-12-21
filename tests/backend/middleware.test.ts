import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const mockUsers = {
  findById: vi.fn(),
  findOne: vi.fn(),
};

vi.mock('../../backend/src/models/User', () => ({
  UserModel: {
    findById: (id: unknown) => ({
      select: () => ({ lean: () => mockUsers.findById(id) }),
    }),
    findOne: (filter: unknown) => ({
      select: () => ({ lean: () => mockUsers.findOne(filter) }),
    }),
  },
}));

import { optionalAuth, requireAuth } from '../../backend/src/middleware/auth';
import { AppError, errorHandler, notFoundHandler } from '../../backend/src/middleware/errorHandler';
import { validateBody } from '../../backend/src/middleware/validate';

function makeReq(headers: Record<string, string> = {}, body: unknown = {}): Request {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    header: (name: string) => lower[name.toLowerCase()],
    body,
  } as unknown as Request;
}

function makeRes() {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  return { res: { status, json } as unknown as Response, status, json };
}

describe('backend middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('requireAuth resolves x-user-id and normalized x-user-handle, rejects missing/invalid with 401', async () => {
    const validId = new mongoose.Types.ObjectId().toString();
    mockUsers.findById.mockResolvedValueOnce({
      _id: validId,
      handle: 'alice',
      username: 'alice_u',
      onboarded: true,
      isAI: false,
    });

    const reqById = makeReq({ 'x-user-id': validId });
    const next1 = vi.fn();
    await requireAuth(reqById, {} as Response, next1);
    expect(reqById.user?.id).toBe(validId);
    expect(next1).toHaveBeenCalledWith();

    mockUsers.findOne.mockResolvedValueOnce({
      _id: validId,
      handle: 'alice',
      username: 'alice_u',
      onboarded: false,
      isAI: false,
    });
    const reqByHandle = makeReq({ 'x-user-handle': '  @Alice ' });
    const next2 = vi.fn();
    await requireAuth(reqByHandle, {} as Response, next2);
    expect(mockUsers.findOne).toHaveBeenCalledWith({ handle: 'alice' });
    expect(next2).toHaveBeenCalledWith();

    const nextBadId = vi.fn();
    await requireAuth(makeReq({ 'x-user-id': 'not-an-object-id' }), {} as Response, nextBadId);
    expect(nextBadId.mock.calls[0][0]).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });

    const nextOpt = vi.fn();
    const optReq = makeReq();
    await optionalAuth(optReq, {} as Response, nextOpt);
    expect(optReq.user).toBeUndefined();
    expect(nextOpt).toHaveBeenCalledWith();
  });

  it('rejects AI accounts on both x-user-id and x-user-handle headers', async () => {
    const aiId = new mongoose.Types.ObjectId().toString();
    const aiUser = {
      _id: aiId,
      handle: 'grok',
      username: 'grok',
      onboarded: true,
      isAI: true,
    };

    mockUsers.findById.mockResolvedValueOnce(aiUser);
    const reqId = makeReq({ 'x-user-id': aiId });
    const nextId = vi.fn();
    await requireAuth(reqId, {} as Response, nextId);
    expect(reqId.user).toBeUndefined();
    expect(nextId.mock.calls[0][0]).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });

    mockUsers.findOne.mockResolvedValueOnce(aiUser);
    const reqHandle = makeReq({ 'x-user-handle': '@grok' });
    const nextHandle = vi.fn();
    await requireAuth(reqHandle, {} as Response, nextHandle);
    expect(reqHandle.user).toBeUndefined();
    expect(nextHandle.mock.calls[0][0]).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });

    mockUsers.findById.mockResolvedValueOnce(aiUser);
    const optIdReq = makeReq({ 'x-user-id': aiId });
    const optIdNext = vi.fn();
    await optionalAuth(optIdReq, {} as Response, optIdNext);
    expect(optIdReq.user).toBeUndefined();
    expect(optIdNext).toHaveBeenCalledWith();

    mockUsers.findOne.mockResolvedValueOnce(aiUser);
    const optHandleReq = makeReq({ 'x-user-handle': 'grok' });
    const optHandleNext = vi.fn();
    await optionalAuth(optHandleReq, {} as Response, optHandleNext);
    expect(optHandleReq.user).toBeUndefined();
    expect(optHandleNext).toHaveBeenCalledWith();
  });

  it('validateBody coerces valid bodies and passes AppError(400) for invalid bodies', () => {
    const schema = z.object({ name: z.string().trim().min(2) });
    const middleware = validateBody(schema);

    const okReq = makeReq({}, { name: '  hi  ', extra: 'dropped' });
    const okNext = vi.fn();
    middleware(okReq, {} as Response, okNext);
    expect(okReq.body).toEqual({ name: 'hi' });
    expect(okNext).toHaveBeenCalledWith();

    const badNext = vi.fn();
    middleware(makeReq({}, { name: 'x' }), {} as Response, badNext);
    expect(badNext.mock.calls[0][0]).toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
  });

  it('errorHandler maps known errors cleanly and hides unknown error internals', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = makeReq();
    const next = vi.fn() as NextFunction;

    const notFoundNext = vi.fn();
    notFoundHandler(req, {} as Response, notFoundNext);
    expect(notFoundNext.mock.calls[0][0]).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

    const r1 = makeRes();
    errorHandler(new AppError(403, 'FORBIDDEN', 'No access'), req, r1.res, next);
    expect(r1.status).toHaveBeenCalledWith(403);
    expect(r1.json).toHaveBeenCalledWith({ error: { code: 'FORBIDDEN', message: 'No access' } });

    const r2 = makeRes();
    errorHandler(Object.assign(new SyntaxError('bad json'), { status: 400 }), req, r2.res, next);
    expect(r2.status).toHaveBeenCalledWith(400);
    expect(r2.json.mock.calls[0][0].error.code).toBe('INVALID_JSON');

    const r3 = makeRes();
    errorHandler({ type: 'entity.too.large' }, req, r3.res, next);
    expect(r3.status).toHaveBeenCalledWith(413);

    const r4 = makeRes();
    errorHandler(new mongoose.Error.CastError('ObjectId', 'bad', '_id'), req, r4.res, next);
    expect(r4.status).toHaveBeenCalledWith(400);
    expect(r4.json.mock.calls[0][0].error.code).toBe('INVALID_ID');

    const r5 = makeRes();
    errorHandler({ code: 11000 }, req, r5.res, next);
    expect(r5.status).toHaveBeenCalledWith(409);

    const r6 = makeRes();
    errorHandler(new Error('sensitive db password leak'), req, r6.res, next);
    expect(r6.status).toHaveBeenCalledWith(500);
    expect(r6.json).toHaveBeenCalledWith({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });

    consoleSpy.mockRestore();
  });
});
