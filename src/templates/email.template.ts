import envConfig from "../config/env.config.js";

/** One piece of an email, written twice: the HTML part and the plain-text part. */
export interface Block {
  html: string;
  text: string;
}

export type Tone = "verified" | "pending" | "disputed" | "neutral";

const C = {
  canvas: "#F4F3EE",
  card: "#FFFFFF",
  stub: "#F8F7F2",
  line: "#E2E0D6",
  perforation: "#CFCBBD",
  ink: "#14212B",
  muted: "#55636F",
  faint: "#8A939E",
  night: "#071428",
  brand: "#1AACF0",
  brandLight: "#38D4FF",
  brandDeep: "#1565D8",
  link: "#0A6AA6",
  button: "#0A2636",
};

const TONES: Record<Tone, string> = {
  verified: "#0F9D6E",
  pending: "#B7791F",
  disputed: "#C2410C",
  neutral: "#55636F",
};

const WHATSAPP = { green: "#25D366", deep: "#128C4A", tint: "#EEFBF3", line: "#BFEBD0" };

const DISPLAY = "'Bricolage Grotesque','Segoe UI',Helvetica,Arial,sans-serif";
const BODY = "'DM Sans','Segoe UI',Helvetica,Arial,sans-serif";

/** Names, messages and reviewer notes are user input: everything interpolated passes here. */
const escape = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const multiline = (value: string): string => escape(value).replace(/\r?\n/g, "<br>");

const space = (px: number): string =>
  `<tr><td height="${px}" style="height:${px}px;font-size:0;line-height:0;">&nbsp;</td></tr>`;

const row = (inner: string, gap = 0): string =>
  `${gap ? space(gap) : ""}<tr><td class="px" style="padding:0 40px;">${inner}</td></tr>`;

export const heading = (value: string): Block => ({
  html: row(
    `<h1 class="t-ink" style="margin:0;font-family:${DISPLAY};font-size:26px;line-height:1.2;font-weight:700;letter-spacing:-0.02em;color:${C.ink};">${escape(value)}</h1>`,
  ),
  text: value,
});

export const lead = (value: string): Block => ({
  html: row(
    `<p class="t-muted" style="margin:0;font-family:${BODY};font-size:16px;line-height:1.6;color:${C.muted};">${escape(value)}</p>`,
    12,
  ),
  text: value,
});

/** Small print under an action: link expiry, "ignore this if it wasn't you". */
export const note = (value: string): Block => ({
  html: row(
    `<p class="t-faint" style="margin:0;font-family:${BODY};font-size:13px;line-height:1.6;color:${C.faint};">${escape(value)}</p>`,
    20,
  ),
  text: value,
});

interface Slip {
  ref: string;
  status: string;
  tone: Tone;
  title: string;
  lines?: string[];
}

/**
 * The ref slip: the record the email is about, as a ticket. The stub carries the ref and
 * its status, a dashed perforation, then the title and whatever identifies it.
 */
export const slip = ({ ref, status, tone, title, lines = [] }: Slip): Block => {
  const details = lines
    .map(
      (line) =>
        `<p class="t-muted" style="margin:6px 0 0;font-family:${BODY};font-size:14px;line-height:1.5;color:${C.muted};font-variant-numeric:tabular-nums;">${escape(line)}</p>`,
    )
    .join("");

  return {
    html: row(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="b-line" style="border:1px solid ${C.line};border-radius:12px;border-collapse:separate;">
        <tr>
          <td class="stack stub bg-stub" width="150" valign="top" style="width:150px;padding:18px 18px 18px 20px;background:${C.stub};border-radius:12px 0 0 12px;">
            <p class="t-faint" style="margin:0;font-family:${BODY};font-size:11px;line-height:1.4;letter-spacing:0.12em;text-transform:uppercase;color:${C.faint};">Ref</p>
            <p class="t-ink" style="margin:4px 0 0;font-family:${DISPLAY};font-size:15px;line-height:1.3;font-weight:700;color:${C.ink};font-variant-numeric:tabular-nums;overflow-wrap:anywhere;word-break:break-word;">${escape(ref)}</p>
            <p style="margin:12px 0 0;font-family:${BODY};font-size:11px;line-height:1.4;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${TONES[tone]};"><span style="display:inline-block;width:7px;height:7px;border-radius:7px;background:${TONES[tone]};vertical-align:middle;font-size:0;line-height:0;">&nbsp;</span>&nbsp;${escape(status)}</p>
          </td>
          <td class="stack slip-body bg-card" valign="top" style="padding:18px 20px;border-left:2px dashed ${C.perforation};background:${C.card};border-radius:0 12px 12px 0;">
            <p class="t-ink" style="margin:0;font-family:${DISPLAY};font-size:17px;line-height:1.35;font-weight:600;color:${C.ink};">${escape(title)}</p>
            ${details}
          </td>
        </tr>
      </table>`,
      24,
    ),
    text: [`${title}`, ...lines, `${ref} · ${status}`].join("\n"),
  };
};

/** A message or note quoted from a person, kept in their words. */
export const quote = (label: string, body: string): Block => ({
  html: row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td class="bg-stub" style="padding:16px 20px;background:${C.stub};border-left:3px solid ${C.brand};border-radius:0 10px 10px 0;">
          <p class="t-faint" style="margin:0 0 6px;font-family:${BODY};font-size:11px;line-height:1.4;letter-spacing:0.12em;text-transform:uppercase;color:${C.faint};">${escape(label)}</p>
          <p class="t-ink" style="margin:0;font-family:${BODY};font-size:15px;line-height:1.6;color:${C.ink};">${multiline(body)}</p>
        </td>
      </tr>
    </table>`,
    20,
  ),
  text: `${label}:\n${body}`,
});

/** Named items that each need attention, such as the documents a reviewer flagged. */
export const list = (
  label: string,
  items: { name: string; detail: string }[],
  tone: Tone,
): Block => ({
  html: row(
    `${label ? `<p class="t-faint" style="margin:0 0 4px;font-family:${BODY};font-size:11px;line-height:1.4;letter-spacing:0.12em;text-transform:uppercase;color:${C.faint};">${escape(label)}</p>` : ""}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      ${items
        .map(
          (item) => `<tr>
        <td width="14" valign="top" style="width:14px;padding:19px 0 0;font-size:0;line-height:0;"><span style="display:inline-block;width:6px;height:6px;border-radius:6px;background:${TONES[tone]};font-size:0;line-height:0;">&nbsp;</span></td>
        <td class="b-line" style="padding:10px 0;border-bottom:1px solid ${C.line};">
          <p class="t-ink" style="margin:0;font-family:${BODY};font-size:15px;line-height:1.5;font-weight:600;color:${C.ink};">${escape(item.name)}</p>
          <p class="t-muted" style="margin:2px 0 0;font-family:${BODY};font-size:14px;line-height:1.5;color:${C.muted};">${multiline(item.detail)}</p>
        </td>
      </tr>`,
        )
        .join("")}
    </table>`,
    20,
  ),
  text: [...(label ? [`${label}:`] : []), ...items.map((item) => `- ${item.name}: ${item.detail}`)].join("\n"),
});

/** Label and value pairs, such as the lines of a receipt. */
export const rows = (pairs: [string, string][]): Block => ({
  html: row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      ${pairs
        .map(
          ([label, value]) => `<tr>
        <td class="b-line t-muted" style="padding:12px 0;border-bottom:1px solid ${C.line};font-family:${BODY};font-size:14px;line-height:1.5;color:${C.muted};">${escape(label)}</td>
        <td class="b-line t-ink" align="right" style="padding:12px 0 12px 16px;border-bottom:1px solid ${C.line};font-family:${BODY};font-size:15px;line-height:1.5;font-weight:600;color:${C.ink};font-variant-numeric:tabular-nums;word-break:break-word;">${escape(value)}</td>
      </tr>`,
        )
        .join("")}
    </table>`,
    20,
  ),
  text: pairs.map(([label, value]) => `${label}: ${value}`).join("\n"),
});

/** A short uppercase label that opens a section of a longer email. */
export const label = (value: string): Block => ({
  html: row(
    `<p class="t-faint" style="margin:0;font-family:${BODY};font-size:11px;line-height:1.4;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${C.faint};">${escape(value)}</p>`,
    32,
  ),
  text: value.toUpperCase(),
});

/** Letter paragraphs in the reading colour, for an email written by a person. */
export const prose = (paragraphs: string[]): Block => ({
  html: paragraphs
    .map((paragraph, index) =>
      row(
        `<p class="t-ink" style="margin:0;font-family:${BODY};font-size:16px;line-height:1.75;color:#24323D;">${multiline(paragraph)}</p>`,
        index ? 16 : 20,
      ),
    )
    .join(""),
  text: paragraphs.join("\n\n"),
});

interface Signature {
  name: string;
  role: string;
  /** An absolute URL; mail clients cannot reach a relative one. */
  photo?: string;
  signoff?: string;
}

/** The sign-off of a personal note: the closing line, then the face and name behind it. */
export const signature = ({ name, role, photo, signoff = "Welcome aboard," }: Signature): Block => ({
  html: row(
    `<p class="t-ink" style="margin:0 0 14px;font-family:${BODY};font-size:16px;line-height:1.6;color:#24323D;">${escape(signoff)}</p>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
      <tr>
        ${photo ? `<td valign="middle" width="64" style="width:64px;padding:0 14px 0 0;"><img src="${escape(photo)}" width="56" height="56" alt="${escape(name)}" style="display:block;width:56px;height:56px;border-radius:56px;object-fit:cover;border:2px solid ${C.brand};"></td>` : ""}
        <td valign="middle">
          <p class="t-ink" style="margin:0;font-family:${DISPLAY};font-size:22px;line-height:1.2;font-weight:700;letter-spacing:-0.01em;color:${C.ink};">${escape(name)}</p>
          <p class="t-faint" style="margin:4px 0 0;font-family:${BODY};font-size:13px;line-height:1.4;letter-spacing:0.04em;color:${C.faint};">${escape(role)}</p>
        </td>
      </tr>
    </table>`,
    28,
  ),
  text: `${signoff}\n${name}\n${role}`,
});

interface Hero {
  eyebrow: string;
  title: string;
  body: string;
  /** Short wins shown as stacked tiles under the copy. */
  perks?: { title: string; detail: string }[];
}

/** The dark opening panel of a celebratory email: a big line, then what is in it for them. */
export const hero = ({ eyebrow, title, body, perks = [] }: Hero): Block => {
  const tiles = perks
    .map(
      (perk, index) =>
        `<tr><td style="padding:${index ? "8px" : "0"} 0 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;border-radius:12px;background:rgba(255,255,255,0.06);border:1px solid rgba(56,212,255,0.22);">
            <tr><td style="padding:14px 14px 16px;">
              <p style="margin:0;font-family:${DISPLAY};font-size:15px;line-height:1.3;font-weight:700;color:#FFFFFF;"><span style="color:${C.brandLight};">&#10022;</span>&nbsp;${escape(perk.title)}</p>
              <p style="margin:4px 0 0;font-family:${BODY};font-size:13px;line-height:1.5;color:#B9C7D3;">${escape(perk.detail)}</p>
            </td></tr>
          </table>
        </td></tr>`,
    )
    .join("");

  return {
    html: row(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;border-radius:16px;background:${C.night};background-image:radial-gradient(90% 120% at 100% 0%,rgba(26,172,240,0.38),rgba(7,20,40,0) 62%),radial-gradient(70% 90% at 0% 100%,rgba(21,101,216,0.30),rgba(7,20,40,0) 60%);">
        <tr>
          <td class="hero-pad" style="padding:32px 28px;">
            <p style="margin:0;font-family:${BODY};font-size:11px;line-height:1.4;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${C.brandLight};">${escape(eyebrow)}</p>
            <h1 class="hero-title" style="margin:12px 0 0;font-family:${DISPLAY};font-size:34px;line-height:1.1;font-weight:800;letter-spacing:-0.03em;color:#FFFFFF;">${escape(title)}</h1>
            <p style="margin:14px 0 0;font-family:${BODY};font-size:16px;line-height:1.6;color:#C9D6E0;">${escape(body)}</p>
            ${tiles ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;">${tiles}</table>` : ""}
          </td>
        </tr>
      </table>`,
    ),
    text: [eyebrow.toUpperCase(), title, body, ...perks.map((perk) => `* ${perk.title}: ${perk.detail}`)].join("\n"),
  };
};

interface Step {
  title: string;
  detail: string;
  /** What finishing the step opens up, shown as a tag under it. */
  unlocks?: string;
  links?: { label: string; url: string }[];
}

/** Numbered things to do in order, each with its own links to where it is done. */
export const steps = (items: Step[]): Block => ({
  html: row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      ${items
        .map(
          (item, index) => `<tr>
        <td width="44" valign="top" style="width:44px;padding:16px 0 0;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td align="center" valign="middle" width="30" height="30" class="step-dot" style="width:30px;height:30px;border-radius:30px;background:${C.night};font-family:${DISPLAY};font-size:14px;line-height:30px;font-weight:700;color:${C.brandLight};">${index + 1}</td>
          </tr></table>
        </td>
        <td class="b-line" style="padding:16px 0;${index < items.length - 1 ? `border-bottom:1px solid ${C.line};` : ""}">
          <p class="t-ink" style="margin:4px 0 0;font-family:${DISPLAY};font-size:17px;line-height:1.35;font-weight:600;color:${C.ink};">${escape(item.title)}</p>
          <p class="t-muted" style="margin:4px 0 0;font-family:${BODY};font-size:14px;line-height:1.6;color:${C.muted};">${escape(item.detail)}</p>
          ${item.unlocks ? `<p style="margin:10px 0 0;"><span class="unlock" style="display:inline-block;padding:4px 10px;border-radius:999px;background:#E6F6EF;font-family:${BODY};font-size:12px;line-height:1.4;font-weight:700;color:${TONES.verified};">&#128275;&nbsp;Unlocks: ${escape(item.unlocks)}</span></p>` : ""}
          ${(item.links ?? []).map((link) => `<p style="margin:8px 0 0;font-family:${BODY};font-size:14px;line-height:1.4;font-weight:600;"><a class="lnk" href="${escape(link.url)}" target="_blank" style="color:${C.link};text-decoration:none;">${escape(link.label)} &rarr;</a></p>`).join("")}
        </td>
      </tr>`,
        )
        .join("")}
    </table>`,
    12,
  ),
  text: items
    .map(
      (item, index) =>
        [
          `${index + 1}. ${item.title}`,
          item.detail,
          ...(item.unlocks ? [`Unlocks: ${item.unlocks}`] : []),
          ...(item.links ?? []).map((link) => `${link.label}: ${link.url}`),
        ].join("\n"),
    )
    .join("\n\n"),
});

interface Feature {
  eyebrow: string;
  title: string;
  detail: string;
  points?: string[];
  /** A figure set beside the title, such as a price. */
  tag?: string;
  action: { label: string; url: string };
  /** night: the dark brand card for the main offer; whatsapp: the green community card. */
  look: "night" | "whatsapp";
}

/** A card that sells one thing outside the email's main action: a course, a community. */
export const feature = ({ eyebrow, title, detail, points = [], tag, action, look }: Feature): Block => {
  const night = look === "night";
  const accent = night ? C.brandLight : WHATSAPP.deep;
  const ink = night ? "#FFFFFF" : C.ink;
  const muted = night ? "#B9C7D3" : C.muted;
  const inkClass = night ? "" : "t-ink";
  const mutedClass = night ? "" : "t-muted";

  const list = points
    .map(
      (point) =>
        `<tr>
          <td width="18" valign="top" style="width:18px;padding:7px 0 0;font-size:0;line-height:0;"><span style="display:inline-block;width:6px;height:6px;border-radius:6px;background:${accent};font-size:0;line-height:0;">&nbsp;</span></td>
          <td class="${mutedClass}" style="padding:2px 0;font-family:${BODY};font-size:14px;line-height:1.5;color:${muted};">${escape(point)}</td>
        </tr>`,
    )
    .join("");

  return {
    html: row(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="${night ? "" : "wa-card"}" style="border-collapse:separate;border-radius:14px;${night ? `background:${C.night};background-image:radial-gradient(120% 140% at 100% 0%,rgba(26,172,240,0.28),rgba(7,20,40,0) 60%);` : `background:${WHATSAPP.tint};border:1px solid ${WHATSAPP.line};`}">
        <tr>
          <td style="padding:24px 24px 26px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td valign="top">
                  <p style="margin:0;font-family:${BODY};font-size:11px;line-height:1.4;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${accent};">${escape(eyebrow)}</p>
                </td>
                ${tag ? `<td align="right" valign="top" style="font-family:${DISPLAY};font-size:15px;line-height:1.2;font-weight:700;color:${ink};white-space:nowrap;" class="${inkClass}">${escape(tag)}</td>` : ""}
              </tr>
            </table>
            <p class="${inkClass}" style="margin:10px 0 0;font-family:${DISPLAY};font-size:20px;line-height:1.3;font-weight:700;letter-spacing:-0.01em;color:${ink};">${escape(title)}</p>
            <p class="${mutedClass}" style="margin:8px 0 0;font-family:${BODY};font-size:14px;line-height:1.6;color:${muted};">${escape(detail)}</p>
            ${list ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:12px;">${list}</table>` : ""}
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:20px;">
              <tr>
                <td align="center" bgcolor="${night ? C.brand : WHATSAPP.green}" style="border-radius:999px;background:${night ? C.brand : WHATSAPP.green};">
                  <a href="${escape(action.url)}" target="_blank" style="display:inline-block;padding:12px 22px;font-family:${BODY};font-size:14px;line-height:1.2;font-weight:700;color:${C.night};text-decoration:none;border-radius:999px;">${escape(action.label)} &rarr;</a>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>`,
      16,
    ),
    text: [
      `${eyebrow}${tag ? ` (${tag})` : ""}`,
      title,
      detail,
      ...points.map((point) => `- ${point}`),
      `${action.label}: ${action.url}`,
    ].join("\n"),
  };
};

/** The one action an email asks for, with the raw link under it for clients that block buttons. */
export const button = (label: string, url: string): Block => ({
  html: `${row(
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="btn">
      <tr>
        <td class="btn-cell" align="center" bgcolor="${C.button}" style="border-radius:10px;background:${C.button};">
          <a href="${escape(url)}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:${BODY};font-size:15px;line-height:1.2;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:10px;">${escape(label)} &rarr;</a>
        </td>
      </tr>
    </table>`,
    28,
  )}${row(
    `<p class="t-faint" style="margin:0;font-family:${BODY};font-size:12px;line-height:1.6;color:${C.faint};">Button not working? Paste this link into your browser:<br><a class="lnk" href="${escape(url)}" target="_blank" style="color:${C.link};text-decoration:underline;word-break:break-all;">${escape(url)}</a></p>`,
    16,
  )}`,
  text: `${label}:\n${url}`,
});

const STYLES = `
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  body { margin:0; padding:0; width:100% !important; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table { border-collapse:collapse; mso-table-lspace:0; mso-table-rspace:0; }
  a { color:${C.link}; }
  @media screen and (max-width:620px) {
    .container { width:100% !important; }
    .px { padding-left:20px !important; padding-right:20px !important; }
    .stack { display:block !important; width:100% !important; box-sizing:border-box; }
    .stub { border-radius:12px 12px 0 0 !important; }
    .slip-body { border-left:0 !important; border-top:2px dashed ${C.perforation} !important; border-radius:0 0 12px 12px !important; }
    .btn { width:100% !important; }
    .btn-cell a { display:block !important; }
    h1 { font-size:23px !important; }
    .hero-title { font-size:28px !important; }
    .hero-pad { padding:26px 20px !important; }
  }
  @media (prefers-color-scheme: dark) {
    .bg-canvas { background:#0B141B !important; }
    .bg-card { background:#101C25 !important; }
    .bg-stub { background:#16232E !important; }
    .b-line { border-color:#253540 !important; }
    .t-ink { color:#E9F0F4 !important; }
    .t-muted { color:#93A2AD !important; }
    .t-faint { color:#61717C !important; }
    .slip-body { border-color:#3A4C58 !important; }
    .wa-card { background:#0F2219 !important; border-color:#1E4A33 !important; }
    .unlock { background:#0F2A20 !important; color:#4ADE9A !important; }
    .step-dot { background:${C.brand} !important; color:${C.night} !important; }
    .btn-cell { background:${C.brand} !important; }
    .btn-cell a { color:${C.night} !important; }
    .lnk { color:#7AD4FF !important; }
  }
  [data-ogsc] .bg-canvas { background:#0B141B !important; }
  [data-ogsc] .bg-card { background:#101C25 !important; }
  [data-ogsc] .bg-stub { background:#16232E !important; }
  [data-ogsc] .t-ink { color:#E9F0F4 !important; }
  [data-ogsc] .t-muted { color:#93A2AD !important; }
`;

interface Layout {
  /** The area this email belongs to, shown in the header: Account, Listings, Viewings. */
  eyebrow: string;
  /** The line inboxes show after the subject. */
  preheader: string;
  blocks: Block[];
  /** Why this person received it, for the footer. */
  reason: string;
}

export const layout = ({ eyebrow, preheader, blocks, reason }: Layout): Block => {
  const site = envConfig.CLIENT_URL;
  const host = site.replace(/^https?:\/\//, "").replace(/\/$/, "");
  // Zero-width padding keeps the inbox preview from running on into the body copy.
  const filler = "&#847;&zwnj;&nbsp;".repeat(60);

  const html = `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="x-apple-disable-message-reformatting">
<title>INSPECTRA</title>
<!--[if !mso]><!-->
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,700;12..96,800&family=DM+Sans:opsz,wght@9..40,400;9..40,600;9..40,700&display=swap" rel="stylesheet">
<!--<![endif]-->
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>${STYLES}</style>
</head>
<body class="bg-canvas" style="margin:0;padding:0;background:${C.canvas};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${C.canvas};opacity:0;">${escape(preheader)}${filler}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg-canvas" style="background:${C.canvas};">
  <tr>
    <td align="center" style="padding:32px 12px;">
      <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="container" style="width:600px;max-width:600px;">
        <tr>
          <td style="background:${C.night};border-radius:16px 16px 0 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td class="px" style="padding:22px 40px;font-family:${DISPLAY};font-size:17px;line-height:1;font-weight:800;letter-spacing:0.18em;color:#FFFFFF;">INSPECTRA</td>
                <td class="px" align="right" style="padding:22px 40px;font-family:${BODY};font-size:11px;line-height:1;letter-spacing:0.14em;text-transform:uppercase;color:${C.brandLight};">${escape(eyebrow)}</td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td height="3" style="height:3px;font-size:0;line-height:0;background:${C.brand};background-image:linear-gradient(90deg,${C.brandLight},${C.brand} 45%,${C.brandDeep});">&nbsp;</td>
        </tr>
        <tr>
          <td class="bg-card b-line" style="background:${C.card};border:1px solid ${C.line};border-top:0;border-radius:0 0 16px 16px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              ${space(36)}
              ${blocks.map((block) => block.html).join("")}
              ${space(40)}
            </table>
          </td>
        </tr>
        <tr>
          <td class="px" style="padding:24px 40px 0;">
            <p class="t-faint" style="margin:0;font-family:${BODY};font-size:12px;line-height:1.7;color:${C.faint};">${escape(reason)}</p>
            <p class="t-faint" style="margin:8px 0 0;font-family:${BODY};font-size:12px;line-height:1.7;color:${C.faint};">INSPECTRA · Verified properties and verified realtors, across Nigeria · <a class="lnk" href="${escape(site)}" target="_blank" style="color:${C.link};text-decoration:none;">${escape(host)}</a></p>
          </td>
        </tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td>
  </tr>
</table>
</body>
</html>`;

  const text = [
    "INSPECTRA",
    ...blocks.map((block) => block.text),
    "--",
    reason,
    site,
  ].join("\n\n");

  return { html, text };
};
