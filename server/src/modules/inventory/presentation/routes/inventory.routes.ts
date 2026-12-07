/**
 * @file inventory.routes.ts
 * @layer Presentation › Routes
 *
 * Route Security Summary:
 *   Protected (manage_inventory): All inventory endpoints are strictly internal/operational
 *                                 and require authentication + 'manage_inventory' permission.
 *                                 GET /              — list inventory with warehouse locations
 *                                 GET /low-stock     — items below alert threshold
 *                                 GET /:id           — get single inventory record
 *                                 POST /:id/reserve  — lock stock
 *                                 POST /:id/release  — unlock stock
 *                                 PATCH /:id         — update warehouse info / threshold
 *                                 POST /:id/adjust   — manual stock correction
 *                                 GET /:id/logs      — audit trail
 */

import { Router } from 'express';
import { InventoryController } from '../controllers/inventory.controller';
import {
  GetAllInventoryUseCase,
  GetInventoryByIdUseCase,
  UpdateInventoryUseCase,
  AdjustStockUseCase,
  ReserveStockUseCase,
  ReleaseStockUseCase,
  GetStockLogsUseCase,
  GetLowStockUseCase,
} from '../../application/use-cases/inventory.use-cases';
import { InventoryRepository } from '../../infrastructure/repositories/inventory.repository';
import { StockLogRepository } from '../../infrastructure/repositories/stock-log.repository';
import { NotificationRepository } from '../../../notifications/infrastructure/repositories/notification.repository';
import { requireAuth } from '../../../../presentation/http/middleware/require-auth.middleware';
import { requirePermission } from '../../../../presentation/http/middleware/require-permission.middleware';
import { invalidateCacheOnSuccess } from '../../../../presentation/http/middleware/cache.middleware';

const router = Router();

// Instantiate Repositories
const inventoryRepo = new InventoryRepository();
const stockLogRepo = new StockLogRepository();
const notificationRepo = new NotificationRepository();

// Instantiate Use Cases
const getAllInventoryUseCase = new GetAllInventoryUseCase(inventoryRepo);
const getInventoryByIdUseCase = new GetInventoryByIdUseCase(inventoryRepo);
const updateInventoryUseCase = new UpdateInventoryUseCase(inventoryRepo);
const adjustStockUseCase = new AdjustStockUseCase(inventoryRepo, stockLogRepo, notificationRepo);
const reserveStockUseCase = new ReserveStockUseCase(inventoryRepo, stockLogRepo, notificationRepo);
const releaseStockUseCase = new ReleaseStockUseCase(inventoryRepo, stockLogRepo);
const getStockLogsUseCase = new GetStockLogsUseCase(stockLogRepo);
const getLowStockUseCase = new GetLowStockUseCase(inventoryRepo);

// Instantiate Controller
const inventoryController = new InventoryController(
  getAllInventoryUseCase,
  getInventoryByIdUseCase,
  updateInventoryUseCase,
  adjustStockUseCase,
  reserveStockUseCase,
  releaseStockUseCase,
  getStockLogsUseCase,
  getLowStockUseCase
);

// ── Strict Authentication & RBAC Enforcement (SEC-503) ────────────────────────
// All inventory routes are restricted to authenticated users with manage_inventory permission
const inventoryPermission = requirePermission('manage_inventory');

// Specific named route before wildcard :id
router.get('/low-stock', requireAuth, inventoryPermission, inventoryController.getLowStock);

// General inventory read endpoints
router.get('/', requireAuth, inventoryPermission, inventoryController.getAll);
router.get('/:id', requireAuth, inventoryPermission, inventoryController.getById);

// Stock mutations (invalidate products:* cache after DB commit)
const invalidateProducts = invalidateCacheOnSuccess('products:*');
router.post('/:id/reserve', requireAuth, inventoryPermission, invalidateProducts, inventoryController.reserve);
router.post('/:id/release', requireAuth, inventoryPermission, invalidateProducts, inventoryController.release);
router.patch('/:id', requireAuth, inventoryPermission, invalidateProducts, inventoryController.update);
router.post('/:id/adjust', requireAuth, inventoryPermission, invalidateProducts, inventoryController.adjustStock);
router.get('/:id/logs', requireAuth, inventoryPermission, inventoryController.getLogs);

export { router as inventoryRouter };
