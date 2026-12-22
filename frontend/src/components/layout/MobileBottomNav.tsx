import { NavLink } from 'react-router-dom';
import { Bell, Bookmark, Feather, Home, Search, Sparkles, User } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useFeed } from '../../context/FeedContext';

interface MobileBottomNavProps {
  onComposeClick: () => void;
}

export function MobileBottomNav({ onComposeClick }: MobileBottomNavProps) {
  const { user } = useAuth();
  const { unreadNotificationsCount } = useFeed();

  const links = [
    { to: '/home', label: 'Home', icon: Home, end: true },
    { to: '/explore', label: 'Explore', icon: Search },
    { to: '/grok', label: 'Grok', icon: Sparkles },
    {
      to: '/notifications',
      label: 'Notifications',
      icon: Bell,
      badge: unreadNotificationsCount,
    },
    { to: '/bookmarks', label: 'Bookmarks', icon: Bookmark },
    {
      to: user ? `/profile/${user.handle}` : '/auth',
      label: 'Profile',
      icon: User,
    },
  ];

  return (
    <>
      <button
        type="button"
        onClick={onComposeClick}
        aria-label="Create post"
        className="fixed bottom-16 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[#1D9BF0] text-white shadow-lg transition-colors hover:bg-[#1A8CD8] md:hidden"
      >
        <Feather className="h-6 w-6" />
      </button>

      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-30 flex h-14 items-center justify-around border-t border-[#EFF3F4] bg-white/95 backdrop-blur-sm md:hidden"
      >
        {links.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.label}
              to={item.to}
              end={item.end}
              aria-label={item.label}
              className={({ isActive }) =>
                `relative flex h-full flex-1 items-center justify-center ${
                  isActive ? 'text-[#0F1419]' : 'text-[#536471]'
                }`
              }
            >
              {({ isActive }) => (
                <span className="relative">
                  <Icon className="h-[22px] w-[22px] sm:h-6 sm:w-6" strokeWidth={isActive ? 2.5 : 2} />
                  {item.badge ? (
                    <span className="absolute -right-1.5 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#1D9BF0] px-1 text-[10px] font-bold text-white">
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  ) : null}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>
    </>
  );
}
