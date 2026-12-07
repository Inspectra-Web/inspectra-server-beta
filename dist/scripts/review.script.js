import { disconnect, trusted } from "mongoose";
import dbConfig from "../config/db.config.js";
import Identity from "../models/identity.model.js";
import Profile from "../models/profile.model.js";
import User from "../models/user.model.js";
import { profileGaps } from "../services/profile.service.js";
/**
 * Gives every realtor profile written before the admin review a review status.
 *
 * A realtor already on the public site keeps their place: a complete profile with a
 * verified identity (or a certificate) is marked approved, as the user decided. Any
 * other complete profile waits in the queue as pending; the rest are incomplete.
 *
 * Idempotent: only profiles with no status yet are touched, so a verdict an admin has
 * already given is never overwritten. `timestamps: false`, because a backfill is not
 * an edit by the realtor.
 */
const backfillReview = async () => {
    await dbConfig();
    const profiles = await Profile.find({ "review.status": trusted({ $exists: false }) });
    const counts = { incomplete: 0, pending: 0, approved: 0, rejected: 0 };
    const now = new Date();
    for (const profile of profiles) {
        const user = await User.findById(profile.user);
        if (user?.role !== "realtor")
            continue;
        const identity = await Identity.findOne({ user: user._id });
        const complete = profileGaps(user, profile).length === 0;
        const status = !complete
            ? "incomplete"
            : identity?.verified || profile.certified
                ? "approved"
                : "pending";
        await Profile.updateOne({ _id: profile._id }, {
            $set: {
                "review.status": status,
                "review.reason": "",
                ...(status !== "incomplete" && { "review.submittedAt": now }),
                ...(status === "approved" && { "review.reviewedAt": now }),
            },
        }, { timestamps: false });
        counts[status]++;
    }
    console.log(`Gave ${counts.approved + counts.pending + counts.incomplete} realtor profile(s) a review status: ${counts.approved} approved, ${counts.pending} pending, ${counts.incomplete} incomplete.`);
    await disconnect();
    process.exit(0);
};
backfillReview().catch(async (error) => {
    console.error("Review backfill failed:", error);
    await disconnect();
    process.exit(1);
});
//# sourceMappingURL=review.script.js.map