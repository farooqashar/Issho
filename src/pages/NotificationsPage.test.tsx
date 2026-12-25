/**
 * src/pages/NotificationsPage.test.tsx
 *
 * The page redirects signed-out visitors, so it has to wait on
 * `initializing` — the same bug SettingsPage once had. Also covers rows,
 * the empty state, unread controls, and profile query failures.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders, testUser } from "../test/renderWithProviders";
import { makeNotification } from "../test/factories";
import {
  fetchNotifications,
  fetchUnreadNotificationCount,
} from "../services/supabase/notifications";
import { getProfileById } from "../services/supabase/profiles";
import { NotificationsPage } from "./NotificationsPage";

vi.mock("../supabase-client", () => ({ default: {} }));

vi.mock("../services/supabase/profiles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/supabase/profiles")>()),
  getProfileById: vi.fn(async () => ({
    id: "user-1",
    username: "javi",
    bio: null,
    avatar_url: null,
    created_at: "2026-01-01T00:00:00.000Z",
  })),
}));

vi.mock("../services/supabase/notifications", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../services/supabase/notifications")
  >()),
  fetchNotifications: vi.fn(),
  fetchUnreadNotificationCount: vi.fn(),
}));

const renderAt = (auth: Parameters<typeof renderWithProviders>[1]) =>
  renderWithProviders(<NotificationsPage />, {
    ...auth,
    route: "/notifications",
    path: "/notifications",
  });

const signedIn = { auth: { user: testUser(), initializing: false } };

beforeEach(() => {
  vi.mocked(getProfileById).mockClear();
  vi.mocked(fetchNotifications).mockResolvedValue([]);
  vi.mocked(fetchUnreadNotificationCount).mockResolvedValue(0);
});

describe("NotificationsPage auth guard", () => {
  it("waits instead of redirecting while the session is still resolving", () => {
    const { location } = renderAt({
      auth: { user: null, initializing: true },
    });

    expect(location.pathname).toBe("/notifications");
  });

  it("redirects to /signin once we know there is no session", () => {
    const { location } = renderAt({
      auth: { user: null, initializing: false },
    });

    expect(location.pathname).toBe("/signin");
    expect(fetchNotifications).not.toHaveBeenCalled();
  });
});

describe("NotificationsPage content", () => {
  it.each([
    ["rejects", new Error("Request failed"), "Could not load your profile."],
    ["returns no row", null, "We couldn't find a profile for this account."],
  ])("offers a retry when the profile query %s", async (_, error, message) => {
    const fetchProfile = vi.mocked(getProfileById);
    if (error) fetchProfile.mockRejectedValueOnce(error);
    else fetchProfile.mockResolvedValueOnce(null);

    const { container } = renderAt(signedIn);

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(container.querySelector(".animate-pulse")).not.toBeInTheDocument();
    expect(fetchProfile).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("No notifications yet")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetchProfile).toHaveBeenCalledTimes(2);
  });

  it("shows the empty state, with nothing to mark read", async () => {
    renderAt(signedIn);

    expect(await screen.findByText("No notifications yet")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Mark all as read" })
    ).not.toBeInTheDocument();
  });

  it("renders a row as a link to what it is about", async () => {
    vi.mocked(fetchNotifications).mockResolvedValue([makeNotification()]);
    vi.mocked(fetchUnreadNotificationCount).mockResolvedValue(1);

    renderAt(signedIn);

    const row = await screen.findByRole("link", {
      name: /mika liked your review of Frieren/,
    });
    expect(row).toHaveAttribute("href", "/entry/entry-1");
    expect(screen.getByText("1 unread")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Mark all as read" })
    ).toBeInTheDocument();
  });

  it("sends a friend request to the viewer's own Friends page", async () => {
    vi.mocked(fetchNotifications).mockResolvedValue([
      makeNotification({
        type: "friend_request",
        entry: null,
        entry_id: null,
        friendship_id: "f-1",
      }),
    ]);

    renderAt(signedIn);

    expect(
      await screen.findByRole("link", {
        name: /mika sent you a friend request/,
      })
    ).toHaveAttribute("href", "/profile/javi/friends");
  });
});
