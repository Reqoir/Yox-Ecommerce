import { Router, Request, Response, NextFunction } from 'express';
import { SettingsController, PUBLIC_SETTINGS_KEYS } from '../controllers/settings.controller';
import { WarehouseController } from '../controllers/warehouse.controller';
import { requireAuth, optionalAuth } from '../../../../presentation/http/middleware/require-auth.middleware';
import { requirePermission } from '../../../../presentation/http/middleware/require-permission.middleware';
import { cacheMiddleware, invalidateCache } from '../../../../presentation/http/middleware/cache.middleware';
import { warehouseVerifyLimiter } from '../../../../presentation/http/middleware/rate-limiter.middleware';

const router = Router();
const controller = new SettingsController();
const warehouseController = new WarehouseController();

/**
 * Route Guard:
 * - If the requested key is in PUBLIC_SETTINGS_KEYS:
 *   Proceed with optionalAuth (public access allowed).
 * - If the key is NOT public:
 *   Strictly require authentication and requirePermission('manage_settings').
 */
const settingsAuthGuard = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { key } = req.params;
  if (PUBLIC_SETTINGS_KEYS.has(key)) {
    optionalAuth(req, res, next);
    return;
  }
  await requireAuth(req, res, async (err?: any) => {
    if (err) return next(err);
    await requirePermission('manage_settings')(req, res, next);
  });
};

/**
 * Cache Guard:
 * - If the requested key is public:
 *   Execute Redis cacheMiddleware(600, 'settings:v2') so cached responses from
 *   the earlier, broader store_config projection cannot be served.
 * - If the key is NOT public:
 *   Never perform a shared cache lookup or write! Set 'Cache-Control: no-store, private'.
 */
const settingsCacheMiddleware = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { key } = req.params;
  if (PUBLIC_SETTINGS_KEYS.has(key)) {
    await cacheMiddleware(600, 'settings:v2')(req, res, next);
    return;
  }
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Pragma', 'no-cache');
  next();
};

// Admin-only Shiprocket configuration status (never returns credentials; never cached)
router.get(
  '/store-config/admin',
  requireAuth,
  requirePermission('manage_settings'),
  controller.getAdminStoreConfig.bind(controller)
);

router.get(
  '/shiprocket-status',
  requireAuth,
  requirePermission('manage_settings'),
  controller.getShiprocketStatus.bind(controller)
);

// Admin-only Pickup Warehouse Management (never cached; strict manage_settings RBAC)
router.get(
  '/warehouses',
  requireAuth,
  requirePermission('manage_settings'),
  warehouseController.listWarehouses.bind(warehouseController)
);
router.post(
  '/warehouses',
  requireAuth,
  requirePermission('manage_settings'),
  warehouseController.createWarehouse.bind(warehouseController)
);
router.put(
  '/warehouses/:id',
  requireAuth,
  requirePermission('manage_settings'),
  warehouseController.updateWarehouse.bind(warehouseController)
);
router.patch(
  '/warehouses/:id/primary',
  requireAuth,
  requirePermission('manage_settings'),
  warehouseController.setPrimaryWarehouse.bind(warehouseController)
);
router.patch(
  '/warehouses/:id/status',
  requireAuth,
  requirePermission('manage_settings'),
  warehouseController.setWarehouseStatus.bind(warehouseController)
);
router.post(
  '/warehouses/:id/verify',
  requireAuth,
  requirePermission('manage_settings'),
  warehouseVerifyLimiter,
  warehouseController.verifyWarehouse.bind(warehouseController)
);

// Route to fetch settings (Public keys cached for 10 minutes; non-public keys strictly require manage_settings)
router.get(
  '/:key',
  settingsAuthGuard,
  settingsCacheMiddleware,
  controller.getSetting.bind(controller)
);

const settingsWriteGuard = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { key } = req.params;
  const allowedPermissions = key && key.startsWith('storefront.')
    ? ['manage_content', 'manage_settings']
    : 'manage_settings';

  await requirePermission(allowedPermissions)(req, res, next);
};

// Admin route to update settings (Requires auth + manage_settings or manage_content for storefront.* keys, invalidates settings cache after DB write)
router.put('/:key', requireAuth, settingsWriteGuard, async (req, res, next) => {
  try {
    await controller.updateSetting(req, res);
    if (res.statusCode >= 200 && res.statusCode < 300) {
      await invalidateCache('settings:*');
    }
  } catch (error) {
    next(error);
  }
});

export const settingsRoutes = router;
