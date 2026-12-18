import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { OnboardingInput, UpdateProfileInput, UserDTO } from '@shared';
import { MOCK_USERS } from '../mocks/seedData';

const STORAGE_KEY = 'x_clone_user_id';

interface AuthContextValue {
  user: UserDTO | null;
  users: UserDTO[];
  suggestions: UserDTO[];
  loading: boolean;
  isAuthenticated: boolean;
  needsOnboarding: boolean;
  login: (username: string, password: string) => Promise<UserDTO>;
  signup: (username: string, password: string) => Promise<UserDTO>;
  loginDemo: () => Promise<UserDTO>;
  completeOnboarding: (input: OnboardingInput) => Promise<UserDTO>;
  updateProfile: (input: UpdateProfileInput) => Promise<UserDTO>;
  toggleFollow: (targetUserId: string) => Promise<{ following: boolean; followersCount: number }>;
  getUserByHandle: (handle: string) => UserDTO | undefined;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [users, setUsers] = useState<UserDTO[]>(MOCK_USERS);
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    try {
      if (currentUserId) {
        window.localStorage.setItem(STORAGE_KEY, currentUserId);
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, [currentUserId]);

  const user = useMemo(
    () => users.find((candidate) => candidate.id === currentUserId) ?? null,
    [users, currentUserId],
  );

  const login = useCallback(
    async (username: string, password: string): Promise<UserDTO> => {
      if (!password.trim()) {
        throw new Error('Password is required');
      }
      const normalized = username.trim().toLowerCase().replace(/^@/, '');
      const matched = users.find(
        (candidate) =>
          !candidate.isAI &&
          (candidate.username.toLowerCase() === normalized ||
            candidate.handle.toLowerCase() === normalized),
      );
      if (!matched) {
        throw new Error('Invalid username or password');
      }
      setCurrentUserId(matched.id);
      return matched;
    },
    [users],
  );

  const signup = useCallback(
    async (username: string, password: string): Promise<UserDTO> => {
      if (password.length < 6) {
        throw new Error('Password must be at least 6 characters');
      }
      const normalized = username.trim().toLowerCase();
      if (users.some((candidate) => candidate.username.toLowerCase() === normalized)) {
        throw new Error('Username already exists');
      }
      const created: UserDTO = {
        id: `user-${Date.now()}`,
        username: normalized,
        handle: normalized.replace(/[^a-z0-9_]/g, '_').slice(0, 20) || `user_${Date.now()}`,
        name: username.trim(),
        bio: '',
        onboarded: false,
        isAI: false,
        followersCount: 0,
        followingCount: 0,
        postsCount: 0,
        isFollowing: false,
        createdAt: new Date().toISOString(),
      };
      setUsers((prev) => [...prev, created]);
      setCurrentUserId(created.id);
      return created;
    },
    [users],
  );

  const loginDemo = useCallback(async (): Promise<UserDTO> => {
    setLoading(true);
    try {
      const demo = users.find((candidate) => candidate.handle === 'iitg_dev') ?? users[0];
      setCurrentUserId(demo.id);
      return demo;
    } finally {
      setLoading(false);
    }
  }, [users]);

  const completeOnboarding = useCallback(
    async (input: OnboardingInput): Promise<UserDTO> => {
      if (!currentUserId) throw new Error('Not authenticated');
      const handleLower = input.handle.trim().toLowerCase();
      const collision = users.find(
        (candidate) => candidate.handle.toLowerCase() === handleLower && candidate.id !== currentUserId,
      );
      if (collision) {
        throw new Error(`@${handleLower} is already taken`);
      }

      let updatedUser: UserDTO | null = null;
      const followSet = new Set(input.followUserIds ?? []);

      setUsers((prev) =>
        prev.map((candidate) => {
          if (candidate.id === currentUserId) {
            updatedUser = {
              ...candidate,
              name: input.name.trim(),
              handle: handleLower,
              bio: input.bio?.trim() ?? '',
              onboarded: true,
              followingCount: candidate.followingCount + followSet.size,
            };
            return updatedUser;
          }
          if (followSet.has(candidate.id) && !candidate.isFollowing) {
            return {
              ...candidate,
              isFollowing: true,
              followersCount: candidate.followersCount + 1,
            };
          }
          return candidate;
        }),
      );

      if (!updatedUser) throw new Error('User not found');
      return updatedUser;
    },
    [currentUserId, users],
  );

  const updateProfile = useCallback(
    async (input: UpdateProfileInput): Promise<UserDTO> => {
      if (!currentUserId) throw new Error('Not authenticated');
      let updated: UserDTO | null = null;
      setUsers((prev) =>
        prev.map((candidate) => {
          if (candidate.id !== currentUserId) return candidate;
          updated = {
            ...candidate,
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            ...(input.bio !== undefined ? { bio: input.bio.trim() } : {}),
          };
          return updated;
        }),
      );
      if (!updated) throw new Error('User not found');
      return updated;
    },
    [currentUserId],
  );

  const toggleFollow = useCallback(
    async (targetUserId: string): Promise<{ following: boolean; followersCount: number }> => {
      if (!currentUserId) throw new Error('Please sign in first');
      if (targetUserId === currentUserId) throw new Error('Cannot follow yourself');

      let result = { following: false, followersCount: 0 };
      setUsers((prev) =>
        prev.map((candidate) => {
          if (candidate.id === targetUserId) {
            const nextFollowing = !candidate.isFollowing;
            const nextFollowers = Math.max(0, candidate.followersCount + (nextFollowing ? 1 : -1));
            result = { following: nextFollowing, followersCount: nextFollowers };
            return {
              ...candidate,
              isFollowing: nextFollowing,
              followersCount: nextFollowers,
            };
          }
          if (candidate.id === currentUserId) {
            return {
              ...candidate,
              followingCount: Math.max(0, candidate.followingCount + (result.following ? 1 : -1)),
            };
          }
          return candidate;
        }),
      );
      return result;
    },
    [currentUserId],
  );

  const getUserByHandle = useCallback(
    (handle: string) => {
      const normalized = handle.toLowerCase().replace(/^@/, '');
      return users.find((candidate) => candidate.handle.toLowerCase() === normalized);
    },
    [users],
  );

  const logout = useCallback(() => {
    setCurrentUserId(null);
  }, []);

  const suggestions = useMemo(
    () =>
      users
        .filter((candidate) => candidate.id !== currentUserId && !candidate.isFollowing)
        .slice(0, 5),
    [users, currentUserId],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      users,
      suggestions,
      loading,
      isAuthenticated: Boolean(user),
      needsOnboarding: Boolean(user && !user.onboarded),
      login,
      signup,
      loginDemo,
      completeOnboarding,
      updateProfile,
      toggleFollow,
      getUserByHandle,
      logout,
    }),
    [
      user,
      users,
      suggestions,
      loading,
      login,
      signup,
      loginDemo,
      completeOnboarding,
      updateProfile,
      toggleFollow,
      getUserByHandle,
      logout,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
