import type { Request, Response } from "express";
import { trusted, type QueryFilter, type Types } from "mongoose";

import envConfig from "../config/env.config.js";
import AppError from "../error/app.error.js";
import Enrollment, {
  toTokenAmount,
  type EnrollmentStatus,
  type IEnrollment,
} from "../models/enrollment.model.js";
import Identity from "../models/identity.model.js";
import Wallet, { publicBalance, publicWallet } from "../models/wallet.model.js";
import WalletTransfer, { publicTransfer } from "../models/walletTransfer.model.js";
import { announceTransfer, explorerLink, refreshTransfer, settle } from "../services/wallet.service.js";
import {
  createWallet,
  estimateTransferFee,
  getWalletBalances,
  PlanbokRefused,
  transferTokens,
  type PlanbokWallet,
} from "../services/planbok.service.js";
import { getPrices } from "../services/price.service.js";
import { ensureReferralCode } from "../services/referral.service.js";
import type { SendTransferInput, TransferInput } from "../validators/walletTransfer.validator.js";

const NOT_CREATED = "We could not create your wallet. Try again later.";

export const getMyWallet = async (req: Request, res: Response): Promise<void> => {
  const wallet = await Wallet.findOne({ user: req.user!._id });

  res.status(200).json({ status: "success", data: { wallet: wallet && publicWallet(wallet) } });
};

/** Naira and dollars per LBT and BNB, for the values beside a realtor's tokens. A price that cannot be had is null. */
export const getTokenPrices = async (_req: Request, res: Response): Promise<void> => {
  res.status(200).json({ status: "success", data: { prices: await getPrices() } });
};

// Apart from getMyWallet, so a Planbok outage fails the balance and not the address.
export const getMyWalletBalances = async (req: Request, res: Response): Promise<void> => {
  const wallet = await Wallet.findOne({ user: req.user!._id });

  const balances =
    wallet?.status === "active" && wallet.planbokId ? (await getWalletBalances(wallet.planbokId)).map(publicBalance) : null;

  res.status(200).json({ status: "success", data: { balances } });
};

/* Token transfers ---------------------------------------------------- */

const toUnits = (amount: string, decimals: number) => {
  const [whole = "0", fraction = ""] = amount.split(".");
  return BigInt(whole + fraction.padEnd(decimals, "0"));
};

const fromUnits = (units: bigint, decimals: number) => {
  if (decimals === 0) return units.toString();
  const digits = units.toString().padStart(decimals + 1, "0");
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  const whole = digits.slice(0, -decimals);
  return fraction ? `${whole}.${fraction}` : whole;
};

/**
 * Everything a transfer is checked against, read fresh from Planbok: the token is found by
 * symbol in the realtor's own balances, so a token id never comes from the request.
 */
const prepareTransfer = async (userId: Types.ObjectId, { symbol, amount, destinationAddress }: TransferInput) => {
  const wallet = await Wallet.findOne({ user: userId, status: "active" });
  if (!wallet?.planbokId) throw new AppError("Create your wallet before sending tokens.", 403);

  if (destinationAddress.toLowerCase() === wallet.address.toLowerCase())
    throw new AppError("This is your own wallet address.", 400);

  const balances = await getWalletBalances(wallet.planbokId);
  const token = balances.find((balance) => balance.symbol === symbol);
  if (!token) throw new AppError(`There is no ${symbol} in your wallet.`, 400);

  if ((amount.split(".")[1]?.length ?? 0) > token.decimals)
    throw new AppError(`${symbol} goes to ${token.decimals} decimal places at most.`, 400);

  const units = toUnits(amount, token.decimals);
  if (units === 0n) throw new AppError("Enter an amount above zero.", 400);
  const held = toUnits(token.amount, token.decimals);
  if (units > held) throw new AppError(`You have ${fromUnits(held, token.decimals)} ${symbol}.`, 400);

  return { wallet, token, gas: balances.find((balance) => balance.standard === "native") };
};

/** For the realtor to see only: Planbok settles the network fee, so a send is never held back on it. */
export const estimateMyTransferFee = async (req: Request, res: Response): Promise<void> => {
  const input = req.body as TransferInput;
  const { wallet, token, gas } = await prepareTransfer(req.user!._id, input);

  const estimate = await estimateTransferFee(wallet.planbokId!, token.tokenId, input.destinationAddress, input.amount);
  const fee = { fee: fromUnits(BigInt(estimate.estimatedFee), gas?.decimals ?? 18), symbol: estimate.currency };

  res.status(200).json({ status: "success", data: { fee } });
};

/**
 * One send per `requestKey`: a repeat of the same request returns the row it made rather
 * than sending again. Only a definite refusal from Planbok marks it failed; a reply that
 * never came leaves it sending, since the tokens may have gone. A refusal is not emailed:
 * the realtor reads it on screen as it happens.
 */
export const sendMyTokens = async (req: Request, res: Response): Promise<void> => {
  const me = req.user!._id;
  const input = req.body as SendTransferInput;

  const repeat = await WalletTransfer.findOne({ user: me, requestKey: input.requestKey });
  if (repeat) {
    res.status(200).json({ status: "success", data: { transfer: publicTransfer(repeat) } });
    return;
  }

  const { wallet, token } = await prepareTransfer(me, input);

  const transfer = await WalletTransfer.create({
    user: me,
    wallet: wallet._id,
    requestKey: input.requestKey,
    symbol: token.symbol,
    tokenId: token.tokenId,
    amount: input.amount,
    destinationAddress: input.destinationAddress,
  });

  try {
    const sent = await transferTokens(
      transfer.idempotencyKey,
      wallet.planbokId!,
      token.tokenId,
      input.destinationAddress,
      input.amount,
      `transfer-${transfer._id}`,
    );

    transfer.planbokId = sent.id;
    transfer.txHash = sent.transactionHash;
    transfer.explorerUrl = explorerLink(wallet.blockchain, sent.transactionHash);
    settle(transfer, sent.status);
    await transfer.save();
    // A send that fails in this reply is shown on screen as it happens, so only a sent one is mailed.
    if (transfer.status === "sent") void announceTransfer(transfer);
  } catch (error) {
    if (error instanceof PlanbokRefused) {
      transfer.status = "failed";
      transfer.failureReason = error.reason;
      await transfer.save();
      throw new AppError(`We could not send your ${token.symbol}. It is still in your wallet.`, 502);
    }

    if (!(error instanceof AppError))
      console.error(`Transfer ${transfer._id} failed: ${error instanceof Error ? error.message : "unknown error"}`);
    throw new AppError("We could not confirm your transfer. Check Recent transfers before sending again.", 502);
  }

  res.status(201).json({ status: "success", data: { transfer: publicTransfer(transfer) } });
};

const TRANSFERS_SHOWN = 20;

/** No webhook tells us when a transfer lands, so the ones still on their way are asked about on read. */
export const getMyTransfers = async (req: Request, res: Response): Promise<void> => {
  const transfers = await WalletTransfer.find({ user: req.user!._id })
    .sort({ createdAt: -1, _id: -1 })
    .limit(TRANSFERS_SHOWN);

  await Promise.all(
    transfers
      // A sent row with no link (made before links were built here) is asked once more.
      .filter(
        (transfer) =>
          transfer.planbokId &&
          (transfer.status === "sending" || (transfer.status === "sent" && !transfer.explorerUrl)),
      )
      .map(refreshTransfer),
  );

  res.status(200).json({ status: "success", data: { transfers: transfers.map(publicTransfer) } });
};

type EnrollmentRow = IEnrollment & { _id: Types.ObjectId };

const PAID_STATUSES: EnrollmentStatus[] = ["paid", "completed"];
const PAID = trusted({ $in: PAID_STATUSES });

/**
 * The LBT a realtor earns: one reward for their own paid course, and one for every course
 * a realtor they referred paid for. The realtor sees three states only: delivered, on its
 * way, or delayed (LambaCard rejected the purchase, or it was paid the old way with no
 * purchase): an admin settles those. The amount shows once LambaCard has quoted it, never
 * before.
 */
const realtorReward = (enrollment: EnrollmentRow, source: "course" | "referral") => {
  const { status, purchase } = enrollment.incentive!;
  const delayed = status === "rejected" || status === "sent";
  const units = source === "course" ? purchase?.customerTokenUnits : purchase?.referralTokenUnits;

  return {
    id: enrollment._id,
    source,
    // Only the first name of the realtor a referral came from.
    ...(source === "referral" && { referredName: enrollment.fullname.trim().split(/\s+/)[0] ?? "" }),
    earnedAt: enrollment.paidAt,
    status: status === "confirmed" ? "delivered" : delayed ? "delayed" : "on_its_way",
    tokens: units ? toTokenAmount(units) : null,
    symbol: "LBT",
    explorerUrl: status === "confirmed" ? (purchase?.explorerUrl ?? null) : null,
    deliveredAt: status === "confirmed" ? (purchase?.confirmedAt ?? null) : null,
  };
};

export const getMyRewards = async (req: Request, res: Response): Promise<void> => {
  const me = req.user!._id;
  const referredByMe: QueryFilter<IEnrollment> = {
    "referral.referrer": me,
    status: PAID,
    "incentive.status": trusted({ $exists: true }),
  };

  const [own, referred] = await Promise.all([
    Enrollment.find({ registeredUser: me, "incentive.status": trusted({ $exists: true }) }).lean(),
    Enrollment.find(referredByMe).lean(),
  ]);

  const rewards = [
    ...own.map((e) => realtorReward(e, "course")),
    ...referred.map((e) => realtorReward(e, "referral")),
  ].sort((a, b) => (b.earnedAt?.getTime() ?? 0) - (a.earnedAt?.getTime() ?? 0));

  res.status(200).json({ status: "success", data: { rewards } });
};

/**
 * The realtor's referral link and what it has earned. Only a realtor with an active wallet
 * can refer, since that is where the referrer's tokens land; the code is issued on the
 * first ask. A referral counts once the course is paid for.
 */
export const getMyReferral = async (req: Request, res: Response): Promise<void> => {
  const me = req.user!._id;

  const wallet = await Wallet.findOne({ user: me, status: "active" }).select("_id");
  if (!wallet) throw new AppError("Create your wallet to start referring realtors.", 403);

  const code = await ensureReferralCode(me);

  const paidReferrals: QueryFilter<IEnrollment> = { "referral.referrer": me, status: PAID };
  const referred = await Enrollment.find(paidReferrals)
    .select("incentive.status incentive.purchase.referralTokenUnits")
    .lean();

  const delivered = referred.filter((e) => e.incentive?.status === "confirmed");
  const units = delivered.reduce((sum, e) => sum + BigInt(e.incentive?.purchase?.referralTokenUnits ?? "0"), 0n);

  res.status(200).json({
    status: "success",
    data: {
      referral: {
        code,
        link: `${envConfig.CLIENT_URL.replace(/\/+$/, "")}/course?ref=${code}`,
        referred: referred.length,
        delivered: delivered.length,
        tokens: toTokenAmount(units.toString()),
        symbol: "LBT",
      },
    },
  });
};

export const openMyWallet = async (req: Request, res: Response): Promise<void> => {
  const user = req.user!;

  const existing = await Wallet.findOne({ user: user._id });

  if (existing?.status === "active") {
    res.status(200).json({ status: "success", data: { wallet: publicWallet(existing) } });
    return;
  }

  const identity = await Identity.findOne({ user: user._id });

  if (!identity?.verified) throw new AppError("Verify your identity before creating a wallet.", 403);

  // Saved before Planbok is called, so a retry re-sends the same idempotency key.
  const wallet = existing ?? (await Wallet.create({ user: user._id }));

  let opened: PlanbokWallet | undefined;

  try {
    opened = await createWallet(wallet.idempotencyKey, wallet.refId, identity.legalName);
  } catch (error) {
    // A Planbok refusal is logged where it happens; anything else would vanish here.
    if (!(error instanceof AppError))
      console.error(`Wallet ${wallet.refId} failed: ${error instanceof Error ? error.message : "unknown error"}`);
    throw new AppError(NOT_CREATED, 502);
  }

  if (!opened) {
    // Planbok refused it. Dropping the row frees the idempotency key for a fresh attempt.
    console.error(`Wallet ${wallet.refId}: Planbok returned no wallet of its own.`);
    await wallet.deleteOne();
    throw new AppError(NOT_CREATED, 502);
  }

  wallet.planbokId = opened.id;
  wallet.address = opened.address;
  wallet.blockchain = opened.blockchain;
  wallet.status = "active";
  wallet.activatedAt = new Date();
  await wallet.save();

  res.status(201).json({ status: "success", data: { wallet: publicWallet(wallet) } });
};
