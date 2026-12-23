import { NavLink, useNavigate } from 'react-router-dom';
import {
  Bell,
  Bookmark,
  Feather,
  Home,
  LogOut,
  Search,
  Sparkles,
  User,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useFeed } from '../../context/FeedContext';
import { AvatarBadge } from '../common/AvatarBadge';

interface LeftSidebarProps {
  onComposeClick: () => void;
}

export function LeftSidebar({ onComposeClick }: LeftSidebarProps) {
  const { user, logout } = useAuth();
  const { unreadNotificationsCount } = useFeed();
  const navigate = useNavigate();

  const navItems = [
    { to: '/home', label: 'Home', icon: Home, end: true },
    { to: '/explore', label: 'Explore', icon: Search },
    {
      to: '/notifications',
      label: 'Notifications',
      icon: Bell,
      badge: unreadNotificationsCount,
    },
    { to: '/bookmarks', label: 'Bookmarks', icon: Bookmark },
    { to: '/grok', label: 'Grok', icon: Sparkles },
    {
      to: user ? `/profile/${user.handle}` : '/auth',
      label: 'Profile',
      icon: User,
    },
  ];

  return (
    <aside className="hidden md:flex md:w-[88px] xl:w-[275px] shrink-0 flex-col justify-between px-2 xl:px-3 py-3 sticky top-0 h-screen">
      <div className="flex flex-col items-center xl:items-start gap-1">
        <button
          type="button"
          onClick={() => navigate('/home')}
          aria-label="IITG Threads Home"
          className="mb-2 flex h-12 w-12 items-center justify-center rounded-full text-[#0F1419] transition-colors hover:bg-[#EFF3F4] xl:w-auto xl:gap-2.5 xl:px-3"
        >
          <svg viewBox="0 0 24 24" className="h-7 w-7 shrink-0 fill-current" aria-hidden="true">
            <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
          </svg>
          <span className="hidden text-[19px] font-extrabold tracking-tight text-[#0F1419] xl:inline">
            IITG Threads
          </span>
        </button>

        <nav className="flex w-full flex-col items-center xl:items-stretch gap-1" aria-label="Primary">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.label}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `group flex items-center justify-center xl:justify-start gap-5 rounded-full px-3.5 py-3 text-[19px] transition-colors hover:bg-[#EFF3F4] ${
                    isActive ? 'font-bold text-[#0F1419]' : 'font-normal text-[#0F1419]'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span className="relative">
                      <Icon className="h-[26px] w-[26px]" strokeWidth={isActive ? 2.5 : 2} />
                      {item.badge ? (
                        <span className="absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#1D9BF0] px-1 text-[11px] font-bold text-white">
                          {item.badge > 99 ? '99+' : item.badge}
                        </span>
                      ) : null}
                    </span>
                    <span className="hidden xl:inline">{item.label}</span>
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={onComposeClick}
          className="mt-4 flex h-12 w-12 xl:h-[52px] xl:w-[90%] items-center justify-center rounded-full bg-[#1D9BF0] text-[17px] font-bold text-white shadow-sm transition-colors hover:bg-[#1A8CD8]"
          aria-label="New post"
        >
          <Feather className="h-6 w-6 xl:hidden" />
          <span className="hidden xl:inline">Post</span>
        </button>
      </div>

      {user ? (
        <div className="flex flex-col xl:flex-row items-center justify-center xl:justify-between gap-1.5 xl:gap-2 rounded-full p-2 xl:p-2.5 transition-colors hover:bg-[#EFF3F4]">
          <button
            type="button"
            onClick={() => navigate(`/profile/${user.handle}`)}
            className="flex min-w-0 items-center gap-3 text-left"
          >
            <AvatarBadge name={user.name} handle={user.handle} isAI={user.isAI} size="md" />
            <div className="hidden min-w-0 xl:block">
              <div className="truncate text-[15px] font-bold text-[#0F1419]">{user.name}</div>
              <div className="truncate text-[14px] text-[#536471]">@{user.handle}</div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => {
              logout();
              navigate('/auth');
            }}
            aria-label="Log out"
            title="Log out"
            className="flex rounded-full p-2 text-[#536471] transition-colors hover:bg-white hover:text-[#F4212E]"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => navigate('/auth')}
          className="mb-2 rounded-full border border-[#CFD9DE] bg-white px-4 py-2.5 text-[15px] font-bold text-[#0F1419] transition-colors hover:bg-[#EFF3F4]"
        >
          <span className="hidden xl:inline">Sign in</span>
          <User className="h-5 w-5 xl:hidden" />
        </button>
      )}
    </aside>
  );
}
