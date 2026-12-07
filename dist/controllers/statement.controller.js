import { toTokenAmount, } from "../models/enrollment.model.js";
import Payment from "../models/payment.model.js";
import { listStatementSchema, } from "../validators/payment.validator.js";
const PAID_STATUSES = ["paid", "completed"];
// An unfinished checkout is left out; a refused one stays, since that money was tried.
const SETTLED = ["paid", "failed"];
const ON_ITS_WAY = ["preparing", "buying"];
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const date = { $ifNull: ["$paidAt", "$createdAt"] };
const hasReward = { $ne: [{ $type: "$incentive" }, "missing"] };
/** The realtor's view of the payout pipeline. Every money hop before the purchase reads as
 *  one step, and a row an admin has to settle reads as delayed. A course bought before
 *  rewards existed has no incentive and reads as paid. */
const rewardState = {
    $switch: {
        branches: [
            {
                case: { $in: ["$incentive.status", ["due", "funding", "forwarding"]] },
                then: "preparing",
            },
            { case: { $eq: ["$incentive.status", "purchasing"] }, then: "buying" },
            { case: { $eq: ["$incentive.status", "confirmed"] }, then: "delivered" },
            {
                case: { $in: ["$incentive.status", ["rejected", "sent"]] },
                then: "delayed",
            },
        ],
        default: "paid",
    },
};
// Only the first name of the realtor a referral came from, as on the Wallet page.
const firstName = {
    $arrayElemAt: [{ $split: [{ $trim: { input: "$fullname" } }, " "] }, 0],
};
const rewardFields = (units) => ({
    hasReward,
    units: `$incentive.purchase.${units}`,
    explorerUrl: "$incentive.purchase.explorerUrl",
    deliveredAt: "$incentive.purchase.confirmedAt",
});
const reward = (row) => {
    if (!row.hasReward)
        return null;
    const delivered = row.state === "delivered";
    return {
        stage: row.state,
        tokens: row.units ? toTokenAmount(row.units) : null,
        symbol: "LBT",
        explorerUrl: delivered ? (row.explorerUrl ?? null) : null,
        deliveredAt: delivered ? (row.deliveredAt ?? null) : null,
    };
};
// Response allowlist. Base units, raw incentive states and the search key stay here.
const publicEntry = (row) => {
    const base = { id: row._id, type: row.type, date: row.date };
    if (row.type === "referral")
        return {
            ...base,
            referredName: row.referredName ?? "",
            reward: reward(row),
        };
    const charge = {
        ...base,
        amount: row.amount,
        currency: row.currency,
        channel: row.channel ?? "",
        reference: row.reference,
    };
    if (row.type === "course")
        return { ...charge, status: "paid", reward: reward(row) };
    return {
        ...charge,
        status: row.state,
        cardLast4: row.cardLast4 ?? "",
        tier: row.tier,
        cadence: row.cadence,
        reward: null,
    };
};
/**
 * Everything a realtor has paid INSPECTRA and every reward it earned them, newest first:
 * plan payments, their own course payment, and the referral rewards other realtors' course
 * payments brought them, paged and filterable by type and state.
 *
 * Type and state are both count dimensions, so neither count branch carries either filter.
 * The search narrows the rows and the counts. The summary carries none of the three: it is
 * the realtor's whole statement whatever they are looking at.
 */
export const getMyStatement = async (req, res) => {
    const { q, type, state, page, limit } = listStatementSchema.parse(req.query);
    const me = req.user._id;
    const paid = { $in: PAID_STATUSES };
    const searchMatch = q
        ? [{ $match: { search: new RegExp(escapeRegex(q), "i") } }]
        : [];
    const typeMatch = type === "all" ? [] : [{ $match: { type } }];
    const stateMatch = state === "all"
        ? []
        : [
            {
                $match: {
                    state: state === "on_its_way" ? { $in: ON_ITS_WAY } : state,
                },
            },
        ];
    const filtered = [...searchMatch, ...typeMatch, ...stateMatch];
    const isPaidCharge = {
        $or: [
            { $eq: ["$type", "course"] },
            { $and: [{ $eq: ["$type", "plan"] }, { $eq: ["$state", "paid"] }] },
        ],
    };
    const pipeline = [
        { $match: { user: me, kind: "subscription", status: { $in: SETTLED } } },
        {
            $project: {
                type: { $literal: "plan" },
                date,
                state: "$status",
                amount: 1,
                currency: 1,
                channel: 1,
                cardLast4: 1,
                reference: 1,
                tier: 1,
                cadence: 1,
                search: "$reference",
            },
        },
        {
            $unionWith: {
                coll: "enrollments",
                pipeline: [
                    { $match: { registeredUser: me, status: paid } },
                    {
                        $project: {
                            type: { $literal: "course" },
                            date,
                            state: rewardState,
                            amount: 1,
                            currency: 1,
                            channel: 1,
                            reference: 1,
                            search: "$reference",
                            ...rewardFields("customerTokenUnits"),
                        },
                    },
                ],
            },
        },
        {
            $unionWith: {
                coll: "enrollments",
                pipeline: [
                    {
                        $match: {
                            "referral.referrer": me,
                            status: paid,
                            "incentive.status": { $exists: true },
                        },
                    },
                    {
                        $project: {
                            type: { $literal: "referral" },
                            date,
                            state: rewardState,
                            referredName: firstName,
                            search: firstName,
                            ...rewardFields("referralTokenUnits"),
                        },
                    },
                ],
            },
        },
        {
            $facet: {
                // _id tiebreaks, so a row cannot slip between pages on equal timestamps.
                rows: [
                    ...filtered,
                    { $sort: { date: -1, _id: -1 } },
                    { $skip: (page - 1) * limit },
                    { $limit: limit },
                ],
                total: [...filtered, { $count: "count" }],
                types: [
                    ...searchMatch,
                    { $group: { _id: "$type", count: { $sum: 1 } } },
                ],
                states: [
                    ...searchMatch,
                    { $group: { _id: "$state", count: { $sum: 1 } } },
                ],
                summary: [
                    {
                        $group: {
                            _id: null,
                            paid: { $sum: { $cond: [isPaidCharge, "$amount", 0] } },
                            payments: { $sum: { $cond: [isPaidCharge, 1, 0] } },
                            onTheWay: {
                                $sum: { $cond: [{ $in: ["$state", ON_ITS_WAY] }, 1, 0] },
                            },
                        },
                    },
                ],
                delivered: [
                    { $match: { state: "delivered" } },
                    { $project: { _id: 0, units: 1 } },
                ],
            },
        },
    ];
    const [result] = await Payment.aggregate(pipeline);
    const total = result?.total[0]?.count ?? 0;
    const summary = result?.summary[0] ?? { paid: 0, payments: 0, onTheWay: 0 };
    const deliveredUnits = (result?.delivered ?? []).reduce((sum, r) => sum + BigInt(r.units ?? "0"), 0n);
    const types = {
        all: 0,
        plan: 0,
        course: 0,
        referral: 0,
    };
    for (const row of result?.types ?? []) {
        types[row._id] += row.count;
        types.all += row.count;
    }
    const states = {
        all: 0,
        paid: 0,
        failed: 0,
        on_its_way: 0,
        delivered: 0,
        delayed: 0,
    };
    for (const row of result?.states ?? []) {
        const key = ON_ITS_WAY.includes(row._id)
            ? "on_its_way"
            : row._id;
        states[key] += row.count;
        states.all += row.count;
    }
    res.status(200).json({
        status: "success",
        data: {
            entries: (result?.rows ?? []).map(publicEntry),
            counts: { types, states },
            totals: {
                paid: summary.paid,
                payments: summary.payments,
                tokensDelivered: toTokenAmount(deliveredUnits.toString()),
                onTheWay: summary.onTheWay,
                symbol: "LBT",
            },
            page,
            limit,
            total,
            pages: Math.max(1, Math.ceil(total / limit)),
        },
    });
};
//# sourceMappingURL=statement.controller.js.map