import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useInRouterContext } from 'react-router-dom';
import { ToastProvider, useHasToast } from './components/common/Toast';
import { AuthProvider, useAuth, useOptionalAuth } from './context/AuthContext';
import { FeedProvider, useOptionalFeed } from './context/FeedContext';
import Auth from './pages/Auth';
import Bookmarks from './pages/Bookmarks';
import Explore from './pages/Explore';
import Grok from './pages/Grok';
import Home from './pages/Home';
import Notifications from './pages/Notifications';
import Onboarding from './pages/Onboarding';
import PostDetail from './pages/PostDetail';
import Profile from './pages/Profile';

function BootLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-white text-[14px] text-[#536471]">
      Loading…
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { initializing, isAuthenticated, needsOnboarding } = useAuth();
  if (initializing) return <BootLoader />;
  if (!isAuthenticated) return <Navigate to="/auth" replace />;
  if (needsOnboarding) return <Navigate to="/onboarding" replace />;
  return <>{children}</>;
}

function RequireOnboarding({ children }: { children: ReactNode }) {
  const { initializing, isAuthenticated, needsOnboarding } = useAuth();
  if (initializing) return <BootLoader />;
  if (!isAuthenticated) return <Navigate to="/auth" replace />;
  if (!needsOnboarding) return <Navigate to="/home" replace />;
  return <>{children}</>;
}

function PublicOrOnboarded({ children }: { children: ReactNode }) {
  const { initializing, isAuthenticated, needsOnboarding } = useAuth();
  if (initializing) return <BootLoader />;
  if (isAuthenticated && needsOnboarding) {
    return <Navigate to="/onboarding" replace />;
  }
  return <>{children}</>;
}

function AuthRoute() {
  const { initializing, isAuthenticated, needsOnboarding } = useAuth();
  if (initializing) return <BootLoader />;
  if (isAuthenticated) {
    return <Navigate to={needsOnboarding ? '/onboarding' : '/home'} replace />;
  }
  return <Auth />;
}

function RootRedirect() {
  const { initializing, isAuthenticated, needsOnboarding } = useAuth();
  if (initializing) return <BootLoader />;
  if (!isAuthenticated) return <Navigate to="/auth" replace />;
  return <Navigate to={needsOnboarding ? '/onboarding' : '/home'} replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<RootRedirect />} />
      <Route path="/auth" element={<AuthRoute />} />
      <Route
        path="/onboarding"
        element={
          <RequireOnboarding>
            <Onboarding />
          </RequireOnboarding>
        }
      />
      <Route
        path="/home"
        element={
          <RequireAuth>
            <Home />
          </RequireAuth>
        }
      />
      <Route
        path="/post/:id"
        element={
          <PublicOrOnboarded>
            <PostDetail />
          </PublicOrOnboarded>
        }
      />
      <Route
        path="/explore"
        element={
          <PublicOrOnboarded>
            <Explore />
          </PublicOrOnboarded>
        }
      />
      <Route
        path="/notifications"
        element={
          <RequireAuth>
            <Notifications />
          </RequireAuth>
        }
      />
      <Route
        path="/bookmarks"
        element={
          <RequireAuth>
            <Bookmarks />
          </RequireAuth>
        }
      />
      <Route
        path="/profile/:handle"
        element={
          <PublicOrOnboarded>
            <Profile />
          </PublicOrOnboarded>
        }
      />
      <Route
        path="/grok"
        element={
          <PublicOrOnboarded>
            <Grok />
          </PublicOrOnboarded>
        }
      />
      <Route path="*" element={<RootRedirect />} />
    </Routes>
  );
}

export default function App() {
  const inRouter = useInRouterContext();
  const hasToast = useHasToast();
  const hasAuth = Boolean(useOptionalAuth());
  const hasFeed = Boolean(useOptionalFeed());

  let tree: ReactNode = <AppRoutes />;
  if (!hasFeed) tree = <FeedProvider>{tree}</FeedProvider>;
  if (!hasAuth) tree = <AuthProvider>{tree}</AuthProvider>;
  if (!hasToast) tree = <ToastProvider>{tree}</ToastProvider>;
  if (!inRouter) tree = <BrowserRouter>{tree}</BrowserRouter>;

  return tree;
}
