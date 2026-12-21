export interface AuthUser {
  id: string;
  handle: string;
  username: string;
  onboarded: boolean;
  isAI: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
