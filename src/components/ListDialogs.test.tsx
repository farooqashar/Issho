import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ModalShell } from "./ModalShell";
import { ProfileListItem } from "./ProfileListItem";
import { ListStatusButton } from "./ListStatusButton";
import { SeasonsCompletedPrompt } from "./SeasonsCompletedPrompt";
import { makeFranchise, makeFranchiseListEntry } from "../test/factories";
import { renderWithProviders, testUser } from "../test/renderWithProviders";
import { buildProfileListCards } from "../utils/listEntries";
import {
  fetchUserListEntries,
  getListEntry,
  updateListEntry,
} from "../services/supabase/userLists";
import { fetchFranchiseMembers } from "../services/supabase/franchises";
import { getProfileById } from "../services/supabase/profiles";

vi.mock("../supabase-client", () => ({ default: {} }));
vi.mock("../services/supabase/userLists", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/supabase/userLists")>()),
  fetchUserListEntries: vi.fn(),
  getListEntry: vi.fn(),
  updateListEntry: vi.fn(),
}));
vi.mock("../services/supabase/franchises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/supabase/franchises")>()),
  fetchFranchiseMembers: vi.fn(),
}));
vi.mock("../services/supabase/profiles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/supabase/profiles")>()),
  getProfileById: vi.fn(),
}));

const franchiseKey = 77;
const franchiseTitle = "Example series";
const entry = makeFranchiseListEntry({ franchise_key: franchiseKey });
const [card] = buildProfileListCards(
  [entry],
  [
    makeFranchise({
      anilist_root_id: franchiseKey,
      display_title: franchiseTitle,
    }),
  ]
);
const auth = { user: testUser() };

const openEditor = async (user: ReturnType<typeof userEvent.setup>) => {
  renderWithProviders(<ProfileListItem card={card} isOwnProfile />, { auth });
  const opener = screen.getByRole("button", {
    name: `Edit your entry for ${franchiseTitle}`,
  });
  await user.click(opener);
  const dialog = screen.getByRole("dialog", { name: franchiseTitle });
  return { dialog, opener, controls: within(dialog) };
};

beforeEach(() => {
  vi.mocked(fetchUserListEntries).mockResolvedValue([]);
  vi.mocked(fetchFranchiseMembers).mockResolvedValue([]);
  vi.mocked(getProfileById).mockResolvedValue(null);
  vi.mocked(getListEntry).mockResolvedValue(entry);
  vi.mocked(updateListEntry).mockResolvedValue({
    ...entry,
    status: "completed",
  });
});

describe("list dialog focus", () => {
  it("labels the editor, focuses its first control, wraps in both directions, and restores focus on Escape", async () => {
    const user = userEvent.setup();
    const { dialog, opener, controls } = await openEditor(user);
    const heading = controls.getByRole("heading", { name: franchiseTitle });
    const first = controls.getByRole("button", { name: "Close" });
    const last = controls.getByRole("button", { name: "Remove series" });

    expect(dialog).toHaveAttribute("aria-labelledby", heading.id);
    expect(first).toHaveFocus();
    await user.tab({ shift: true });
    expect(last).toHaveFocus();
    await user.tab();
    expect(first).toHaveFocus();
    await user.tab();
    expect(controls.getAllByRole("radio")[0]).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(dialog).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it("focuses the seasons prompt on handoff and restores only to the original Edit button", async () => {
    const user = userEvent.setup();
    const { dialog, opener, controls } = await openEditor(user);
    const restore = vi.spyOn(opener, "focus");
    await user.click(controls.getByRole("radio", { name: /^Completed/ }));
    const save = controls.getByRole("button", { name: "Save changes" });
    await user.click(save);

    const prompt = await screen.findByRole("dialog", { name: "Nice one" });
    const promptControls = within(prompt);
    const heading = promptControls.getByRole("heading", { name: "Nice one" });
    const yes = promptControls.getByRole("button", {
      name: "Yes, mark seasons",
    });
    const no = promptControls.getByRole("button", { name: "No, leave them" });
    expect(dialog).not.toBeInTheDocument();
    expect(save).not.toBeInTheDocument();
    expect(restore).not.toHaveBeenCalled();
    expect(prompt).toHaveAttribute("aria-labelledby", heading.id);
    expect(yes).toHaveFocus();
    await user.tab({ shift: true });
    expect(no).toHaveFocus();
    await user.tab();
    expect(yes).toHaveFocus();
    await user.click(no);
    expect(opener).toHaveFocus();
  });

  it("restores the series status button after its dropdown opens the standalone prompt", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ListStatusButton
        target={{ kind: "franchise", franchise_key: franchiseKey }}
        media="anime"
        franchiseTitle={franchiseTitle}
      />,
      { auth }
    );
    const opener = await screen.findByRole("button", {
      name: "Series: Watching",
    });
    await user.click(opener);
    const option = screen.getByRole("button", { name: "Completed" });
    await user.click(option);
    const prompt = await screen.findByRole("dialog", { name: "Nice one" });
    expect(option).not.toBeInTheDocument();
    expect(
      within(prompt).getByRole("button", { name: "Yes, mark seasons" })
    ).toHaveFocus();
    await user.click(
      within(prompt).getByRole("button", { name: "No, leave them" })
    );
    expect(opener).toHaveFocus();
  });

  it("skips controls disabled during a save and preserves the pending Escape guard after a failed save", async () => {
    const user = userEvent.setup();
    let rejectSave!: (error: Error) => void;
    vi.mocked(updateListEntry).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectSave = reject;
      })
    );
    const { dialog, opener, controls } = await openEditor(user);
    await user.click(controls.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(controls.getByRole("button", { name: "Saving..." })).toBeDisabled()
    );
    await user.keyboard("{Escape}");
    expect(dialog).toBeInTheDocument();
    const first = controls.getByRole("button", { name: "Close" });
    act(() => first.focus());
    await user.tab({ shift: true });
    expect(controls.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await user.tab();
    expect(first).toHaveFocus();

    rejectSave(new Error("Save failed"));
    expect(
      await controls.findByText("Error updating entry. Please try again.")
    ).toBeVisible();
    await user.tab({ shift: true });
    expect(
      controls.getByRole("button", { name: "Remove series" })
    ).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(opener).toHaveFocus();
  });

  it("keeps focus on the dialog when there are no tabbable controls", async () => {
    const user = userEvent.setup();
    render(
      <>
        <button>Outside</button>
        <ModalShell
          labelledBy="empty-title"
          onClose={vi.fn()}
          panelClassName=""
        >
          <h2 id="empty-title">Empty dialog</h2>
          <button disabled>Unavailable</button>
          <div hidden>
            <button>Hidden</button>
          </div>
        </ModalShell>
      </>
    );
    const dialog = screen.getByRole("dialog", { name: "Empty dialog" });
    expect(dialog).toHaveFocus();
    await user.tab();
    expect(dialog).toHaveFocus();
    await user.tab({ shift: true });
    expect(dialog).toHaveFocus();
  });

  it.each(["disconnected", "navigating away"])(
    "does not restore focus when the opener is %s",
    (scenario) => {
      const opener = document.createElement("button");
      document.body.append(opener);
      const restore = vi.spyOn(opener, "focus");
      const { unmount } = renderWithProviders(
        <SeasonsCompletedPrompt
          franchiseKey={franchiseKey}
          franchiseTitle={franchiseTitle}
          opener={opener}
          onClose={vi.fn()}
          restoreFocusOnClose={scenario !== "navigating away"}
        />
      );

      try {
        if (scenario === "disconnected") opener.remove();
        unmount();
        expect(restore).not.toHaveBeenCalled();
      } finally {
        opener.remove();
      }
    }
  );
});
