/**
 * src/components/CreateEntry.tsx
 *
 * The Create Entry composer: pick a title (search or from your lists), choose
 * whether the entry is about a single season or the whole series, set a
 * one-click status and a rating, and write optional thoughts. Publishing
 * updates the matching list (per-season or series-level) and, when there's a
 * status or review, posts a feed entry.
 *
 * The picker offers the current site's titles only — anime on the anime
 * site, manga on the manga site. Manga is flat, so it never shows the
 * season/series choice.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Lock, Search, Send } from "lucide-react";
import supabase from "../supabase-client";
import { useAnimeCatalog } from "../hooks/useAnimeCatalog";
import { useAuth } from "../hooks/useAuth";
import { useFranchiseMembers } from "../hooks/useFranchiseMembers";
import { useMediaMode, useSyncMediaMode } from "../hooks/useMediaMode";
import { ANIME_STATUSES, statusLabel } from "../constants/animeStatus";
import { MEDIA_COPY } from "../constants/mediaCopy";
import { StatusOptionList } from "./StatusOptionList";
import { RatingStep } from "./RatingStep";
import { SeasonsCompletedPrompt } from "./SeasonsCompletedPrompt";
import { REVIEW_MAX } from "../constants/listEntry";
import { fetchAnime, ofMediaType } from "../services/supabase/anime";
import {
  getUserAnimeEntry,
  addUserAnimeEntryListOnly,
  updateUserAnimeEntryFields,
} from "../services/supabase/userAnimeList";
import {
  USER_LIST_STALE_TIME,
  fetchUserListEntries,
  listInvalidationKeys,
  userListQueryKey,
} from "../services/supabase/userLists";
import {
  getUserFranchiseEntry,
  addUserFranchiseEntry,
  updateUserFranchiseEntry,
} from "../services/supabase/userFranchiseList";
import { franchiseDisplayTitle, franchiseRootMember } from "../utils/franchise";
import { toRateTarget } from "../utils/helpMeRate";

// #region Types & Constants
import type { Anime, AnimeStatus } from "../types/database.types";

type Scope = "season" | "franchise";

interface PublishInput {
  anime: Anime;
  scope: Scope;
  franchiseKey: number | null;
  anchorAnimeId: string;
  status: AnimeStatus | null;
  score: number | null;
  review: string;
}

const PICKER_LIMIT = 10;

// "To Watch" → "To watch": the tabs are sentence case, the shared labels
// title case.
const toSentenceCase = (label: string): string =>
  label.charAt(0) + label.slice(1).toLowerCase();
// #endregion

// #region Data
// Upsert the per-season list row (no auto status_update entries — we post one
// combined entry below instead). Goes through the shared list-only service so
// this stays one implementation rather than a second copy of it.
const upsertSeasonList = async (
  animeId: string,
  userId: string,
  updates: {
    status?: AnimeStatus;
    score?: number | null;
    review?: string | null;
  }
) => {
  const existing = await getUserAnimeEntry(animeId, userId);
  if (existing) {
    if (Object.keys(updates).length > 0) {
      await updateUserAnimeEntryFields(existing.id, updates);
    }
    return;
  }

  const created = await addUserAnimeEntryListOnly(
    animeId,
    userId,
    updates.status ?? "not_started"
  );
  const postCreate: typeof updates = {};
  if (updates.score != null) postCreate.score = updates.score;
  if (updates.review) postCreate.review = updates.review;
  if (Object.keys(postCreate).length > 0) {
    await updateUserAnimeEntryFields(created.id, postCreate);
  }
};

// Upsert the series-level list row (these service calls create no feed rows).
// Returns the status the row held beforehand — null when there wasn't one —
// so the caller can tell a series that *became* completed from one that
// already was.
const upsertFranchiseList = async (
  franchiseKey: number,
  userId: string,
  updates: {
    status?: AnimeStatus;
    score?: number | null;
    review?: string | null;
  }
): Promise<AnimeStatus | null> => {
  const existing = await getUserFranchiseEntry(franchiseKey, userId);
  if (existing) {
    if (Object.keys(updates).length > 0) {
      await updateUserFranchiseEntry(existing.id, updates);
    }
    return existing.status;
  }
  const created = await addUserFranchiseEntry(
    franchiseKey,
    userId,
    updates.status ?? "not_started"
  );
  const postCreate: typeof updates = {};
  if (updates.score != null) postCreate.score = updates.score;
  if (updates.review) postCreate.review = updates.review;
  if (Object.keys(postCreate).length > 0) {
    await updateUserFranchiseEntry(created.id, postCreate);
  }
  return null;
};

const publishEntry = async (input: PublishInput, userId: string) => {
  const { anime, scope, franchiseKey, anchorAnimeId, status, score, review } =
    input;
  const trimmedReview = review.trim();

  const listUpdates = {
    ...(status ? { status } : {}),
    ...(score != null ? { score } : {}),
    ...(trimmedReview ? { review: trimmedReview } : {}),
  };

  // True when this publish is what turned the series completed, so the caller
  // can offer to sweep its seasons — the same offer the profile's edit modal
  // and the series page's status picker make.
  let seriesJustCompleted = false;

  if (scope === "franchise" && franchiseKey != null) {
    const previousStatus = await upsertFranchiseList(
      franchiseKey,
      userId,
      listUpdates
    );
    seriesJustCompleted =
      status === "completed" && previousStatus !== "completed";
  } else {
    await upsertSeasonList(anime.id, userId, listUpdates);
  }

  // A rating alone never creates a post — the entry page shows current rating
  // live. Only status and/or review produce a feed entry.
  if (!trimmedReview && !status) return { seriesJustCompleted };

  const { error } = await supabase.from("entries").insert({
    user_id: userId,
    anime_id: scope === "franchise" ? anchorAnimeId : anime.id,
    entry_type: trimmedReview ? "review" : "status_update",
    content: trimmedReview || null,
    score_value: score ?? null,
    status_value: status ?? null,
    franchise_key: scope === "franchise" ? franchiseKey : null,
  });
  if (error) throw new Error(error.message);

  return { seriesJustCompleted };
};
// #endregion

// #region Component
export const CreateEntry = () => {
  const { user } = useAuth();
  const { mode } = useMediaMode();
  const copy = MEDIA_COPY[mode];
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();

  const [selectedAnime, setSelectedAnime] = useState<Anime | null>(null);
  const [scope, setScope] = useState<Scope>("season");
  const [status, setStatus] = useState<AnimeStatus | null>(null);
  const [score, setScore] = useState<number | null>(null);
  const [review, setReview] = useState("");

  // Shown after publishing a whole-series entry that just turned it completed.
  const [publishOpener, setPublishOpener] = useState<HTMLButtonElement | null>(
    null
  );

  const [search, setSearch] = useState("");
  // null = search the whole catalogue; a status = search within that list
  const [activeTab, setActiveTab] = useState<AnimeStatus | null>(null);

  // Arriving from a season or series page pre-fills step 01 so the user
  // isn't forced to re-find the anime they were just looking at. Applied at
  // most once per URL (tracked via appliedPrefillKey) so a manual "Change"
  // afterward isn't fought by the prefill re-applying itself.
  const prefillAnimeId = searchParams.get("animeId");
  const prefillFranchiseKeyParam = searchParams.get("franchiseKey");
  const prefillFranchiseKey = prefillFranchiseKeyParam
    ? Number(prefillFranchiseKeyParam)
    : null;
  const prefillKey = prefillAnimeId
    ? `anime:${prefillAnimeId}`
    : prefillFranchiseKey != null
      ? `franchise:${prefillFranchiseKey}`
      : null;
  const [appliedPrefillKey, setAppliedPrefillKey] = useState<string | null>(
    null
  );
  const prefillPending = prefillKey != null && prefillKey !== appliedPrefillKey;

  const { data: prefillAnime } = useQuery<Anime, Error>({
    queryKey: ["anime", prefillAnimeId],
    queryFn: () => fetchAnime(prefillAnimeId!),
    enabled: !!prefillAnimeId && prefillPending,
  });

  const { franchiseMembers: prefillFranchiseMembers } = useFranchiseMembers(
    prefillFranchiseKey != null && prefillPending ? prefillFranchiseKey : null
  );

  // "Create an entry" on a manga page opens the composer on the manga site,
  // and a series link opens it on the anime site.
  useSyncMediaMode(
    prefillAnime?.media_type ??
      (prefillFranchiseKey != null ? "anime" : undefined)
  );

  // Switching site with a title already picked would leave (say) a manga
  // selected on the anime site; drop it. Only on an actual switch — a prefill
  // lands a beat before the sync above moves the site to match it.
  const [seenMode, setSeenMode] = useState(mode);
  if (mode !== seenMode) {
    setSeenMode(mode);
    if (selectedAnime && selectedAnime.media_type !== mode) {
      setSelectedAnime(null);
    }
  }

  // Adjusting state during render (not in an effect) so the prefill lands on
  // the same commit its data arrives in, per React's "adjusting state when a
  // prop changes" pattern — guarded by appliedPrefillKey so it fires once.
  if (prefillPending) {
    const prefillTarget =
      prefillAnime ??
      (prefillFranchiseKey != null && prefillFranchiseMembers
        ? (franchiseRootMember(prefillFranchiseMembers, prefillFranchiseKey) ??
          null)
        : null);
    if (prefillTarget) {
      setAppliedPrefillKey(prefillKey);
      setSelectedAnime(prefillTarget);
      setScope(prefillFranchiseKey != null ? "franchise" : "season");
    }
  }

  const { data: allAnime } = useAnimeCatalog();

  const { data: userList } = useQuery({
    queryKey: userListQueryKey(user?.id),
    queryFn: () => fetchUserListEntries(user!.id),
    enabled: !!user,
    staleTime: USER_LIST_STALE_TIME,
  });

  const { franchiseMembers, isMultiEntryFranchise } = useFranchiseMembers(
    selectedAnime?.franchise_key ?? null
  );

  const rootAnchor =
    (franchiseMembers &&
      franchiseRootMember(
        franchiseMembers,
        selectedAnime?.franchise_key ?? null
      )) ??
    selectedAnime;

  const isFranchiseScope = scope === "franchise" && isMultiEntryFranchise;
  const seriesTitle = franchiseDisplayTitle(franchiseMembers ?? []);
  const displayTitle = isFranchiseScope
    ? (seriesTitle ?? selectedAnime?.name)
    : selectedAnime?.name;

  const rateTarget =
    selectedAnime &&
    toRateTarget(
      isFranchiseScope && selectedAnime.franchise_key != null
        ? { kind: "franchise", franchise_key: selectedAnime.franchise_key }
        : { kind: "anime", anime_id: selectedAnime.id },
      displayTitle ?? selectedAnime.name,
      isFranchiseScope ? (franchiseMembers ?? []) : [selectedAnime]
    );

  // The picker searches within the selected list, or the whole catalogue when
  // no list tab is active. Capped so long watch lists / large catalogues stay
  // scannable — searching narrows things down.
  const pickerResults = useMemo(() => {
    const query = search.trim().toLowerCase();
    const matches = (anime: Anime) =>
      !query ||
      anime.name.toLowerCase().includes(query) ||
      (anime.name_japanese?.toLowerCase().includes(query) ?? false);

    const source = activeTab
      ? (userList ?? [])
          .filter((entry) => entry.kind === "anime")
          .filter((entry) => entry.status === activeTab && entry.anime)
          .map((entry) => entry.anime as Anime)
      : (allAnime ?? []);

    // Both sources span both sites; the picker offers this one's titles.
    const matched = ofMediaType(source, mode).filter(matches);
    return {
      items: matched.slice(0, PICKER_LIMIT),
      hasMore: matched.length > PICKER_LIMIT,
    };
  }, [activeTab, search, userList, allAnime, mode]);

  const { mutate, isPending, isError, error } = useMutation({
    mutationFn: () => {
      if (!user) throw new Error("User not authenticated");
      if (!selectedAnime) throw new Error("Nothing selected");
      return publishEntry(
        {
          anime: selectedAnime,
          scope: isFranchiseScope ? "franchise" : "season",
          franchiseKey: selectedAnime.franchise_key,
          anchorAnimeId: rootAnchor?.id ?? selectedAnime.id,
          status,
          score,
          review,
        },
        user.id
      );
    },
    // Even on failure: the list row is written before the feed post, so it
    // may have been saved when the post wasn't.
    onSettled: () => {
      listInvalidationKeys(user?.id).forEach((queryKey) =>
        queryClient.invalidateQueries({ queryKey })
      );
    },
    onSuccess: (result, opener: HTMLButtonElement) => {
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      queryClient.invalidateQueries({ queryKey: ["animeEntries"] });
      queryClient.invalidateQueries({ queryKey: ["franchiseEntries"] });

      // Ask about sweeping the seasons before leaving — navigating first would
      // unmount the prompt, and the transition is only offered once.
      if (result?.seriesJustCompleted) {
        setPublishOpener(opener);
        return;
      }
      navigate("/");
    },
  });

  const handleSelect = (anime: Anime) => {
    setSelectedAnime(anime);
    setScope("season");
    setSearch("");
  };

  const canPublish =
    !!selectedAnime && (!!status || score != null || !!review.trim());

  // #region Render
  return (
    <div className="grid w-full grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
      {/* Left column */}
      <div className="flex flex-col gap-10">
        {/* 01 Pick a title */}
        <section>
          <div className="flex items-end justify-between">
            <div>
              <p className="font-mono text-xs font-semibold text-rose-400">
                01
              </p>
              <h2 className="mt-1 text-2xl font-semibold text-white">
                Pick {copy.aNoun}
              </h2>
            </div>
            <Link
              to="/search"
              className="text-sm text-zinc-500 transition-colors hover:text-zinc-200"
            >
              Browse all {copy.noun}
            </Link>
          </div>

          {selectedAnime ? (
            <SelectedAnime
              title={displayTitle ?? "Unknown"}
              anime={selectedAnime}
              isFranchise={isMultiEntryFranchise}
              scope={scope}
              onScopeChange={setScope}
              onChange={() => setSelectedAnime(null)}
            />
          ) : (
            <div className="mt-4">
              <label className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-[#101014] px-4 py-3 focus-within:border-rose-400/60">
                <Search aria-hidden className="size-5 shrink-0 text-zinc-500" />
                <span className="sr-only">Search {copy.noun}</span>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={copy.pickerPlaceholder}
                  className="min-w-0 flex-1 bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-600"
                />
              </label>

              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-zinc-800">
                {ANIME_STATUSES.map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(activeTab === tab ? null : tab)}
                    className={`-mb-px cursor-pointer border-b-2 pb-2 text-sm font-medium transition-colors ${
                      activeTab === tab
                        ? "border-rose-400 text-rose-300"
                        : "border-transparent text-zinc-500 hover:text-zinc-300"
                    }`}
                  >
                    {toSentenceCase(statusLabel(tab, mode))}
                  </button>
                ))}
                <span className="ml-auto pb-2 font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-600">
                  {activeTab ? "In your list" : "Full catalogue"}
                </span>
              </div>

              <div className="mt-4 space-y-2">
                {pickerResults.items.length > 0 ? (
                  <>
                    {pickerResults.items.map((anime) => (
                      <PickRow
                        key={anime.id}
                        anime={anime}
                        onSelect={() => handleSelect(anime)}
                      />
                    ))}
                    {pickerResults.hasMore && (
                      <p className="pt-1 text-center text-xs text-zinc-600">
                        Showing the first {PICKER_LIMIT} — refine your search to
                        see more.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="py-6 text-center text-sm text-zinc-500">
                    {activeTab && !search.trim() ? (
                      "Nothing in this list yet."
                    ) : (
                      <>
                        No matches. Try{" "}
                        <Link to="/search" className="text-rose-300 underline">
                          Browse all {copy.noun}
                        </Link>{" "}
                        to add it.
                      </>
                    )}
                  </p>
                )}
              </div>
            </div>
          )}
        </section>

        {/* 03 Your thoughts */}
        <section>
          <p className="font-mono text-xs font-semibold text-rose-400">03</p>
          <h2 className="mt-1 text-2xl font-semibold text-white">
            Your thoughts{" "}
            <span className="text-base text-zinc-500">optional</span>
          </h2>

          <textarea
            value={review}
            maxLength={REVIEW_MAX}
            onChange={(e) => setReview(e.target.value)}
            placeholder="What's on your mind? A first impression, a final verdict, or just a moment you loved..."
            rows={8}
            className="mt-4 w-full resize-y rounded-xl border border-zinc-800 bg-[#101014] px-4 py-3 text-sm leading-6 text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-rose-400/60"
          />
          <p className="mt-2 text-xs text-zinc-600">
            {review.length}/{REVIEW_MAX} · Be kind and keep spoilers tagged.
          </p>
        </section>
      </div>

      {/* Right column */}
      <div className="flex flex-col gap-6">
        {/* 02 Where are you? */}
        <section className="rounded-xl border border-zinc-800 bg-[#0c0c0f] p-5">
          <p className="font-mono text-xs font-semibold text-rose-400">02</p>
          <h2 className="mt-1 text-xl font-semibold text-white">
            Where are you?
          </h2>

          <div className="mt-4">
            <StatusOptionList
              value={status}
              onChange={setStatus}
              clearable
              media={selectedAnime?.media_type ?? mode}
            />
          </div>
        </section>

        {/* Rating */}
        <section className="rounded-xl border border-zinc-800 bg-[#0c0c0f] p-5">
          <RatingStep
            // A comparison in progress is about one anime at one level.
            key={`${selectedAnime?.id}:${isFranchiseScope}`}
            value={score}
            onChange={setScore}
            hint="Tap a score. You can still share an entry without one."
            headingLevel="h2"
            rateTarget={rateTarget ?? undefined}
          />
        </section>

        <div>
          <button
            type="button"
            onClick={(event) => mutate(event.currentTarget)}
            disabled={!user || !canPublish || isPending}
            title={!user ? "Sign in to publish" : undefined}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-rose-500 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="size-4" />
            {isPending ? "Publishing..." : "Publish entry"}
          </button>

          {user ? (
            <p className="mt-3 text-center text-xs text-zinc-600">
              You can publish a status, rating, review—or any combination.
            </p>
          ) : (
            <div className="mt-3 flex items-start gap-3 rounded-xl border border-rose-400/25 bg-rose-400/[0.04] p-4">
              <Lock
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-rose-400"
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-zinc-200">
                  Sign in to publish
                </p>
                <p className="mt-1 text-xs leading-5 text-zinc-500">
                  Create an account or sign in to save this to your list and
                  share it with the community.
                </p>
                <div className="mt-3 flex items-center gap-4 text-xs font-semibold">
                  <Link
                    to="/signin"
                    className="text-rose-300 transition-colors hover:text-rose-200"
                  >
                    Sign in
                  </Link>
                  <Link
                    to="/signup"
                    className="text-zinc-400 transition-colors hover:text-zinc-200"
                  >
                    Create account
                  </Link>
                </div>
              </div>
            </div>
          )}

          {isError && (
            <p className="mt-3 text-center text-sm text-red-400">
              {error?.message ?? "Something went wrong."} Please try again.
            </p>
          )}
        </div>
      </div>

      {/* Offered when this publish is what turned the series completed. The
          entry is already published either way — answering just decides
          whether the seasons follow, and we head home afterwards. */}
      {publishOpener && selectedAnime?.franchise_key != null && (
        <SeasonsCompletedPrompt
          franchiseKey={selectedAnime.franchise_key}
          franchiseTitle={displayTitle ?? selectedAnime.name}
          opener={publishOpener}
          restoreFocusOnClose={false}
          onClose={() => {
            setPublishOpener(null);
            navigate("/");
          }}
        />
      )}
    </div>
  );
  // #endregion Render
};
// #endregion

// #region Subcomponents
const PickRow = ({
  anime,
  onSelect,
}: {
  anime: Anime;
  onSelect: () => void;
}) => (
  <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-[#101014] p-3">
    {anime.cover_image_url ? (
      <img
        src={anime.cover_image_url}
        alt=""
        loading="lazy"
        className="size-12 shrink-0 rounded-md object-cover"
      />
    ) : (
      <div className="size-12 shrink-0 rounded-md bg-zinc-800" />
    )}
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm font-semibold text-zinc-100">
        {anime.name}
      </p>
      {anime.year && <p className="text-xs text-zinc-500">{anime.year}</p>}
    </div>
    <button
      type="button"
      onClick={onSelect}
      className="shrink-0 cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium text-zinc-400 transition-colors hover:text-rose-300"
    >
      Select
    </button>
  </div>
);

const SelectedAnime = ({
  title,
  anime,
  isFranchise,
  scope,
  onScopeChange,
  onChange,
}: {
  title: string;
  anime: Anime;
  isFranchise: boolean;
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
  onChange: () => void;
}) => (
  <div className="mt-4 rounded-xl border border-rose-400/25 bg-rose-400/[0.04] p-4">
    <div className="flex items-center gap-4">
      {anime.cover_image_url ? (
        <img
          src={anime.cover_image_url}
          alt=""
          className="size-16 shrink-0 rounded-md object-cover"
        />
      ) : (
        <div className="size-16 shrink-0 rounded-md bg-zinc-800" />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-semibold text-white">{title}</p>
        {anime.year && <p className="text-xs text-zinc-500">{anime.year}</p>}
      </div>
      <button
        type="button"
        onClick={onChange}
        className="shrink-0 cursor-pointer text-sm text-zinc-500 transition-colors hover:text-zinc-200"
      >
        Change
      </button>
    </div>

    {isFranchise && (
      <div className="mt-4 inline-flex rounded-lg border border-zinc-800 bg-[#101014] p-1">
        {(
          [
            { value: "season", label: "This season" },
            { value: "franchise", label: "Whole series" },
          ] as const
        ).map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onScopeChange(option.value)}
            className={`cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              scope === option.value
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-500 hover:text-zinc-200"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    )}
  </div>
);
// #endregion
