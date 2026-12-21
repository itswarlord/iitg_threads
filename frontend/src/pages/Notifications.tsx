import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Heart, MessageCircle, Repeat2, Sparkles, UserPlus } from 'lucide-react';
import type { NotificationDTO } from '@shared';
import { AvatarBadge } from '../components/common/AvatarBadge';
import { EmptyState } from '../components/common/EmptyState';
import { useToast } from '../components/common/Toast';
import { AppShell } from '../components/layout/AppShell';
import { useAuth } from '../context/AuthContext';
import { useFeed } from '../context/FeedContext';
import { formatRelativeTime } from '../utils/format';

function getNotificationMeta(notification: NotificationDTO, viewerHandle?: string) {
  switch (notification.type) {
    case 'like':
      return {
        icon: <Heart className="h-5 w-5 fill-[#F91880] text-[#F91880]" />,
        text: 'liked your post',
      };
    case 'repost':
      return {
        icon: <Repeat2 className="h-5 w-5 text-[#00BA7C]" />,
        text: 'reposted your post',
      };
    case 'follow':
      return {
        icon: <UserPlus className="h-5 w-5 text-[#1D9BF0]" />,
        text: 'followed you',
      };
    case 'ai_reply':
      return {
        icon: <Sparkles className="h-5 w-5 text-[#1D9BF0]" />,
        text: `replied to ${viewerHandle ? `@${viewerHandle}` : 'your thread'}`,
      };
    case 'reply':
    default:
      return {
        icon: <MessageCircle className="h-5 w-5 text-[#1D9BF0]" />,
        text: `replied to ${viewerHandle ? `@${viewerHandle}` : 'your post'}`,
      };
  }
}

export default function Notifications() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    notifications,
    unreadNotificationsCount,
    notificationsLoading,
    loadNotifications,
    markNotificationsRead,
  } = useFeed();
  const { showToast } = useToast();

  useEffect(() => {
    if (!user) return;
    void loadNotifications().catch((error) => {
      showToast(
        error instanceof Error ? error.message : 'Unable to load notifications',
        'error',
      );
    });
  }, [user?.id, loadNotifications, showToast]);

  const handleMarkAllRead = async () => {
    try {
      await markNotificationsRead();
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Unable to mark notifications read',
        'error',
      );
    }
  };

  const handleNotificationClick = async (notification: NotificationDTO) => {
    if (!notification.read) {
      try {
        await markNotificationsRead([notification.id]);
      } catch (error) {
        showToast(
          error instanceof Error ? error.message : 'Unable to update notification',
          'error',
        );
      }
    }
    if (notification.postId) {
      navigate(`/post/${notification.postId}`);
    } else {
      navigate(`/profile/${notification.actor.handle}`);
    }
  };

  return (
    <AppShell title="Notifications">
      <div className="sticky top-[57px] z-10 flex items-center justify-between border-b border-[#EFF3F4] bg-white/90 px-4 py-3 backdrop-blur-md md:top-0">
        <div>
          <h2 className="text-[20px] font-extrabold text-[#0F1419]">Notifications</h2>
          {unreadNotificationsCount > 0 && (
            <p className="text-[12px] text-[#536471]">{unreadNotificationsCount} unread</p>
          )}
        </div>
        <button
          type="button"
          disabled={unreadNotificationsCount === 0}
          onClick={() => void handleMarkAllRead()}
          className="rounded-full border border-[#CFD9DE] px-3.5 py-1.5 text-[13px] font-bold text-[#0F1419] transition-colors hover:bg-[#EFF3F4] disabled:opacity-40"
        >
          Mark all read
        </button>
      </div>

      {notificationsLoading && notifications.length === 0 ? (
        <div className="p-6 text-center text-[14px] text-[#536471]">Loading notifications…</div>
      ) : notifications.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-6 w-6 text-[#1D9BF0]" />}
          title="Nothing to see here — yet"
          description="Likes, reposts, follows, and @grok replies will appear here."
        />
      ) : (
        <div className="divide-y divide-[#EFF3F4]">
          {notifications.map((item) => {
            const meta = getNotificationMeta(item, user?.handle);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => void handleNotificationClick(item)}
                className={`flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[#F7F9F9] ${
                  item.read ? 'bg-white' : 'bg-[#1D9BF0]/5'
                }`}
              >
                <div className="flex w-10 shrink-0 justify-end pt-1">{meta.icon}</div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <AvatarBadge
                      name={item.actor.name}
                      handle={item.actor.handle}
                      isAI={item.actor.isAI}
                      size="sm"
                    />
                    <div className="flex items-center gap-2 text-[12px] text-[#536471]">
                      <span>{formatRelativeTime(item.createdAt)}</span>
                      {!item.read && (
                        <span
                          className="h-2 w-2 rounded-full bg-[#1D9BF0]"
                          aria-label="Unread notification"
                        />
                      )}
                    </div>
                  </div>

                  <p className="mt-1.5 text-[15px] text-[#0F1419]">
                    <span className="font-bold">{item.actor.name}</span>{' '}
                    <span className="text-[#536471]">@{item.actor.handle}</span> {meta.text}
                  </p>

                  {item.postPreview && (
                    <p className="mt-1 line-clamp-2 text-[14px] text-[#536471]">
                      {item.postPreview}
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}
