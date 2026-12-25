import Joi from "joi";
import { ROLES } from "../models/User.js";

export const userQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).optional(),
  limit: Joi.number().integer().min(1).max(100).optional(),
  search: Joi.string().max(80).allow("").optional(),
  role: Joi.string().valid(...Object.values(ROLES)).allow("").optional(),
});
