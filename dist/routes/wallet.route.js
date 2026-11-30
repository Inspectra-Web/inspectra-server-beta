import { Router } from "express";
import { estimateMyTransferFee, getMyReferral, getMyRewards, getMyTransfers, getMyWallet, getMyWalletBalances, getTokenPrices, openMyWallet, sendMyTokens, } from "../controllers/wallet.controller.js";
import { protect, restrictTo } from "../middlewares/auth.middleware.js";
import validate from "../middlewares/validate.middleware.js";
import { estimateTransferSchema, sendTransferSchema } from "../validators/walletTransfer.validator.js";
const router = Router();
router.use(protect, restrictTo("realtor"));
router.get("/me", getMyWallet);
router.get("/me/balances", getMyWalletBalances);
router.get("/me/rewards", getMyRewards);
router.get("/me/referral", getMyReferral);
router.get("/me/transfers", getMyTransfers);
router.post("/me/transfers/estimate", validate(estimateTransferSchema), estimateMyTransferFee);
router.post("/me/transfers", validate(sendTransferSchema), sendMyTokens);
router.get("/prices", getTokenPrices);
router.post("/", openMyWallet);
export default router;
//# sourceMappingURL=wallet.route.js.map