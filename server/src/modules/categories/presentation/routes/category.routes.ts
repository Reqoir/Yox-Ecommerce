/**
 * @file category.routes.ts
 * @layer Presentation › HTTP › Routes
 * 
 * Defines the Express router for Category endpoints.
 */

import { Router } from 'express';
import { CategoryController } from '../controllers/category.controller';
import { CategoryRepository } from '../../infrastructure/repositories/category.repository';
import {
  CreateCategoryUseCase,
  UpdateCategoryUseCase,
  DeleteCategoryUseCase,
  GetCategoryByIdUseCase,
  GetAllCategoriesUseCase
} from '../../application/use-cases/category.use-cases';

const router = Router();

// Dependency Injection Setup
const categoryRepo = new CategoryRepository();

const createCategoryUseCase = new CreateCategoryUseCase(categoryRepo);
const updateCategoryUseCase = new UpdateCategoryUseCase(categoryRepo);
const deleteCategoryUseCase = new DeleteCategoryUseCase(categoryRepo);
const getCategoryByIdUseCase = new GetCategoryByIdUseCase(categoryRepo);
const getAllCategoriesUseCase = new GetAllCategoriesUseCase(categoryRepo);

const categoryController = new CategoryController(
  createCategoryUseCase,
  updateCategoryUseCase,
  deleteCategoryUseCase,
  getCategoryByIdUseCase,
  getAllCategoriesUseCase
);

import { requireAuth } from '../../../../presentation/http/middleware/require-auth.middleware';
import { requirePermission } from '../../../../presentation/http/middleware/require-permission.middleware';
import { cacheMiddleware, invalidateCacheOnSuccess } from '../../../../presentation/http/middleware/cache.middleware';

// Routes (Cached in Redis for 10 minutes)
router.get('/', cacheMiddleware(600, 'categories'), categoryController.getAll);
router.get('/:id', cacheMiddleware(600, 'categories'), categoryController.getById);

// Protected Admin Routes (Invalidates categories & products cache after DB commit)
const invalidateCategories = invalidateCacheOnSuccess('categories:*', 'products:*');
router.post('/', requireAuth, requirePermission('manage_categories'), invalidateCategories, categoryController.create);
router.patch('/:id', requireAuth, requirePermission('manage_categories'), invalidateCategories, categoryController.update);
router.delete('/:id', requireAuth, requirePermission('manage_categories'), invalidateCategories, categoryController.delete);

export { router as categoryRoutes };
