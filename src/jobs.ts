// What each entry of SCHEDULE does. The type makes sure none is left out.
import * as core from "./core";
import type { Post } from "./format";
import type { Slot } from "./schedule";
import type { Job } from "./scheduler";
import * as state from "./state";

const withIntro = (intro: string, p: Post): Post => ({ ...p, text: intro + p.text });

export const JOBS: Record<Slot, Job> = {
  puzzleSoon: { prepare: () => core.reminder("puzzle") }, // 10-minute heads-ups
  riddleSoon: { prepare: () => core.reminder("riddle") },
  wordSearchSoon: { prepare: () => core.reminder("wordsearch") },
  emojiSoon: { prepare: () => core.reminder("emoji") },
  backup: {
    prepare: () => {
      core.backupState();
      return null;
    },
  },
  puzzle: {
    prepare: core.newPuzzle,
    lastPosted: () => state.load().today?.postedAt,
    heartbeat: "morning",
  },
  riddle: {
    prepare: core.newRiddle,
    lastPosted: () => state.load().riddle?.postedAt,
    heartbeat: "riddle",
  },
  closeRiddle: { prepare: core.closeRiddle },
  hint: { prepare: () => core.hint() }, // AI hint
  wordSearch: {
    prepare: core.newWordSearch,
    lastPosted: () => state.load().wordSearch?.postedAt,
    heartbeat: "wordsearch",
  },
  closeWordSearch: { prepare: core.closeWordSearch },
  closeReview: { prepare: core.closeReview }, // only for a review an admin started
  bookHint: { prepare: () => core.hint() }, // the book
  emoji: {
    prepare: core.newEmojiGame,
    lastPosted: () => state.load().emojiGame?.postedAt,
    heartbeat: "emoji",
  },
  closeEmoji: { prepare: core.closeEmojiGame },
  reveal: { prepare: core.reveal },
  // after Emoji Bible closes
  weeklyWrap: {
    prepare: () => withIntro("*That's a wrap on the week!* Final standings:\n\n", core.leaderboard("week")),
  },
  // Dec 31 season finale
  seasonFinale: {
    prepare: () =>
      withIntro(
        "*Season's over!* Congratulations to this year's top solvers:\n\n",
        core.leaderboard("season")
      ),
  },
};
