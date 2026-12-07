import envConfig from "../config/env.config.js";
import AppError from "../error/app.error.js";

/**
 * Flutterwave v3 transfers, over plain fetch like the checkout in payment.controller.
 * Escrow releases go out through here: money leaves INSPECTRA's Flutterwave balance
 * for a realtor's account.
 */

export type TransferStatus = "NEW" | "PENDING" | "SUCCESSFUL" | "FAILED";

export interface FlwTransfer {
  id: number;
  reference: string;
  amount: number;
  status: TransferStatus;
  /** What Flutterwave charged for it, debited from our balance on top of the amount. */
  fee?: number;
  complete_message?: string;
}

/**
 * Flutterwave answered and said no: nothing was sent, so trying again later is safe.
 * Anything else that goes wrong (a timeout, a 5xx) leaves it unknown whether the
 * transfer exists, and that must not be retried blind.
 */
export class TransferRejected extends Error {}

const headers = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${envConfig.FLW_SECRET_KEY}`,
};

export const createTransfer = async (input: {
  bankCode: string;
  accountNumber: string;
  amount: number;
  reference: string;
  narration: string;
}): Promise<FlwTransfer> => {
  const response = await fetch(`${envConfig.FLW_BASE_URL}/transfers`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      account_bank: input.bankCode,
      account_number: input.accountNumber,
      amount: input.amount,
      narration: input.narration,
      currency: "NGN",
      debit_currency: "NGN",
      reference: input.reference,
    }),
  });

  const body = (await response.json().catch(() => ({}))) as {
    status?: string;
    message?: string;
    data?: FlwTransfer;
  };

  if (response.status >= 400 && response.status < 500)
    throw new TransferRejected(body.message ?? `Transfer refused (${response.status})`);

  if (!response.ok || body.status !== "success" || !body.data)
    throw new Error(body.message ?? `Transfer service error (${response.status})`);

  return body.data;
};

export interface FlwRefund {
  id: number;
  amount_refunded: number;
  /** `completed…` is done; `processing` and `pending-…` are still in flight. */
  status: string;
}

export const refundDone = (refund: FlwRefund): boolean => refund.status.startsWith("completed");

/**
 * Returns a charge to the payer's original method, out of INSPECTRA's balance. The
 * same rule as a transfer: a 4xx means Flutterwave said no, so nothing was refunded.
 */
export const createRefund = async (transactionId: number, amount: number): Promise<FlwRefund> => {
  const response = await fetch(`${envConfig.FLW_BASE_URL}/transactions/${transactionId}/refund`, {
    method: "POST",
    headers,
    body: JSON.stringify({ amount, comments: "INSPECTRA inspection refund" }),
  });

  const body = (await response.json().catch(() => ({}))) as {
    status?: string;
    message?: string;
    data?: FlwRefund;
  };

  if (response.status >= 400 && response.status < 500)
    throw new TransferRejected(body.message ?? `Refund refused (${response.status})`);

  if (!response.ok || body.status !== "success" || !body.data)
    throw new Error(body.message ?? `Refund service error (${response.status})`);

  return body.data;
};

/** A refund as Flutterwave holds it. Refund webhooks are off by default, so this is polled. */
export const getRefund = async (id: number): Promise<FlwRefund> => {
  const response = await fetch(`${envConfig.FLW_BASE_URL}/refunds/${id}`, { headers });
  const body = (await response.json().catch(() => ({}))) as { data?: FlwRefund };

  if (!response.ok || !body.data) throw new Error(`Could not read refund ${id}`);

  return body.data;
};

/**
 * Flutterwave's fee for an NGN bank transfer of this amount, in naira. The reply is
 * `data: [{ currency, fee_type: "value", fee }]`; the fee can carry three decimals (26.875).
 */
export const getTransferFee = async (amount: number): Promise<number> => {
  const query = new URLSearchParams({ amount: String(amount), currency: "NGN", type: "account" });
  const response = await fetch(`${envConfig.FLW_BASE_URL}/transfers/fee?${query}`, { headers });
  const body = (await response.json().catch(() => ({}))) as {
    message?: string;
    data?: { currency?: string; fee_type?: string; fee?: number }[];
  };

  const quote = body.data?.find((entry) => entry.currency === "NGN");
  if (!response.ok || quote?.fee_type !== "value" || typeof quote.fee !== "number")
    throw new Error(body.message ?? `Could not read the transfer fee (${response.status})`);

  return quote.fee;
};

/** The transfer as Flutterwave holds it. Trusted over any webhook body. */
export const getTransfer = async (id: number): Promise<FlwTransfer> => {
  const response = await fetch(`${envConfig.FLW_BASE_URL}/transfers/${id}`, { headers });
  const body = (await response.json().catch(() => ({}))) as { data?: FlwTransfer };

  if (!response.ok || !body.data) throw new Error(`Could not read transfer ${id}`);

  return body.data;
};

/* ------------------------------------------------------------------ *
 * Checkout: a hosted Flutterwave page, and the read-back that is the only
 * trusted thing about a charge. Shared by plan, inspection and course payments.
 * ------------------------------------------------------------------ */

export interface FlwTransaction {
  id: number;
  tx_ref: string;
  flw_ref: string;
  amount: number;
  currency: string;
  status: string;
  payment_type?: string;
  /** Flutterwave's fee on the charge, in naira. */
  app_fee?: number;
  card?: { last_4digits?: string; type?: string };
  meta?: {
    reference?: string;
    user?: string;
    tier?: string;
    cadence?: string;
    kind?: string;
    inspection?: string;
    // A course buyer is a guest, so their checkout carries who they are.
    fullname?: string;
    email?: string;
    phone?: string;
    referralCode?: string;
  };
}

// CLIENT_URL is written with a trailing slash in some environments, and appending a path
// to it would give a double slash the router never matches.
const clientOrigin = envConfig.CLIENT_URL.replace(/\/+$/, "");

/** Flutterwave's live checkout refuses to load (a 403 in its own frame) when the customer
 *  phone carries a "+", so a Nigerian number goes over as 0803... and any other as digits. */
const checkoutPhone = (phone: string): string => {
  const digits = phone.replace(/\D/g, "");
  return digits.startsWith("234") && digits.length === 13 ? `0${digits.slice(3)}` : digits;
};

/** Opens a hosted checkout and hands back the link to send the payer to. `returnPath` is
 *  a client route; the client origin, not the API, so a session cookie stays first-party. */
export const createCheckout = async (input: {
  reference: string;
  amount: number;
  currency: string;
  customer: { email: string; name: string; phone?: string };
  description: string;
  returnPath: string;
  meta: Record<string, string | undefined>;
}): Promise<string> => {
  const response = await fetch(`${envConfig.FLW_BASE_URL}/payments`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      tx_ref: input.reference,
      amount: input.amount,
      currency: input.currency,
      redirect_url: `${clientOrigin}${input.returnPath}`,
      customer: {
        email: input.customer.email,
        name: input.customer.name,
        phonenumber: checkoutPhone(input.customer.phone ?? ""),
      },
      // Flutterwave fetches the logo itself, so it has to be a public URL. The symbol,
      // not the wordmark: the checkout sets it beside the title in a small square.
      customizations: {
        title: "INSPECTRA",
        description: input.description,
        logo: `${clientOrigin}/inspectra-symbol.png`,
      },
      // No payment_plan: that would pin the method to card, and bank transfer and USSD
      // carry real volume here. meta carries enough to rebuild the row from nothing.
      meta: input.meta,
    }),
  });

  if (!response.ok)
    throw new AppError("We could not reach the payment service. Try again.", 502);

  const body = (await response.json()) as { status?: string; data?: { link?: string } };

  if (body.status !== "success" || !body.data?.link)
    throw new AppError("We could not start that payment. Try again.", 502);

  return body.data.link;
};

/**
 * Reads a transaction back from Flutterwave.
 *
 * Nothing is credited on anybody's say-so: not the browser's, which can put any
 * transaction id in the URL, and not the webhook's, whose header proves the sender but
 * says nothing about the amount. This call is the only trusted thing about a payment.
 */
export const verifyTransaction = async (id: number): Promise<FlwTransaction> => {
  const response = await fetch(`${envConfig.FLW_BASE_URL}/transactions/${id}/verify`, {
    headers,
  });

  // Flutterwave answers 400, not 404, for an id it has never seen. Both mean the id is
  // wrong rather than the service being down.
  if (response.status === 400 || response.status === 404)
    throw new AppError("We could not find that payment.", 404);

  if (!response.ok)
    throw new AppError("We could not reach the payment service. Try again.", 502);

  const body = (await response.json()) as { data?: FlwTransaction };

  if (!body.data) throw new AppError("We could not find that payment.", 404);

  return body.data;
};
