import type { MarkNotificationsReadInput } from '@shared';
import type { NextFunction, Request, Response } from 'express';
import {
  getNotificationsForUser,
  markNotificationsRead,
} from '../services/notification.service';

export async function getNotifications(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const result = await getNotificationsForUser(req.user!.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function markRead(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { ids } = req.body as MarkNotificationsReadInput;
    const result = await markNotificationsRead(req.user!.id, ids);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
