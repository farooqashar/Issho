/**
 * src/components/ListStatusButton.tsx
 *
 * Sets the user's status for a list slot — a single season or a whole series
 * — from a detail page. The two levels differ only in copy and in whether the
 * add announces itself in the feed, so this is one component rather than a
 * per-level pair.
 *
 * The feed is per-anime, so only season adds post. Adding a season also seeds
 * the series row for its franchise; `addListEntry` owns that rule.
 *
 * Marking a series completed here offers the same "mark all seasons completed
 * too?" prompt the profile's edit modal does — it's the same transition, so it
 * shouldn't depend on which screen you made it from.
 */
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useListStatusEntry } from "../hooks/useListStatusEntry";
import { StatusPickerDropdown } from "./StatusPickerDropdown";
import { SeasonsCompletedPrompt } from "./SeasonsCompletedPrompt";
import {
  getListEntry,
  addListEntry,
  updateListEntry,
  removeListEntry,
  listInvalidationKeys,
  listTargetQueryKey,
} from "../services/supabase/userLists";
import {
  listEntryCopy,
  LIST_STATUS_BUTTON_BASE_CLASSNAME,
} from "../constants/listEntry";
import { statusLabel, STATUS_COLORS } from "../constants/animeStatus";
import type { ListEntry, ListTarget } from "../types/listEntry";
import type { AnimeStatus, MediaType } from "../types/database.types";

// #region Types
interface ListStatusButtonProps {
  target: ListTarget;
  /** The title's medium, for the wording ("Watching" vs "Reading"). */
  media: MediaType;
  /** Series display title, for the seasons prompt. Franchise targets only. */
  franchiseTitle?: string;
  /**
   * Whether adds and status changes post to the feed. Defaults to announcing
   * season changes only; the entry page passes false, since editing your
   * list from a post you're reading isn't a statement of its own.
   */
  announce?: boolean;
}
// #endregion Types

// #region Component Logic
export const ListStatusButton = ({
  target,
  media,
  franchiseTitle,
  // Adding a season is itself the statement; tracking a series is not, since
  // the feed has no series-level post for it to become.
  announce = target.kind === "anime",
}: ListStatusButtonProps) => {
  const { user } = useAuth();
  const copy = listEntryCopy(target.kind, media);
  const [showSeasonsPrompt, setShowSeasonsPrompt] = useState(false);
  const [pickerOpener, setPickerOpener] = useState<HTMLButtonElement | null>(
    null
  );

  const {
    entry: listEntry,
    isLoading,
    error,
    showStatusPicker,
    setShowStatusPicker,
    handleStatusSelect,
    isMutating,
  } = useListStatusEntry<ListEntry>({
    queryKey: listTargetQueryKey(target, user?.id),
    getEntry: () => getListEntry(target, user!.id),
    addEntry: (status: AnimeStatus) =>
      addListEntry(target, user!.id, status, { announce }),
    updateEntry: (entry, status) =>
      updateListEntry(entry, { status }, { announce }),
    removeEntry: (entry) => removeListEntry(entry),
    invalidateKeys: [
      listTargetQueryKey(target, user?.id),
      ...listInvalidationKeys(user?.id),
      ...(announce ? [["entries"]] : []),
    ],
    onApplied: ({ status, previousStatus }) => {
      // Same transition the profile's edit modal watches for: a series that
      // has just *become* completed. Re-completing an already-completed
      // series isn't news, so previousStatus has to differ.
      if (
        target.kind === "franchise" &&
        status === "completed" &&
        previousStatus !== "completed"
      ) {
        setShowSeasonsPrompt(true);
      }
    },
    enabled: !!user,
  });
  // Same chrome as SearchResultCard's status button — both pull from
  // LIST_STATUS_BUTTON_BASE_CLASSNAME so the app's two "current list status"
  // buttons can't drift apart in shape or sizing; only the fill
  // (STATUS_COLORS / copy.addButtonClassName) changes. cursor is
  // intentionally left out of the shared base (and added per usage below)
  // rather than baked in here: the loading state below pairs this with
  // `cursor-default`, and two cursor-* utilities on one element leave the
  // actual cursor up to Tailwind's generated rule order, not the order
  // written here.
  const buttonBase = LIST_STATUS_BUTTON_BASE_CLASSNAME;

  const toggleStatusPicker: React.MouseEventHandler<HTMLButtonElement> = (
    event
  ) => {
    if (!showStatusPicker) setPickerOpener(event.currentTarget);
    setShowStatusPicker(!showStatusPicker);
  };
  // #endregion Component Logic

  // #region Render
  if (!user) {
    return null;
  }

  if (isLoading) {
    return (
      <div className={`${buttonBase} cursor-default bg-zinc-800 text-zinc-500`}>
        Loading...
      </div>
    );
  }

  if (error) {
    console.error(error);
    return null;
  }

  return (
    <div className="relative">
      {/* Show the current status when the slot is already in the list */}
      {listEntry ? (
        <button
          type="button"
          onClick={toggleStatusPicker}
          className={`${buttonBase} cursor-pointer ${STATUS_COLORS[listEntry.status]}`}
        >
          {copy.statusPrefix}
          {statusLabel(listEntry.status, media)}
          <ChevronDown className="size-4" />
        </button>
      ) : (
        <button
          type="button"
          onClick={toggleStatusPicker}
          className={`${buttonBase} cursor-pointer ${copy.addButtonClassName}`}
        >
          + {copy.addButtonLabel}
        </button>
      )}

      {/* Status Picker Dropdown */}
      {showStatusPicker && (
        <div className="absolute top-full left-0 z-100 mt-2 min-w-[200px] rounded border border-neutral-800 bg-neutral-900 shadow-lg">
          <StatusPickerDropdown
            currentStatus={listEntry?.status}
            onSelect={handleStatusSelect}
            isMutating={isMutating}
            media={media}
          />
        </div>
      )}

      {/* Click outside to close */}
      {showStatusPicker && (
        <div
          className="fixed inset-0 z-0"
          onClick={() => setShowStatusPicker(false)}
        />
      )}

      {/* Offered on the series → completed transition, same as the profile's
          edit modal. Dismissing changes nothing; the seasons keep their own
          statuses unless the user asks for the sweep. */}
      {showSeasonsPrompt && target.kind === "franchise" && (
        <SeasonsCompletedPrompt
          franchiseKey={target.franchise_key}
          franchiseTitle={franchiseTitle ?? "this series"}
          opener={pickerOpener}
          onClose={() => setShowSeasonsPrompt(false)}
        />
      )}
    </div>
  );
  // #endregion Render
};
