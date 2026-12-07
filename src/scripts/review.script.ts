import { disconnect, trusted } from "mongoose";

import dbConfig from "../config/db.config.js";
import Profile, { type ReviewStatus } from "../models/profile.model.js";
import User from "../models/user.model.js";
import { profileGaps } from "../services/profile.service.js";

/**
 * Gives every realtor profile written before the admin review a review status.
 *
 * Nobody is approved here: the user approves every realtor from the admin console
 * (2026-12-07). A complete profile goes into the queue as pending; the rest are
 * incomplete until the realtor fills them in.
 *
 * Idempotent: only profiles with no status yet are touched, so a verdict an admin has
 * already given is never overwritten. `timestamps: false`, because a backfill is not
 * an edit by the realtor.
 */
const backfillReview = async (): Promise<void> => {
  await dbConfig();

  const profiles = await Profile.find({ "review.status": trusted({ $exists: false }) });
  const counts: Record<ReviewStatus, number> = { incomplete: 0, pending: 0, approved: 0, rejected: 0 };
  const now = new Date();

  for (const profile of profiles) {
    const user = await User.findById(profile.user);
    if (user?.role !== "realtor") continue;

    const status: ReviewStatus = profileGaps(user, profile).length === 0 ? "pending" : "incomplete";

    await Profile.updateOne(
      { _id: profile._id },
      {
        $set: {
          "review.status": status,
          "review.reason": "",
          ...(status === "pending" && { "review.submittedAt": now }),
        },
      },
      { timestamps: false },
    );

    counts[status]++;
  }

  console.log(
    `Gave ${counts.pending + counts.incomplete} realtor profile(s) a review status: ${counts.pending} pending review, ${counts.incomplete} incomplete.`,
  );

  await disconnect();
  process.exit(0);
};

backfillReview().catch(async (error: unknown) => {
  console.error("Review backfill failed:", error);
  await disconnect();
  process.exit(1);
});
