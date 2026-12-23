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
import type { OnboardingInput, RollLookupDTO, UpdateProfileInput, UserDTO } from '@shared';
import { ApiError, apiRequest, getStoredUserId, setStoredUserId } from '../api/client';

interface AuthContextValue {
  user: UserDTO | null;
  suggestions: UserDTO[];
  initializing: boolean;
  loading: boolean;
  isAuthenticated: boolean;
  needsOnboarding: boolean;
  login: (username: string, password: string) => Promise<UserDTO>;
  signup: (rollNumber: string, username: string, password: string) => Promise<UserDTO>;
  lookupRoll: (rollNumber: string) => Promise<RollLookupDTO>;
  loginDemo: () => Promise<UserDTO>;
  completeOnboarding: (input: OnboardingInput) => Promise<UserDTO>;
  updateProfile: (input: UpdateProfileInput) => Promise<UserDTO>;
  toggleFollow: (
    targetUserId: string,
    currentFollowing?: boolean,
  ) => Promise<{ following: boolean; followersCount: number }>;
  refreshSuggestions: () => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [suggestions, setSuggestions] = useState<UserDTO[]>([]);
  const [initializing, setInitializing] = useState<boolean>(() => Boolean(getStoredUserId()));
  const [loading, setLoading] = useState(false);

  const userRef = useRef<UserDTO | null>(user);
  userRef.current = user;
  const suggestionsRef = useRef<UserDTO[]>(suggestions);
  suggestionsRef.current = suggestions;
  const inFlightFollowsRef = useRef<
    Map<string, Promise<{ following: boolean; followersCount: number }>>
  >(new Map());

  const refreshSuggestions = useCallback(async () => {
    if (!getStoredUserId()) {
      setSuggestions([]);
      return;
    }
    try {
      const res = await apiRequest<{ users: UserDTO[] }>('/api/users/suggestions?limit=6');
      setSuggestions(res.users);
    } catch {
      // Suggestions are auxiliary; avoid breaking primary auth flows
    }
  }, []);

  useEffect(() => {
    const storedId = getStoredUserId();
    if (!storedId) {
      setInitializing(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await apiRequest<{ user: UserDTO }>('/api/auth/me');
        if (cancelled) return;
        setUser(res.user);
        setStoredUserId(res.user.id);
        await refreshSuggestions();
      } catch (err) {
        if (cancelled) return;
        if (
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403 || err.status === 404)
        ) {
          setStoredUserId(null);
          setUser(null);
          setSuggestions([]);
        }
      } finally {
        if (!cancelled) {
          setInitializing(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [refreshSuggestions]);

  const login = useCallback(
    async (username: string, password: string): Promise<UserDTO> => {
      const res = await apiRequest<{ user: UserDTO }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setStoredUserId(res.user.id);
      setUser(res.user);
      await refreshSuggestions();
      return res.user;
    },
    [refreshSuggestions],
  );

  const lookupRoll = useCallback(async (rollNumber: string): Promise<RollLookupDTO> => {
    const normalized = rollNumber.trim().toUpperCase();
    return apiRequest<RollLookupDTO>(`/api/auth/roll/${encodeURIComponent(normalized)}`);
  }, []);

  const signup = useCallback(
    async (rollNumber: string, username: string, password: string): Promise<UserDTO> => {
      const normalizedRoll = rollNumber.trim().toUpperCase();
      const res = await apiRequest<{ user: UserDTO }>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({ rollNumber: normalizedRoll, username, password }),
      });
      setStoredUserId(res.user.id);
      setUser(res.user);
      await refreshSuggestions();
      return res.user;
    },
    [refreshSuggestions],
  );

  const loginDemo = useCallback(async (): Promise<UserDTO> => {
    setLoading(true);
    try {
      return await login('iitg_dev', 'password123');
    } finally {
      setLoading(false);
    }
  }, [login]);

  const completeOnboarding = useCallback(
    async (input: OnboardingInput): Promise<UserDTO> => {
      const res = await apiRequest<{ user: UserDTO }>('/api/users/onboarding', {
        method: 'PUT',
        body: JSON.stringify(input),
      });
      setUser(res.user);
      await refreshSuggestions();
      return res.user;
    },
    [refreshSuggestions],
  );

  const updateProfile = useCallback(async (input: UpdateProfileInput): Promise<UserDTO> => {
    const res = await apiRequest<{ user: UserDTO }>('/api/users/profile', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
    setUser(res.user);
    return res.user;
  }, []);

  const toggleFollow = useCallback(
    (
      targetUserId: string,
      currentFollowing?: boolean,
    ): Promise<{ following: boolean; followersCount: number }> => {
      const currentUser = userRef.current;
      if (!currentUser) return Promise.reject(new Error('Please sign in first'));
      if (targetUserId === currentUser.id) {
        return Promise.reject(new Error('You cannot follow yourself'));
      }

      const existing = inFlightFollowsRef.current.get(targetUserId);
      if (existing) return existing;

      const actorId = currentUser.id;
      const inSuggestions = suggestionsRef.current.find((candidate) => candidate.id === targetUserId);
      const wasFollowing =
        currentFollowing !== undefined ? currentFollowing : Boolean(inSuggestions?.isFollowing);
      const nextFollowing = !wasFollowing;
      const optimisticDelta = nextFollowing ? 1 : -1;

      setUser((curr) =>
        curr && curr.id === actorId
          ? { ...curr, followingCount: Math.max(0, curr.followingCount + optimisticDelta) }
          : curr,
      );
      setSuggestions((curr) =>
        curr.map((candidate) =>
          candidate.id === targetUserId
            ? {
                ...candidate,
                isFollowing: nextFollowing,
                followersCount: Math.max(0, candidate.followersCount + optimisticDelta),
              }
            : candidate,
        ),
      );

      let request!: Promise<{ following: boolean; followersCount: number }>;
      request = (async () => {
        try {
          const res = await apiRequest<{ following: boolean; followersCount: number }>(
            `/api/users/${targetUserId}/follow`,
            { method: 'POST' },
          );
          const correctionDelta = (res.following ? 1 : 0) - (nextFollowing ? 1 : 0);
          if (correctionDelta !== 0) {
            setUser((curr) =>
              curr && curr.id === actorId
                ? { ...curr, followingCount: Math.max(0, curr.followingCount + correctionDelta) }
                : curr,
            );
          }
          setSuggestions((curr) =>
            curr.map((candidate) =>
              candidate.id === targetUserId
                ? {
                    ...candidate,
                    isFollowing: res.following,
                    followersCount: res.followersCount,
                  }
                : candidate,
            ),
          );
          return res;
        } catch (err) {
          setUser((curr) =>
            curr && curr.id === actorId
              ? { ...curr, followingCount: Math.max(0, curr.followingCount - optimisticDelta) }
              : curr,
          );
          setSuggestions((curr) =>
            curr.map((candidate) =>
              candidate.id === targetUserId
                ? {
                    ...candidate,
                    isFollowing: wasFollowing,
                    followersCount: Math.max(0, candidate.followersCount - optimisticDelta),
                  }
                : candidate,
            ),
          );
          throw err;
        } finally {
          if (inFlightFollowsRef.current.get(targetUserId) === request) {
            inFlightFollowsRef.current.delete(targetUserId);
          }
        }
      })();

      inFlightFollowsRef.current.set(targetUserId, request);
      return request;
    },
    [],
  );

  const logout = useCallback(() => {
    inFlightFollowsRef.current.clear();
    setStoredUserId(null);
    setUser(null);
    setSuggestions([]);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      suggestions,
      initializing,
      loading,
      isAuthenticated: Boolean(user),
      needsOnboarding: Boolean(user && !user.onboarded),
      login,
      signup,
      lookupRoll,
      loginDemo,
      completeOnboarding,
      updateProfile,
      toggleFollow,
      refreshSuggestions,
      logout,
    }),
    [
      user,
      suggestions,
      initializing,
      loading,
      login,
      signup,
      lookupRoll,
      loginDemo,
      completeOnboarding,
      updateProfile,
      toggleFollow,
      refreshSuggestions,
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
