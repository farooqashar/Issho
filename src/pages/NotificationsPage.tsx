/**
 * src/pages/NotificationsPage.tsx
 *
 * Every recent notification, paginated — where the navbar bell's "See all"
 * leads, and where the bell itself leads on a phone.
 */
import { Navigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { CheckCheckIcon } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import {
  useMarkNotificationsRead,
  useNotifications,
  useUnreadNotificationCount,
} from "../hooks/useNotifications";
import { useUrlPage } from "../hooks/useUrlPage";
import { getProfileById, profileQueryKey } from "../services/supabase/profiles";
import { NOTIFICATIONS_PER_PAGE } from "../constants/notifications";
import {
  NotificationList,
  NotificationListSkeleton,
  NotificationsEmpty,
} from "../components/NotificationList";
import { Banner } from "../components/ui/Banner";
import { Button } from "../components/ui/Button";
import { Pagination } from "../components/ui/Pagination";
import { cn, page, surface, text } from "../styles/tokens";

export const NotificationsPage = () => {
  const { user, initializing } = useAuth();

  const profileQuery = useQuery({
    queryKey: profileQueryKey(user?.id),
    queryFn: () => getProfileById(user!.id),
    enabled: Boolean(user),
  });
  const { data: profile } = profileQuery;
  const { data: notifications, isError, error } = useNotifications();
  const { data: unreadCount } = useUnreadNotificationCount();
  const { markRead, markAllRead, isMarkingAllRead } =
    useMarkNotificationsRead();

  // `undefined` until the list lands, so a Back nav's ?page=2 isn't clamped
  // away against an empty list.
  const { pageNumber, pageCount, pageItems, goPrev, goNext } = useUrlPage(
    notifications,
    NOTIFICATIONS_PER_PAGE
  );

  // Only once we know there is no session — on the indeterminate first paint
  // a signed-in visitor would be bounced to /signin and then on to "/".
  if (!initializing && !user) return <Navigate to="/signin" replace />;

  let content: React.ReactNode;
  // Only with nothing to show: a failed poll keeps the list it already had.
  if (isError && !notifications) {
    content = (
      <Banner
        message={
          error instanceof Error
            ? error.message
            : "Could not load your notifications."
        }
      />
    );
  } else if (!profile && (profileQuery.isError || profile === null)) {
    content = (
      <Banner
        message={
          profileQuery.isError
            ? "Could not load your profile."
            : "We couldn't find a profile for this account."
        }
        action={{
          label: "Try again",
          onClick: () => void profileQuery.refetch(),
          disabled: profileQuery.isFetching,
        }}
      />
    );
  } else if (!notifications || !profile) {
    content = (
      <div className={cn(surface.card, "overflow-hidden")}>
        <NotificationListSkeleton variant="comfortable" rows={6} />
      </div>
    );
  } else if (notifications.length === 0) {
    content = (
      <div className={surface.card}>
        <NotificationsEmpty variant="comfortable" />
      </div>
    );
  } else {
    content = (
      <>
        <div className={cn(surface.card, "overflow-hidden")}>
          <NotificationList
            notifications={pageItems}
            viewerUsername={profile.username}
            variant="comfortable"
            onSelect={markRead}
          />
        </div>
        <Pagination
          pageNumber={pageNumber}
          pageCount={pageCount}
          onPrevPage={goPrev}
          onNextPage={goNext}
          className="mt-6"
        />
      </>
    );
  }

  return (
    <div className="mx-auto max-w-3xl pb-12">
      <header
        className={cn(
          page.header,
          "flex flex-wrap items-end justify-between gap-4"
        )}
      >
        <div>
          <p className={text.eyebrow}>Activity</p>
          <h1 className={cn(text.pageTitle, "mt-2")}>Notifications</h1>
          <p className={text.pageSubtitle}>
            Likes, comments and friend requests from your friends.
          </p>
        </div>

        {!!unreadCount && (
          <div className="flex items-center gap-4">
            <span className="font-mono text-xs tracking-widest text-content-muted uppercase">
              {unreadCount} unread
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={CheckCheckIcon}
              loading={isMarkingAllRead}
              onClick={markAllRead}
            >
              Mark all as read
            </Button>
          </div>
        )}
      </header>

      {content}
    </div>
  );
};
