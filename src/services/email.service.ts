import { trusted, type Types } from "mongoose";
import { Resend } from "resend";

import envConfig from "../config/env.config.js";
import AppError from "../error/app.error.js";
import type { Escrow } from "../models/inspection.model.js";
import type {
  RequestCity,
  RequestIntent,
  RequestTimeline,
} from "../models/request.model.js";
import Course from "../models/course.model.js";
import Enrollment from "../models/enrollment.model.js";
import User from "../models/user.model.js";
import {
  button,
  feature,
  heading,
  label,
  layout,
  lead,
  list,
  note,
  prose,
  quote,
  rows,
  signature,
  slip,
  type Block,
  type Tone,
} from "../templates/email.template.js";

const resend = new Resend(envConfig.RESEND_API_KEY);

interface EmailOptions {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  /** The name inboxes show beside our address. */
  sender?: string;
}

/** The SDK reports failures in `error` rather than throwing, so raise it here. */
const sendEmail = async ({ to, subject, html, text, sender = "INSPECTRA" }: EmailOptions): Promise<void> => {
  const { error } = await resend.emails.send({
    from: `${sender} <${envConfig.RESEND_EMAIL}>`,
    to,
    subject,
    html,
    text,
  });

  if (error) throw new AppError(`Email delivery failed: ${error.message}`, 502);
};

/** Names are stored lowercased, so title-case them as the client does: "ada obi" -> "Ada Obi". */
const displayName = (fullname: string): string =>
  fullname
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

const ACCOUNT_REASON =
  "You're getting this because this address was used to sign up on INSPECTRA.";

export const sendVerifyEmail = (to: string, url: string): Promise<void> =>
  sendEmail({
    to,
    subject: "Verify your INSPECTRA email",
    ...layout({
      eyebrow: "Account",
      preheader: "Confirm your email address to activate your account.",
      reason: ACCOUNT_REASON,
      blocks: [
        heading("Verify your email"),
        lead("Confirm your email address to activate your account."),
        button("Verify email", url),
        note("This link expires in 24 hours."),
      ],
    }),
  });

export const sendResetEmail = (to: string, url: string): Promise<void> =>
  sendEmail({
    to,
    subject: "Reset your INSPECTRA password",
    ...layout({
      eyebrow: "Account",
      preheader: "Choose a new password. This link expires in 30 minutes.",
      reason: ACCOUNT_REASON,
      blocks: [
        heading("Reset your password"),
        lead("Someone asked to reset the password on this account. Choose a new one below."),
        button("Choose a new password", url),
        note(
          "This link expires in 30 minutes. If you did not ask for this, ignore this email and your password stays the same.",
        ),
      ],
    }),
  });

/**
 * After the address is confirmed, so it only reaches someone who can sign in. A seeker's
 * next step is the requests they filed for the waitlist. Realtors get the founder's note.
 */
export const sendWelcome = (to: string): void =>
  notify(to, () =>
    sendEmail({
      to,
      subject: "Welcome to INSPECTRA",
      ...layout({
        eyebrow: "Account",
        preheader: "Your email is confirmed. You're on the waitlist for verified homes.",
        reason: ACCOUNT_REASON,
        blocks: [
          heading("Welcome to INSPECTRA"),
          lead(
            "Your email is confirmed, so your property requests are active. We'll let you know when verified homes that match them go live.",
          ),
          button("View your requests", `${envConfig.CLIENT_URL}/dashboard/requests`),
        ],
      }),
    }),
  );

/** The course card, for a realtor who can buy it: it is on sale and they have not paid. */
const courseOffer = async (realtor: { id: Types.ObjectId; email: string }): Promise<Block[]> => {
  const course = await Course.findOne().select("price status");

  if (!course || course.status !== "published") return [];

  const owned = await Enrollment.exists({
    $or: [{ registeredUser: realtor.id }, { email: realtor.email }],
    // trusted(): db.config sets sanitizeFilter, which would wrap this $in in $eq.
    status: trusted({ $in: ["paid", "completed"] }),
  });

  if (owned) return [];

  return [
    prose([
      "To help you stand out from day one, we built a masterclass for realtors on INSPECTRA. It shows you how to turn an ordinary walkthrough into a video buyers stop scrolling for, using AI, and explains the digital assets your rewards are paid in.",
    ]),
    feature({
      look: "night",
      eyebrow: "AI + blockchain masterclass",
      tag: naira.format(course.price),
      title: "Turn Your Listings Into Videos That Sell As A Professional Realtor",
      detail: "Buying it also earns you a token reward, sent straight to your wallet.",
      points: [
        "Advanced AI storytelling for property videos",
        "Blockchain and digital assets, in plain language",
        "A reward in dollars on every deal you close",
        "Watch on your phone or laptop",
      ],
      action: { label: "Get the masterclass", url: `${envConfig.CLIENT_URL}/course#enrol` },
    }),
  ];
};

/**
 * The realtor's welcome, as a letter from the founder, sent the moment their address is
 * confirmed. It says why INSPECTRA exists and what it does for them, then points them at
 * the profile and identity steps. The course card drops out once they own the course.
 */
export const sendFounderNote = (realtor: {
  id: Types.ObjectId;
  email: string;
  fullname: string;
}): void =>
  notify(realtor.email, async () => {
    const site = envConfig.CLIENT_URL;
    const firstName = displayName(realtor.fullname).split(" ")[0];

    await sendEmail({
      to: realtor.email,
      sender: "Welcome to Inspectra",
      subject: "Why we built INSPECTRA, and where you fit in",
      ...layout({
        eyebrow: "From the founder",
        preheader: "Why INSPECTRA exists, and why realtors like you are at the heart of it.",
        reason: "You're getting this because you signed up as a realtor on INSPECTRA.",
        blocks: [
          heading("Why we built INSPECTRA, and where you fit in"),
          prose([
            `Dear ${firstName},`,
            "Thank you for joining INSPECTRA. Before you dive into your dashboard, we want to tell you why this platform exists, because it was built with you in mind.",
            "Every good realtor in Nigeria knows this frustration. You do honest work, yet you're judged by the worst of the market: the fake agents, the forged C of O, the same plot sold to three buyers. Buyers have learnt to trust no one, so you spend half your energy proving you're not one of them.",
            "INSPECTRA exists to change that.",
          ]),
          quote("Our mission", "Move trust from the salesperson to the asset."),
          prose([
            "We check a property's documents before it goes live, and we verify every realtor's identity before they can list. When the proof sits on the listing, a buyer no longer gambles on a stranger's word, and the realtors who meet that bar stop being strangers.",
            "Our vision is a Nigerian property market where a verified home means exactly that, and where the professionals who earn trust are the ones who win the business.",
          ]),
          label("What that means for you"),
          list(
            "",
            [
              {
                name: "Buyers who already trust you",
                detail:
                  "Your Verified badge sits on your profile and every listing you post, so you start each conversation a step ahead.",
              },
              {
                name: "Paid for your time",
                detail:
                  "Buyers pay for a viewing upfront. We hold the fee until the inspection happens, then send it to your own NGN account. No more wasted trips for people who never show up.",
              },
              {
                name: "Serious leads, not noise",
                detail:
                  "Buyers reach out on listings they can trust, so the people who contact you are ready to move.",
              },
              {
                name: "Rewards that grow with you",
                detail:
                  "Earn commissions on the sales, rentals and short-lets you close, each with token rewards on top. You also earn tokens in your own wallet from our masterclass and from the realtors you refer.",
              },
              {
                name: "A fair field",
                detail:
                  "Everyone meets the same bar to list. Your reputation is built on what you deliver, not on how loudly you advertise.",
              },
            ],
            "verified",
          ),
          ...(await courseOffer(realtor)),
          prose([
            "We're early, and that's the exciting part. The realtors who join now shape what INSPECTRA becomes, so tell us what would make it better for you.",
            "Your first move is to finish your profile and verify your identity. It takes a few minutes, and it's what puts you in front of buyers.",
          ]),
          button("Finish setting up", `${site}/realtor/account?tab=settings`),
          signature({
            name: "Okoro Franklin",
            role: "Founder, INSPECTRA",
            photo: `${site}/email/founder.jpg`,
          }),
          feature({
            look: "whatsapp",
            eyebrow: "P.S.",
            title: "Come say hello in our realtor community",
            detail: "Meet other INSPECTRA realtors, swap leads and hear about what we're building first.",
            action: { label: "Join the WhatsApp community", url: envConfig.WHATSAPP_COMMUNITY_URL },
          }),
        ],
      }),
    });
  });

/**
 * Either way the password changed, from settings or through a reset link. The one
 * person who needs this is the owner who did not do it, so it says what to do then.
 */
export const sendPasswordChanged = (to: string): void =>
  notify(to, () =>
    sendEmail({
      to,
      subject: "Your INSPECTRA password was changed",
      ...layout({
        eyebrow: "Security",
        preheader: "If this wasn't you, reset your password now.",
        reason: ACCOUNT_REASON,
        blocks: [
          heading("Your password was changed"),
          lead(
            "The password on your account was just changed, and every other session was signed out.",
          ),
          note("If this wasn't you, reset your password straight away."),
          button("Reset password", `${envConfig.CLIENT_URL}/forgot-password`),
        ],
      }),
    }),
  );

/** An admin moved the account. Without this the first a user hears of a suspension
 *  is a login that fails. A realtor is also told their listings came off the site. */
export const sendAccountStatus = (
  to: string,
  status: "active" | "suspended",
  role: "seeker" | "realtor",
): void =>
  notify(to, () =>
    sendEmail({
      to,
      subject:
        status === "suspended"
          ? "Your INSPECTRA account is suspended"
          : "Your INSPECTRA account is active again",
      ...layout({
        eyebrow: "Account",
        preheader:
          status === "suspended"
            ? "You can no longer sign in."
            : "You can sign in again.",
        reason: ACCOUNT_REASON,
        blocks:
          status === "suspended"
            ? [
                heading("Your account is suspended"),
                lead(
                  role === "realtor"
                    ? "An INSPECTRA admin suspended your account. You can no longer sign in, and your listings are off the site until it is reactivated."
                    : "An INSPECTRA admin suspended your account. You can no longer sign in.",
                ),
                note(`If you think this is a mistake, write to ${envConfig.SUPPORT_EMAIL}.`),
              ]
            : [
                heading("Your account is active again"),
                lead(
                  role === "realtor"
                    ? "An INSPECTRA admin reactivated your account. You can sign in again, and your listings are back on the site."
                    : "An INSPECTRA admin reactivated your account. You can sign in again.",
                ),
                button("Sign in", `${envConfig.CLIENT_URL}/login`),
              ],
      }),
    }),
  );

/** The last rung of the identity check. It is what puts the badge on the realtor and
 *  what unlocks listing, so the mail points at the listing form. */
export const sendIdentityVerified = (to: string): void =>
  notify(to, () =>
    sendEmail({
      to,
      subject: "Your identity is verified",
      ...layout({
        eyebrow: "Identity",
        preheader: "Your NIN and BVN check out. You can list properties now.",
        reason: "You're getting this because you verified your identity on INSPECTRA.",
        blocks: [
          heading("Your identity is verified"),
          lead(
            "Your NIN and BVN match. Buyers now see you as a verified realtor, and you can list properties.",
          ),
          button("List a property", `${envConfig.CLIENT_URL}/realtor/listings/new`),
        ],
      }),
    }),
  );

/** An admin approved the realtor's profile: it is public now, and listing is open. */
export const sendProfileApproved = (to: string): void =>
  notify(to, () =>
    sendEmail({
      to,
      subject: "Your profile is approved",
      ...layout({
        eyebrow: "Profile",
        preheader: "Your profile is live. Buyers can find you on INSPECTRA.",
        reason: "You're getting this because you asked for your INSPECTRA profile to be reviewed.",
        blocks: [
          heading("Your profile is approved"),
          lead(
            "Your profile is live, so buyers can find you. If your identity is verified, you can list properties now.",
          ),
          button("Go to your dashboard", `${envConfig.CLIENT_URL}/realtor`),
        ],
      }),
    }),
  );

/** An admin sent the profile back. The reason travels with it, or the realtor cannot fix it. */
export const sendProfileRejected = (to: string, reason: string): void =>
  notify(to, () =>
    sendEmail({
      to,
      subject: "Your profile needs changes",
      ...layout({
        eyebrow: "Profile",
        preheader: "Your profile needs a few changes before it can go live.",
        reason: "You're getting this because you asked for your INSPECTRA profile to be reviewed.",
        blocks: [
          heading("Your profile needs changes"),
          lead(
            "We reviewed your profile and it needs a few changes before buyers can see it. Update it and save, and we will review it again.",
          ),
          quote("From the reviewer", reason),
          button("Update your profile", `${envConfig.CLIENT_URL}/realtor/account?tab=settings`),
        ],
      }),
    }),
  );

/** To every admin, when a realtor account is created. Sent at sign-up, so the address
 *  is not confirmed yet and the mail says so. */
export const sendRealtorJoined = (realtor: { id: string; name: string; email: string }): void =>
  notify(realtor.email, async () => {
    const to = await adminEmails();

    if (!to.length) return;

    await sendEmail({
      to,
      subject: `New realtor: ${displayName(realtor.name)}`,
      ...layout({
        eyebrow: "Realtors",
        preheader: `${displayName(realtor.name)} signed up as a realtor.`,
        reason: "You're getting this because you are an INSPECTRA admin.",
        blocks: [
          heading("New realtor signed up"),
          lead(`${displayName(realtor.name)} created a realtor account.`),
          rows([
            ["Name", displayName(realtor.name)],
            ["Email", realtor.email],
          ]),
          note(
            "Their email is not confirmed yet, and they still have to verify their identity before they can list.",
          ),
          button("View realtor", `${envConfig.CLIENT_URL}/admin/realtors/${realtor.id}`),
        ],
      }),
    });
  });

/* ------------------------------------------------------------------ *
 * Listing notifications. The trust axis has two people waiting on each other:
 * an admin who does not know a listing arrived, and a realtor who does not know
 * it was judged. These carry that news, and nothing else depends on them.
 * ------------------------------------------------------------------ */

/**
 * A notification is a side channel, so it never fails the request that raised it: a
 * listing that saved must not answer 502 because Resend was down. It is fired and
 * left, which is also why a realtor never waits on the admin's mail. The whole
 * delivery is wrapped rather than the send alone, because working out who to send
 * to is a database read and can fail the same way.
 */
const notify = (ref: string, send: () => Promise<void>): void => {
  void send().catch((error: unknown) => {
    console.error(`Notification failed for ${ref}:`, error);
  });
};

/** Every active admin: the queue is shared, so the work is offered to all of them. */
const adminEmails = async (): Promise<string[]> => {
  const admins = await User.find({ role: "admin", status: "active" }).select("email");

  return admins.map((admin) => admin.email);
};

/** What an email says about a listing. Enough to recognise it without opening the link. */
export interface ListingBrief {
  id: string;
  ref: string;
  title: string;
  city: string;
  state: string;
  realtor: string;
}

const LISTER_REASON = "You're getting this because you list properties on INSPECTRA.";

const adminListing = (
  listing: ListingBrief,
  subject: string,
  title: string,
  intro: string,
  status: string,
): void =>
  notify(listing.ref, async () => {
    const to = await adminEmails();

    // No admin seeded yet, or every one of them suspended. Nobody to tell, and an
    // empty recipient list is a 422 from Resend rather than a quiet no-op.
    if (!to.length) return;

    await sendEmail({
      to,
      subject,
      ...layout({
        eyebrow: "Verification",
        preheader: `${listing.title}, ${listing.city}. ${intro}`,
        reason: "You're getting this because you review listings on INSPECTRA.",
        blocks: [
          heading(title),
          lead(intro),
          slip({
            ref: listing.ref,
            status,
            tone: "pending",
            title: listing.title,
            lines: [`${listing.city}, ${listing.state}`, `Realtor: ${displayName(listing.realtor)}`],
          }),
          button("Review listing", `${envConfig.CLIENT_URL}/admin/verification/${listing.id}`),
        ],
      }),
    });
  });

export const sendListingSubmitted = (listing: ListingBrief): void =>
  adminListing(
    listing,
    `New listing to verify: ${listing.title}`,
    "New listing to verify",
    "A realtor submitted a listing. It is waiting on verification.",
    "Pending",
  );

/**
 * `recheck` is the load-bearing half. An edit to a listing already in the queue is
 * routine; one that pulled a live badge means a checked asset changed behind it.
 */
export const sendListingUpdated = (listing: ListingBrief, recheck: boolean): void =>
  adminListing(
    listing,
    recheck
      ? `Verified listing changed: ${listing.title}`
      : `Listing updated: ${listing.title}`,
    recheck ? "Verified listing changed" : "Listing updated",
    recheck
      ? "A realtor changed a listing that had already been checked. Its badge is back to pending, so it needs another review."
      : "A realtor updated a listing that is waiting on verification.",
    recheck ? "Recheck" : "Pending",
  );

/** A document the reviewer flagged, and the line they wrote about it. */
export interface FlaggedDocument {
  name: string;
  reason: string;
}

interface Verdict {
  subject: (title: string) => string;
  heading: string;
  lead: string;
  status: string;
  tone: Tone;
}

const VERDICTS: Record<"verified" | "disputed" | "pending", Verdict> = {
  verified: {
    subject: (title) => `Listing verified: ${title}`,
    heading: "Your listing is verified",
    lead: "Your listing passed verification. The Verified badge is live on it now.",
    status: "Verified",
    tone: "verified",
  },
  disputed: {
    subject: (title) => `Listing disputed: ${title}`,
    heading: "Your listing is disputed",
    lead: "Your listing has been disputed after review. It stays on the site carrying a Disputed status until the problem below is settled.",
    status: "Disputed",
    tone: "disputed",
  },
  pending: {
    subject: (title) => `Listing sent back: ${title}`,
    heading: "Your listing was sent back",
    lead: "Your listing has been sent back for another look before it can be verified.",
    status: "Sent back",
    tone: "pending",
  },
};

/**
 * The reviewer's verdict, to the realtor who owns the listing. The flagged documents
 * travel with it: without them the realtor learns the outcome and not what to fix.
 */
export const sendListingReviewed = (
  to: string,
  listing: ListingBrief,
  status: keyof typeof VERDICTS,
  note: string,
  flagged: FlaggedDocument[],
): void => {
  const verdict = VERDICTS[status];

  const blocks: Block[] = [
    heading(verdict.heading),
    lead(verdict.lead),
    slip({
      ref: listing.ref,
      status: verdict.status,
      tone: verdict.tone,
      title: listing.title,
      lines: [`${listing.city}, ${listing.state}`],
    }),
    ...(note ? [quote("From the reviewer", note)] : []),
    ...(flagged.length
      ? [
          list(
            "Documents to fix",
            flagged.map((doc) => ({ name: doc.name, detail: doc.reason })),
            verdict.tone,
          ),
        ]
      : []),
    button("Open listing", `${envConfig.CLIENT_URL}/realtor/listings/${listing.id}`),
  ];

  notify(listing.ref, () =>
    sendEmail({
      to,
      subject: verdict.subject(listing.title),
      ...layout({
        eyebrow: "Verification",
        preheader: `${listing.title}. ${verdict.lead}`,
        reason: LISTER_REASON,
        blocks,
      }),
    }),
  );
};

/* ------------------------------------------------------------------ *
 * Inquiry notifications. A thread is the only channel between a buyer and a
 * realtor, and neither of them is sitting in the console waiting, so each side
 * is told when the other writes.
 * ------------------------------------------------------------------ */

/** What an email says about a conversation. The message travels: a notification
 *  that only says "you have a message" makes the reader open the app to learn
 *  whether it was worth opening. */
export interface InquiryBrief {
  id: string;
  ref: string;
  property: string;
  /** Whoever wrote the message, as the account stores their name. */
  person: string;
  message: string;
}

/**
 * To the realtor, when a buyer writes. `first` separates a new inquiry from a
 * follow-up on a thread they have already seen, the way `recheck` does above.
 */
export const sendInquiryReceived = (
  to: string,
  inquiry: InquiryBrief,
  first: boolean,
): void =>
  notify(inquiry.ref, () =>
    sendEmail({
      to,
      subject: first
        ? `New inquiry: ${inquiry.property}`
        : `New message: ${inquiry.property}`,
      ...layout({
        eyebrow: "Inquiries",
        preheader: `${displayName(inquiry.person)}: ${inquiry.message}`,
        reason: LISTER_REASON,
        blocks: [
          heading(first ? "New inquiry" : "New message"),
          lead(
            first
              ? `${displayName(inquiry.person)} asked about one of your listings.`
              : `${displayName(inquiry.person)} sent another message about one of your listings.`,
          ),
          slip({
            ref: inquiry.ref,
            status: first ? "Inquiry" : "Message",
            tone: "neutral",
            title: inquiry.property,
          }),
          quote(`From ${displayName(inquiry.person)}`, inquiry.message),
          button("Reply", `${envConfig.CLIENT_URL}/realtor/leads/${inquiry.id}`),
        ],
      }),
    }),
  );

/** To the buyer, when the realtor answers. */
export const sendInquiryReplied = (to: string, inquiry: InquiryBrief): void =>
  notify(inquiry.ref, () =>
    sendEmail({
      to,
      subject: `Reply about ${inquiry.property}`,
      ...layout({
        eyebrow: "Inquiries",
        preheader: `${displayName(inquiry.person)}: ${inquiry.message}`,
        reason: "You're getting this because you asked a realtor about a listing on INSPECTRA.",
        blocks: [
          heading("You have a reply"),
          lead(`${displayName(inquiry.person)} replied to your inquiry.`),
          slip({ ref: inquiry.ref, status: "Reply", tone: "neutral", title: inquiry.property }),
          quote(`From ${displayName(inquiry.person)}`, inquiry.message),
          button(
            "Open conversation",
            `${envConfig.CLIENT_URL}/dashboard/inquiries/${inquiry.id}`,
          ),
        ],
      }),
    }),
  );

/* ------------------------------------------------------------------ *
 * Inspection notifications. A viewing is an appointment two people have to keep,
 * so every change of plan has to reach the other one. These are the only messages
 * in the app with a deadline attached: a request nobody answers expires by itself.
 * ------------------------------------------------------------------ */

/** What an email says about a viewing. The time travels in full, because a
 *  notification that makes the reader open the app to learn *when* has failed at
 *  the one job it had. */
export interface InspectionBrief {
  id: string;
  ref: string;
  property: string;
  /** Whoever the mail is about, as the account stores their name. */
  person: string;
  slot: Date;
  /** The free line: the buyer's note when booking, or the realtor's reply. */
  message: string;
}

/**
 * Listings and buyers are Nigerian and the viewing happens at the property, so the
 * time is written in Lagos regardless of where the server is. Reading it in UTC
 * would put a morning appointment an hour earlier than anyone agreed.
 */
const lagosTime = (slot: Date): string =>
  new Intl.DateTimeFormat("en-NG", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "Africa/Lagos",
  }).format(slot);

const when = (inspection: InspectionBrief): string => lagosTime(inspection.slot);

const realtorLink = (inspection: InspectionBrief): string =>
  `${envConfig.CLIENT_URL}/realtor/inspections/${inspection.id}`;

const seekerLink = (inspection: InspectionBrief): string =>
  `${envConfig.CLIENT_URL}/dashboard/inspections/${inspection.id}`;

const viewingSlip = (inspection: InspectionBrief, status: string, tone: Tone): Block =>
  slip({
    ref: inspection.ref,
    status,
    tone,
    title: inspection.property,
    lines: [when(inspection)],
  });

const SEEKER_REASON = "You're getting this because you booked a viewing on INSPECTRA.";

/** To the realtor, when a buyer books. */
export const sendInspectionRequested = (
  to: string,
  inspection: InspectionBrief,
): void =>
  notify(inspection.ref, () =>
    sendEmail({
      to,
      subject: `Viewing requested: ${inspection.property}`,
      ...layout({
        eyebrow: "Viewings",
        preheader: `${displayName(inspection.person)} wants to view it on ${when(inspection)}.`,
        reason: LISTER_REASON,
        blocks: [
          heading("Viewing requested"),
          lead(`${displayName(inspection.person)} asked to view one of your listings.`),
          viewingSlip(inspection, "Requested", "pending"),
          ...(inspection.message ? [quote("Their note", inspection.message)] : []),
          button("Confirm or decline", realtorLink(inspection)),
          note("A request nobody answers expires on its own."),
        ],
      }),
    }),
  );

/** To the realtor, when the buyer moves the time. It is a fresh request, not an
 *  edit, so the mail says so: the old slot is no longer in their diary. */
export const sendInspectionRescheduled = (
  to: string,
  inspection: InspectionBrief,
): void =>
  notify(inspection.ref, () =>
    sendEmail({
      to,
      subject: `Viewing moved: ${inspection.property}`,
      ...layout({
        eyebrow: "Viewings",
        preheader: `New time: ${when(inspection)}. It needs confirming again.`,
        reason: LISTER_REASON,
        blocks: [
          heading("Viewing moved"),
          lead(`${displayName(inspection.person)} moved their viewing, so it needs confirming again.`),
          viewingSlip(inspection, "New time", "pending"),
          button("Confirm or decline", realtorLink(inspection)),
        ],
      }),
    }),
  );

const OUTCOMES: Record<"confirmed" | "declined" | "completed", Verdict> = {
  confirmed: {
    subject: (property) => `Viewing confirmed: ${property}`,
    heading: "Viewing confirmed",
    lead: "The realtor confirmed your viewing. Put it in your calendar.",
    status: "Confirmed",
    tone: "verified",
  },
  declined: {
    subject: (property) => `Viewing declined: ${property}`,
    heading: "Viewing declined",
    lead: "The realtor cannot make this viewing. You can propose another time on the listing.",
    status: "Declined",
    tone: "disputed",
  },
  completed: {
    subject: (property) => `Viewing closed: ${property}`,
    heading: "Viewing closed",
    lead: "The realtor marked this viewing as done.",
    status: "Done",
    tone: "neutral",
  },
};

/** To the buyer, when the realtor answers. */
export const sendInspectionDecided = (
  to: string,
  inspection: InspectionBrief,
  outcome: keyof typeof OUTCOMES,
): void => {
  const result = OUTCOMES[outcome];

  notify(inspection.ref, () =>
    sendEmail({
      to,
      subject: result.subject(inspection.property),
      ...layout({
        eyebrow: "Viewings",
        preheader: `${result.lead} ${when(inspection)}.`,
        reason: SEEKER_REASON,
        blocks: [
          heading(result.heading),
          lead(result.lead),
          viewingSlip(inspection, result.status, result.tone),
          ...(inspection.message
            ? [quote(`From ${displayName(inspection.person)}`, inspection.message)]
            : []),
          button("Open viewing", seekerLink(inspection)),
        ],
      }),
    }),
  );
};

/** To whoever did not call it off. `by` is the party who cancelled, so the link
 *  goes to the other one's console. */
export const sendInspectionCancelled = (
  to: string,
  inspection: InspectionBrief,
  by: "seeker" | "realtor",
): void =>
  notify(inspection.ref, () =>
    sendEmail({
      to,
      subject: `Viewing cancelled: ${inspection.property}`,
      ...layout({
        eyebrow: "Viewings",
        preheader: `It was booked for ${when(inspection)}.`,
        reason: by === "seeker" ? LISTER_REASON : SEEKER_REASON,
        blocks: [
          heading("Viewing cancelled"),
          lead(
            by === "seeker"
              ? `${displayName(inspection.person)} cancelled their viewing.`
              : `${displayName(inspection.person)} cancelled this viewing.`,
          ),
          viewingSlip(inspection, "Cancelled", "disputed"),
          button(
            "Open viewing",
            by === "seeker" ? realtorLink(inspection) : seekerLink(inspection),
          ),
        ],
      }),
    }),
  );

/** To both sides, when a confirmed viewing lapses because the buyer never paid for it. */
export const sendInspectionUnpaid = (
  to: string,
  inspection: InspectionBrief,
  audience: "seeker" | "realtor",
): void =>
  notify(inspection.ref, () =>
    sendEmail({
      to,
      subject: `Viewing cancelled, not paid: ${inspection.property}`,
      ...layout({
        eyebrow: "Viewings",
        preheader: `It was booked for ${when(inspection)}.`,
        reason: audience === "realtor" ? LISTER_REASON : SEEKER_REASON,
        blocks: [
          heading("Viewing cancelled"),
          lead(
            audience === "seeker"
              ? "The inspection fee was not paid in time, so this viewing has been cancelled. You can book it again from the listing."
              : `${displayName(inspection.person)} did not pay the inspection fee in time, so this viewing has been cancelled and the time is free again.`,
          ),
          viewingSlip(inspection, "Cancelled", "disputed"),
          button(
            "Open viewing",
            audience === "realtor" ? realtorLink(inspection) : seekerLink(inspection),
          ),
        ],
      }),
    }),
  );

/** The day after a paid viewing: asks one side whether it happened. */
export const sendAttendanceCheck = (
  to: string,
  inspection: InspectionBrief,
  audience: "seeker" | "realtor",
): void =>
  notify(inspection.ref, () =>
    sendEmail({
      to,
      subject: `Did the viewing happen? ${inspection.property}`,
      ...layout({
        eyebrow: "Viewings",
        preheader: `It was booked for ${when(inspection)}.`,
        reason: audience === "realtor" ? LISTER_REASON : SEEKER_REASON,
        blocks: [
          heading("Did the viewing happen?"),
          lead(
            audience === "seeker"
              ? `Tell us whether your viewing with ${displayName(inspection.person)} went ahead. If you don't answer within 48 hours, the fee is paid to them as normal.`
              : `Tell us whether ${displayName(inspection.person)} came to the viewing. The fee is released to you once it is confirmed, or 48 hours from now if the buyer raises nothing.`,
          ),
          viewingSlip(inspection, "Awaiting confirmation", "pending"),
          button(
            "Answer now",
            audience === "realtor" ? realtorLink(inspection) : seekerLink(inspection),
          ),
        ],
      }),
    }),
  );

/** To the realtor, once their inspection fee has landed in their virtual account. */
export const sendFeeReleased = (to: string, inspection: InspectionBrief, amount: number): void =>
  notify(inspection.ref, () =>
    sendEmail({
      to,
      subject: `Inspection fee paid: ${inspection.property}`,
      ...layout({
        eyebrow: "Payments",
        preheader: `₦${amount.toLocaleString("en-NG")} is in your virtual account.`,
        reason: LISTER_REASON,
        blocks: [
          heading("Your inspection fee is paid"),
          lead(
            `₦${amount.toLocaleString("en-NG")} for your viewing with ${displayName(inspection.person)} has been paid into your INSPECTRA virtual account.`,
          ),
          viewingSlip(inspection, "Paid", "verified"),
          button("Open viewing", realtorLink(inspection)),
        ],
      }),
    }),
  );

/** To the seeker, once their payment for a viewing has been refunded. */
export const sendRefundIssued = (to: string, inspection: InspectionBrief, amount: number): void =>
  notify(inspection.ref, () =>
    sendEmail({
      to,
      subject: `Refund issued: ${inspection.property}`,
      ...layout({
        eyebrow: "Payments",
        preheader: `₦${amount.toLocaleString("en-NG")} is on its way back to you.`,
        reason: SEEKER_REASON,
        blocks: [
          heading("Your refund is on its way"),
          lead(
            `We've refunded ₦${amount.toLocaleString("en-NG")} for your viewing with ${displayName(inspection.person)} to the card or account you paid with. Your bank may take a few working days to show it.`,
          ),
          viewingSlip(inspection, "Refunded", "verified"),
          button("Open viewing", seekerLink(inspection)),
        ],
      }),
    }),
  );

/** To the seeker, when a no-show they did not contest means the fee is not refunded. */
export const sendViewingForfeited = (to: string, inspection: InspectionBrief): void =>
  notify(inspection.ref, () =>
    sendEmail({
      to,
      subject: `Viewing missed: ${inspection.property}`,
      ...layout({
        eyebrow: "Viewings",
        preheader: `It was booked for ${when(inspection)}.`,
        reason: SEEKER_REASON,
        blocks: [
          heading("This viewing was marked as missed"),
          lead(
            `${displayName(inspection.person)} reported that you did not attend, and it wasn't disputed within 48 hours, so the inspection fee is not refunded.`,
          ),
          viewingSlip(inspection, "Missed", "disputed"),
          button("Open viewing", seekerLink(inspection)),
        ],
      }),
    }),
  );

/** To the side that did not raise it: a paid viewing's money is on hold for review. */
export const sendDisputeNotice = (
  to: string,
  inspection: InspectionBrief,
  audience: "seeker" | "realtor",
): void =>
  notify(inspection.ref, () =>
    sendEmail({
      to,
      subject: `Viewing under review: ${inspection.property}`,
      ...layout({
        eyebrow: "Viewings",
        preheader: `It was booked for ${when(inspection)}.`,
        reason: audience === "realtor" ? LISTER_REASON : SEEKER_REASON,
        blocks: [
          heading("This viewing is under review"),
          lead(
            `${displayName(inspection.person)}'s account of this viewing differs from yours, so the fee is on hold while INSPECTRA reviews it. We will be in touch, and you will hear the outcome within 5 business days.`,
          ),
          viewingSlip(inspection, "Under review", "disputed"),
          button(
            "Open viewing",
            audience === "realtor" ? realtorLink(inspection) : seekerLink(inspection),
          ),
        ],
      }),
    }),
  );

/** To each side, once an admin has decided a dispute and the money is moving. */
export const sendDisputeDecided = (
  to: string,
  inspection: InspectionBrief,
  audience: "seeker" | "realtor",
  escrow: Escrow,
): void =>
  notify(inspection.ref, () => {
    const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;
    const other = displayName(inspection.person);
    const toRealtor = escrow.releaseAmount ?? escrow.fee;
    const toSeeker = escrow.refundAmount ?? escrow.fee + escrow.commission;

    const outcome =
      escrow.dispute.outcome === "release"
        ? audience === "realtor"
          ? `The ${naira(escrow.fee)} inspection fee is being paid to you.`
          : `The inspection fee is being paid to ${other}.`
        : escrow.dispute.outcome === "refund"
          ? audience === "seeker"
            ? `You are being refunded ${naira(toSeeker)} in full.`
            : `${other} is being refunded in full.`
          : audience === "realtor"
            ? `${naira(toRealtor)} is being paid to you and ${naira(toSeeker)} refunded to ${other}.`
            : `${naira(toSeeker)} is being refunded to you and ${naira(toRealtor)} paid to ${other}.`;

    return sendEmail({
      to,
      subject: `Viewing review decided: ${inspection.property}`,
      ...layout({
        eyebrow: "Viewings",
        preheader: outcome,
        reason: audience === "realtor" ? LISTER_REASON : SEEKER_REASON,
        blocks: [
          heading("We've reviewed this viewing"),
          lead(`${outcome}${escrow.dispute.note ? ` Reviewer's note: ${escrow.dispute.note}` : ""}`),
          viewingSlip(inspection, "Decided", "verified"),
          button(
            "Open viewing",
            audience === "realtor" ? realtorLink(inspection) : seekerLink(inspection),
          ),
        ],
      }),
    });
  });

/** To every admin, when a paid viewing's two sides disagree about what happened. */
export const sendDisputeOpened = (inspection: InspectionBrief, reason: string): void =>
  notify(inspection.ref, async () => {
    const to = await adminEmails();

    if (!to.length) return;

    await sendEmail({
      to,
      subject: `Dispute opened: ${inspection.property}`,
      ...layout({
        eyebrow: "Disputes",
        preheader: reason,
        reason: "You're getting this because you resolve disputes on INSPECTRA.",
        blocks: [
          heading("A viewing fee is in dispute"),
          lead(`${reason} The fee is frozen until an admin decides. Target: 5 business days.`),
          viewingSlip(inspection, "Disputed", "disputed"),
        ],
      }),
    });
  });

/** What a removed listing took with it, for one buyer. */
export interface RemovedListingBrief {
  ref: string;
  property: string;
  /** Their live viewing, now cancelled, if they had one. */
  slot?: Date;
  /** Whether they had an open conversation, now closed. */
  conversation: boolean;
}

/**
 * To a buyer, when the realtor deletes a listing they had business on. Both the
 * viewing and the thread drop out of the buyer's console with the listing, so this
 * mail is the only place they learn it. No link to either: both now answer 404.
 */
export const sendListingRemoved = (to: string, listing: RemovedListingBrief): void => {
  const lost = [
    ...(listing.slot ? [`your viewing on ${lagosTime(listing.slot)} is cancelled`] : []),
    ...(listing.conversation ? ["your conversation with the realtor is closed"] : []),
  ].join(", and ");

  notify(listing.ref, () =>
    sendEmail({
      to,
      subject: `Listing removed: ${listing.property}`,
      ...layout({
        eyebrow: listing.slot ? "Viewings" : "Inquiries",
        preheader: `The realtor took this listing down, so ${lost}.`,
        reason: listing.slot
          ? SEEKER_REASON
          : "You're getting this because you asked a realtor about a listing on INSPECTRA.",
        blocks: [
          heading("Listing removed"),
          lead(`The realtor took this listing down, so ${lost}.`),
          slip({
            ref: listing.ref,
            status: "Removed",
            tone: "disputed",
            title: listing.property,
            lines: listing.slot ? [lagosTime(listing.slot)] : [],
          }),
          button("Browse listings", `${envConfig.CLIENT_URL}/listings`),
        ],
      }),
    }),
  );
};

/* ---------------------------------------------------------------- *
 * Payments
 * ---------------------------------------------------------------- */

export interface PaymentBrief {
  reference: string;
  /** The plan's display name, so a receipt reads "Professional", not "professional". */
  plan: string;
  amount: number;
  /** How they paid: card, bank transfer, USSD. Whatever Flutterwave reported. */
  channel: string;
  periodEnd: Date;
}

const naira = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  maximumFractionDigits: 0,
});

/** Flutterwave reports `card`, `bank_transfer`, `ussd`; a receipt says "Card", "Bank transfer", "USSD". */
const channelName = (channel: string): string => {
  if (channel.toLowerCase() === "ussd") return "USSD";
  const words = channel.replace(/[_-]+/g, " ").toLowerCase();

  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Lagos, for the same reason a viewing time is: the reader is here. */
const until = (date: Date): string =>
  new Intl.DateTimeFormat("en-NG", {
    dateStyle: "full",
    timeZone: "Africa/Lagos",
  }).format(date);

/**
 * To the realtor, once money has actually cleared.
 *
 * A notification rather than a transactional send: by the time this fires the payment
 * is banked and the plan is already active, so a Resend outage must never turn a
 * successful charge into a failed request.
 */
export const sendPaymentReceipt = (to: string, payment: PaymentBrief): void =>
  notify(payment.reference, () =>
    sendEmail({
      to,
      subject: `Receipt for your ${payment.plan} plan`,
      ...layout({
        eyebrow: "Receipt",
        preheader: `${naira.format(payment.amount)} paid. Your ${payment.plan} plan runs until ${until(payment.periodEnd)}.`,
        reason: "You're getting this because you paid for an INSPECTRA plan.",
        blocks: [
          heading("Payment received"),
          lead("Your payment went through. Thank you."),
          slip({
            ref: payment.reference,
            status: "Paid",
            tone: "verified",
            title: `${payment.plan} plan`,
            lines: [`Runs until ${until(payment.periodEnd)}`],
          }),
          rows([
            ["Amount", naira.format(payment.amount)],
            ["Paid by", channelName(payment.channel)],
          ]),
          button("View subscription", `${envConfig.CLIENT_URL}/realtor/subscription`),
        ],
      }),
    }),
  );

export interface CourseAccessBrief {
  name: string;
  reference: string;
  amount: number;
  channel: string;
  url: string;
}

/**
 * The course link, to a guest who has just paid. A notification: the money is banked by
 * the time this fires, so a Resend outage must not fail the request. The link is the
 * buyer's only way back to the video, so the email says to keep it.
 */
export const sendCourseAccess = (to: string, course: CourseAccessBrief): void =>
  notify(course.reference, () =>
    sendEmail({
      to,
      subject: "Your INSPECTRA realtor course is ready",
      ...layout({
        eyebrow: "Realtor course",
        preheader: "Payment received. Watch the course to unlock your realtor registration.",
        reason: "You're getting this because you paid for the INSPECTRA realtor course.",
        blocks: [
          heading(`Your course is ready, ${displayName(course.name).split(" ")[0]}`),
          lead(
            "Your payment went through. Watch the video to the end and your link to register as a realtor on INSPECTRA unlocks.",
          ),
          slip({ ref: course.reference, status: "Paid", tone: "verified", title: "Realtor course" }),
          rows([
            ["Amount", naira.format(course.amount)],
            ["Paid by", channelName(course.channel || "card")],
          ]),
          button("Watch the course", course.url),
          note("Keep this email. The link above is how you come back to the video, and it is yours alone."),
        ],
      }),
    }),
  );

export interface CourseReceiptBrief extends CourseAccessBrief {
  /** The account the enrollment belongs to, read for whether it can sign in yet. */
  user: Types.ObjectId;
  paidAt: Date;
}

/**
 * The receipt for a buyer with an account: paying opened their dashboard, so that is the
 * news, not an unlock still to come. Sign-in still waits on the verification email, so an
 * unconfirmed address is told so. The reward line is a promise the token email keeps.
 */
export const sendCourseReceipt = (to: string, course: CourseReceiptBrief): void =>
  notify(course.reference, async () => {
    const account = await User.findById(course.user).select("emailVerified");
    const paidOn = new Intl.DateTimeFormat("en-NG", {
      dateStyle: "long",
      timeStyle: "short",
      timeZone: "Africa/Lagos",
    }).format(course.paidAt);

    await sendEmail({
      to,
      subject: "Receipt for your INSPECTRA realtor course",
      ...layout({
        eyebrow: "Receipt",
        preheader: `${naira.format(course.amount)} paid. Your realtor dashboard is open.`,
        reason: "You're getting this because you paid for the INSPECTRA realtor course.",
        blocks: [
          heading(`Payment received, ${displayName(course.name).split(" ")[0]}`),
          lead("Your course payment went through and your realtor dashboard is open. Thank you."),
          slip({
            ref: course.reference,
            status: "Paid",
            tone: "verified",
            title: "Realtor course",
            lines: [paidOn],
          }),
          rows([
            ["Amount", naira.format(course.amount)],
            ["Paid by", channelName(course.channel || "card")],
          ]),
          lead("Your LBT token reward is on its way. We'll email you again when it lands in your wallet."),
          button("Start the course", course.url),
          ...(account && !account.emailVerified
            ? [note("Confirm your email with the link we sent you, then sign in to reach your dashboard.")]
            : []),
        ],
      }),
    });
  });

export interface TokenRewardBrief {
  name: string;
  /** The course enrollment the reward came from. */
  reference: string;
  /** A decimal string, e.g. "25.000000000000000000". */
  tokens: string;
  walletAddress: string;
  explorerUrl?: string;
}

/** "25.000000000000000000" -> "25", "1.500000000000000000" -> "1.5". */
/** "3565.726315789473684210" -> "3,565.726315": grouped, cut (not rounded) at six decimals, like the wallet page. */
const tokenAmount = (tokens: string): string => {
  const [whole = "0", fraction = ""] = tokens.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cut = fraction.slice(0, 6).replace(/0+$/, "");

  return cut ? `${grouped}.${cut}` : grouped;
};

/**
 * The course reward has landed: LambaCard confirmed the LBT on chain in the realtor's
 * wallet. Sent once, from the moment the reward is recorded as delivered.
 */
export const sendTokenReward = (to: string, reward: TokenRewardBrief): void =>
  notify(reward.reference, () =>
    sendEmail({
      to,
      subject: `Your ${tokenAmount(reward.tokens)} LBT reward is in your wallet`,
      ...layout({
        eyebrow: "Course reward",
        preheader: `${tokenAmount(reward.tokens)} LBT from your INSPECTRA realtor course has landed in your wallet.`,
        reason: "You're getting this because you paid for the INSPECTRA realtor course.",
        blocks: [
          heading(`Your reward has arrived, ${displayName(reward.name).split(" ")[0]}`),
          lead(
            `${tokenAmount(reward.tokens)} LBT from your INSPECTRA realtor course is now in your wallet on BNB Smart Chain.`,
          ),
          slip({ ref: reward.reference, status: "Delivered", tone: "verified", title: "Course reward" }),
          rows([
            ["Tokens", `${tokenAmount(reward.tokens)} LBT`],
            ["Wallet", reward.walletAddress],
          ]),
          button("View your wallet", `${envConfig.CLIENT_URL}/realtor/wallet`),
          ...(reward.explorerUrl
            ? [note(`The transfer is public on BNB Smart Chain: ${reward.explorerUrl}`)]
            : []),
        ],
      }),
    }),
  );

/** Why a course reward stalled at LambaCard, as the purchase reported it. */
export type RewardHold = "rejected" | "reconciliation";

export interface RewardHoldBrief {
  name: string;
  email: string;
  /** The course enrollment the reward came from. */
  reference: string;
  purchaseId: string;
  /** The course payment the reward came from, so the slip says which one. */
  amount: number;
  paidAt?: Date;
}

const coursePaid = (reward: RewardHoldBrief): string[] => {
  const on = reward.paidAt
    ? ` on ${new Intl.DateTimeFormat("en-NG", { dateStyle: "long", timeZone: "Africa/Lagos" }).format(reward.paidAt)}`
    : "";

  return [`Course paid: ${naira.format(reward.amount)}${on}`];
};

/**
 * To the realtor, when their reward stalls at LambaCard. Without it the only sign is a
 * reward email that never comes. It promises nothing about timing, only that the next
 * email is the one saying it landed.
 */
export const sendRewardDelayed = (to: string, reward: RewardHoldBrief): void =>
  notify(reward.reference, () =>
    sendEmail({
      to,
      subject: "Your LBT reward is delayed",
      ...layout({
        eyebrow: "Course reward",
        preheader: "The INSPECTRA team is on it. You don't need to do anything.",
        reason: "You're getting this because you paid for the INSPECTRA realtor course.",
        blocks: [
          heading(`Your reward is delayed, ${displayName(reward.name).split(" ")[0]}`),
          lead(
            "We couldn't send the LBT tokens from your realtor course to your wallet just yet. The INSPECTRA team is working on it, and you don't need to do anything.",
          ),
          slip({
            ref: reward.reference,
            status: "Delayed",
            tone: "pending",
            title: "LBT course reward",
            lines: coursePaid(reward),
          }),
          note("We'll email you as soon as the tokens land in your wallet."),
          button("View your wallet", `${envConfig.CLIENT_URL}/realtor/wallet`),
        ],
      }),
    }),
  );

const HOLDS: Record<RewardHold, { subject: string; heading: string; lead: string; status: string }> = {
  rejected: {
    subject: "A token reward failed",
    heading: "A token reward failed",
    lead: "This realtor's course reward did not go through, and it will not retry by itself. The money for it has already been sent, so it needs following up by hand. The realtor has been told their reward is delayed.",
    status: "Failed",
  },
  reconciliation: {
    subject: "A token reward is stuck",
    heading: "A token reward is stuck",
    lead: "This realtor's course reward has not gone through yet. It may still complete by itself, and we check again every 15 minutes. If it is still stuck tomorrow, follow it up by hand. The realtor has been told their reward is delayed.",
    status: "Stuck",
  },
};

/** To every admin, when a reward stalls. Plain words, no provider names or provider states. */
export const sendRewardHeld = (reward: RewardHoldBrief, hold: RewardHold): void =>
  notify(reward.reference, async () => {
    const to = await adminEmails();

    if (!to.length) return;

    const copy = HOLDS[hold];

    await sendEmail({
      to,
      subject: `${copy.subject}: ${displayName(reward.name)}`,
      ...layout({
        eyebrow: "Course reward",
        preheader: `${displayName(reward.name)}, ${reward.reference}. ${copy.status}.`,
        reason: "You're getting this because you are an INSPECTRA admin.",
        blocks: [
          heading(copy.heading),
          lead(copy.lead),
          slip({
            ref: reward.reference,
            status: copy.status,
            tone: "disputed",
            title: "LBT course reward",
            lines: coursePaid(reward),
          }),
          rows([
            ["Realtor", displayName(reward.name)],
            ["Email", reward.email],
            ["Purchase ID", reward.purchaseId],
          ]),
          button("View enrollments", `${envConfig.CLIENT_URL}/admin/course/enrollments`),
        ],
      }),
    });
  });

export interface ReferralRewardBrief {
  /** The referrer. */
  name: string;
  /** The first name of the realtor they referred, whose course paid for it. */
  referredName: string;
  reference: string;
  tokens: string;
  walletAddress: string;
  explorerUrl?: string;
}

/** To the referrer, once the tokens from a course they referred are on chain. */
export const sendReferralReward = (to: string, reward: ReferralRewardBrief): void =>
  notify(`${reward.reference} referral`, () =>
    sendEmail({
      to,
      subject: `You earned ${tokenAmount(reward.tokens)} LBT for a referral`,
      ...layout({
        eyebrow: "Referral reward",
        preheader: `${displayName(reward.referredName)} joined INSPECTRA through your link.`,
        reason: "You're getting this because a realtor you referred paid for the INSPECTRA realtor course.",
        blocks: [
          heading(`Your referral paid off, ${displayName(reward.name).split(" ")[0]}`),
          lead(
            `${displayName(reward.referredName)} joined INSPECTRA through your link. ${tokenAmount(reward.tokens)} LBT is now in your wallet on BNB Smart Chain.`,
          ),
          slip({ ref: reward.reference, status: "Delivered", tone: "verified", title: "Referral reward" }),
          rows([
            ["Tokens", `${tokenAmount(reward.tokens)} LBT`],
            ["Wallet", reward.walletAddress],
          ]),
          button("View your wallet", `${envConfig.CLIENT_URL}/realtor/wallet`),
          ...(reward.explorerUrl
            ? [note(`The transfer is public on BNB Smart Chain: ${reward.explorerUrl}`)]
            : []),
        ],
      }),
    }),
  );

export interface TransferOutcomeBrief {
  id: string;
  name: string;
  symbol: string;
  /** A decimal string in token units, as the realtor typed it. */
  amount: string;
  destinationAddress: string;
  outcome: "sent" | "failed";
  at: Date;
  explorerUrl?: string;
}

/** "0x1234567890abcdef...cdef" -> "0x1234...cdef", for the card. The full address is in the rows. */
const shortAddress = (address: string): string =>
  address.length > 14 ? `${address.slice(0, 6)}...${address.slice(-4)}` : address;

/**
 * To the realtor, once tokens they sent out have gone through or failed. A refusal at the
 * moment of sending is read on screen and never mailed; this covers the ones that end later.
 * "If this wasn't you" goes on a sent one only: that is the one where tokens left.
 */
export const sendTransferOutcome = (to: string, transfer: TransferOutcomeBrief): void => {
  const sent = transfer.outcome === "sent";
  const amount = `${tokenAmount(transfer.amount)} ${transfer.symbol}`;
  const on = new Intl.DateTimeFormat("en-NG", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Africa/Lagos",
  }).format(transfer.at);

  notify(transfer.id, () =>
    sendEmail({
      to,
      subject: sent ? `You sent ${amount}` : `Your ${amount} transfer didn't go through`,
      ...layout({
        eyebrow: "Wallet",
        preheader: sent
          ? `${amount} has left your wallet.`
          : `Your ${transfer.symbol} is still in your wallet.`,
        reason: "You're getting this because you sent tokens from your INSPECTRA wallet.",
        blocks: [
          heading(sent ? "Your transfer went through" : "Your transfer didn't go through"),
          lead(
            sent
              ? `${amount} has left your INSPECTRA wallet and reached the address below.`
              : `We couldn't complete your transfer of ${amount}, so it is still in your wallet. You can try again from your wallet.`,
          ),
          slip({
            ref: `TRF-${transfer.id.slice(-6).toUpperCase()}`,
            status: sent ? "Sent" : "Failed",
            tone: sent ? "verified" : "disputed",
            title: amount,
            lines: [`To ${shortAddress(transfer.destinationAddress)}`],
          }),
          rows([
            ["Amount", amount],
            ["To", transfer.destinationAddress],
            [sent ? "Sent" : "Tried", on],
          ]),
          button("View your wallet", `${envConfig.CLIENT_URL}/realtor/wallet`),
          ...(sent && transfer.explorerUrl
            ? [note(`The transfer is public on BNB Smart Chain: ${transfer.explorerUrl}`)]
            : []),
          ...(sent
            ? [note(`If you didn't make this transfer, change your password now and write to ${envConfig.SUPPORT_EMAIL}.`)]
            : []),
        ],
      }),
    }),
  );
};

export interface VirtualAccountBrief {
  accountNumber: string;
  accountName: string;
  bankName: string;
}

/** To the realtor, once Planbok has opened the account. Sent once, not on a repeat open. */
export const sendVirtualAccountOpened = (to: string, account: VirtualAccountBrief): void =>
  notify(to, () =>
    sendEmail({
      to,
      subject: "Your virtual account is open",
      ...layout({
        eyebrow: "Virtual account",
        preheader: `Your NGN account ${account.accountNumber} at ${account.bankName} is ready.`,
        reason: "You're getting this because you opened a virtual account on INSPECTRA.",
        blocks: [
          heading("Your virtual account is open"),
          lead(
            "Inspection fees you earn are paid into this account once each viewing is confirmed.",
          ),
          rows([
            ["Account number", account.accountNumber],
            ["Account name", account.accountName],
            ["Bank", account.bankName],
          ]),
          button("View account", `${envConfig.CLIENT_URL}/realtor/virtual-account`),
        ],
      }),
    }),
  );

/* ------------------------------------------------------------------ *
 * Property requests: the seeker waitlist. Nothing is listed yet, so the
 * only promise these make is a notification when matching homes go live.
 * ------------------------------------------------------------------ */

const INTENT_LABELS: Record<RequestIntent, string> = {
  rent: "Rent",
  sale: "Buy",
  lease: "Lease",
  shortlet: "Shortlet",
};

const BUDGET_PERIODS: Record<RequestIntent, string> = {
  rent: " a year",
  sale: "",
  lease: " a year",
  shortlet: " a night",
};

const CITY_LABELS: Record<RequestCity, string> = {
  lagos: "Lagos",
  "port-harcourt": "Port Harcourt",
  abuja: "Abuja",
};

const TIMELINE_LABELS: Record<RequestTimeline, string> = {
  now: "As soon as possible",
  "3-months": "Within 3 months",
  "6-months": "Within 6 months",
  exploring: "Just exploring",
};

/** "self-contained" -> "Self contained". The client owns the real labels; this is close enough for mail. */
const slugLabel = (slug: string): string =>
  slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, " ");

/** What an email says about a request: the whole brief, so the seeker can check it. */
export interface RequestBrief {
  id: string;
  intent: RequestIntent;
  category: string;
  type?: string;
  city: RequestCity;
  areas: string[];
  budgetMin?: number;
  budgetMax: number;
  bedrooms?: number;
  timeline: RequestTimeline;
}

export const requestRef = (id: string): string => `REQ-${id.slice(-6).toUpperCase()}`;

const requestRows = (request: RequestBrief): Block => {
  const budget =
    request.budgetMin != null
      ? `${naira.format(request.budgetMin)} to ${naira.format(request.budgetMax)}`
      : `Up to ${naira.format(request.budgetMax)}`;

  const pairs: [string, string][] = [
    ["Looking to", INTENT_LABELS[request.intent]],
    ["Property", slugLabel(request.type ?? request.category)],
    ["City", CITY_LABELS[request.city]],
  ];

  if (request.areas.length) pairs.push(["Areas", request.areas.join(", ")]);
  if (request.bedrooms != null) pairs.push(["Bedrooms", `${request.bedrooms}+`]);
  pairs.push(["Budget", `${budget}${BUDGET_PERIODS[request.intent]}`]);
  pairs.push(["When", TIMELINE_LABELS[request.timeline]]);

  return rows(pairs);
};

const REQUEST_REASON =
  "You're getting this because you asked INSPECTRA to tell you about matching homes.";

/** To the seeker, when a request is filed. */
export const sendRequestReceived = (to: string, request: RequestBrief): void =>
  notify(requestRef(request.id), () =>
    sendEmail({
      to,
      subject: "You're on the INSPECTRA waitlist",
      ...layout({
        eyebrow: "Waitlist",
        preheader: "We'll tell you when verified homes matching your request go live.",
        reason: REQUEST_REASON,
        blocks: [
          heading("Your request is in"),
          lead(
            "INSPECTRA is not listing homes yet. When verified properties that match this request go live, you'll be among the first to hear.",
          ),
          slip({
            ref: requestRef(request.id),
            status: "Active",
            tone: "neutral",
            title: `${INTENT_LABELS[request.intent]} in ${CITY_LABELS[request.city]}`,
          }),
          requestRows(request),
          note(
            "Requests stay active for 90 days. We'll check in before then to ask if you're still looking.",
          ),
          button("View your requests", `${envConfig.CLIENT_URL}/dashboard/requests`),
        ],
      }),
    }),
  );

export default sendEmail;
