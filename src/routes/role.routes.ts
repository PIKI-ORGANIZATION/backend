import { Router } from "express";
import {
    createRole, 
    getRoleById, 
    getRoleByName,
    getRoleAccounts,
    getRoles, 
    updateRole,
    deleteRole
} from "../controllers/role.controller";
import { validate } from '../middlewares/validate.middleware';
import { createRoleSchema, updateRoleSchema } from "../validators/role.schema.js";
import { authenticate } from "../middlewares/auth.middleware";
import { authorize } from "../middlewares/authorize.middleware";
import { scope } from "../middlewares/scope.middleware";

const router = Router();

router.get("/", authenticate, authorize("ROLE_READ", "MANAGE_ALL_CABANG"), getRoles);
router.get("/nama/:nama", authenticate, authorize("ROLE_READ", "MANAGE_ALL_CABANG"), getRoleByName);
router.get("/:uuid/akuns", authenticate, authorize("ROLE_READ", "MANAGE_ALL_CABANG"), getRoleAccounts);
router.get("/:uuid", authenticate, authorize("ROLE_READ", "MANAGE_ALL_CABANG"), getRoleById);
router.post("/", authenticate, scope, authorize("ROLE_CREATE", "MANAGE_ALL_CABANG"), validate(createRoleSchema), createRole);
router.post("/:uuid/update", authenticate, scope, authorize("ROLE_UPDATE", "MANAGE_ALL_CABANG"), validate(updateRoleSchema), updateRole);
router.post("/:uuid/delete", authenticate, scope, authorize("ROLE_DELETE", "MANAGE_ALL_CABANG"), deleteRole);

export default router;
