import { buildStatement } from "../services/statement.service.js";
import { listStatementSchema } from "../validators/payment.validator.js";
export const getMyStatement = async (req, res) => {
    const query = listStatementSchema.parse(req.query);
    res
        .status(200)
        .json({
        status: "success",
        data: await buildStatement(req.user._id, query),
    });
};
//# sourceMappingURL=statement.controller.js.map