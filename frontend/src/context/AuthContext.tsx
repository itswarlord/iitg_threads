import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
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
  const usersRef = useRef<UserDTO[]>(users);
  usersRef.current = users;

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

  const commitUsers = useCallback((nextUsers: UserDTO[]) => {
    usersRef.current = nextUsers;
    setUsers(nextUsers);
  }, []);

  const login = useCallback(
    async (username: string, password: string): Promise<UserDTO> => {
      if (!password.trim()) {
        throw new Error('Password is required');
      }
      const normalized = username.trim().toLowerCase().replace(/^@/, '');
      const matched = usersRef.current.find(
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
    [],
  );

  const signup = useCallback(
    async (username: string, password: string): Promise<UserDTO> => {
      if (password.length < 6) {
        throw new Error('Password must be at least 6 characters');
      }
      const normalized = username.trim().toLowerCase();
      if (usersRef.current.some((candidate) => candidate.username.toLowerCase() === normalized)) {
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
      commitUsers([...usersRef.current, created]);
      setCurrentUserId(created.id);
      return created;
    },
    [commitUsers],
  );

  const loginDemo = useCallback(async (): Promise<UserDTO> => {
    setLoading(true);
    try {
      const demo =
        usersRef.current.find((candidate) => candidate.handle === 'iitg_dev') ??
        usersRef.current[0];
      setCurrentUserId(demo.id);
      return demo;
    } finally {
      setLoading(false);
    }
  }, []);

  const completeOnboarding = useCallback(
    async (input: OnboardingInput): Promise<UserDTO> => {
      if (!currentUserId) throw new Error('Not authenticated');
      const latestUsers = usersRef.current;
      const activeUser = latestUsers.find((candidate) => candidate.id === currentUserId);
      if (!activeUser) throw new Error('User not found');

      const handleLower = input.handle.trim().toLowerCase();
      const collision = latestUsers.find(
        (candidate) =>
          candidate.handle.toLowerCase() === handleLower && candidate.id !== currentUserId,
      );
      if (collision) {
        throw new Error(`@${handleLower} is already taken`);
      }

      const followSet = new Set(
        (input.followUserIds ?? []).filter((id) => id !== currentUserId),
      );
      const newlyFollowedCount = latestUsers.filter(
        (candidate) => followSet.has(candidate.id) && !candidate.isFollowing,
      ).length;

      const updatedUser: UserDTO = {
        ...activeUser,
        name: input.name.trim(),
        handle: handleLower,
        bio: input.bio?.trim() ?? '',
        onboarded: true,
        followingCount: activeUser.followingCount + newlyFollowedCount,
      };

      const nextUsers = latestUsers.map((candidate) => {
        if (candidate.id === currentUserId) {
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
      });

      commitUsers(nextUsers);
      return updatedUser;
    },
    [currentUserId, commitUsers],
  );

  const updateProfile = useCallback(
    async (input: UpdateProfileInput): Promise<UserDTO> => {
      if (!currentUserId) throw new Error('Not authenticated');
      const latestUsers = usersRef.current;
      const activeUser = latestUsers.find((candidate) => candidate.id === currentUserId);
      if (!activeUser) throw new Error('User not found');

      const updatedUser: UserDTO = {
        ...activeUser,
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.bio !== undefined ? { bio: input.bio.trim() } : {}),
      };

      commitUsers(
        latestUsers.map((candidate) =>
          candidate.id === currentUserId ? updatedUser : candidate,
        ),
      );
      return updatedUser;
    },
    [currentUserId, commitUsers],
  );

  const toggleFollow = useCallback(
    async (targetUserId: string): Promise<{ following: boolean; followersCount: number }> => {
      if (!currentUserId) throw new Error('Please sign in first');
      if (targetUserId === currentUserId) throw new Error('Cannot follow yourself');

      const latestUsers = usersRef.current;
      const targetUser = latestUsers.find((candidate) => candidate.id === targetUserId);
      if (!targetUser) throw new Error('User not found');

      const nextFollowing = !targetUser.isFollowing;
      const nextFollowers = Math.max(0, targetUser.followersCount + (nextFollowing ? 1 : -1));
      const delta = nextFollowing ? 1 : -1;

      const nextUsers = latestUsers.map((candidate) => {
        if (candidate.id === targetUserId) {
          return {
            ...candidate,
            isFollowing: nextFollowing,
            followersCount: nextFollowers,
          };
        }
        if (candidate.id === currentUserId) {
          return {
            ...candidate,
            followingCount: Math.max(0, candidate.followingCount + delta),
          };
        }
        return candidate;
      });

      commitUsers(nextUsers);
      return { following: nextFollowing, followersCount: nextFollowers };
    },
    [currentUserId, commitUsers],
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

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}
