/**
 * @file warehouse.service.ts
 * @layer Application › Services
 */

import mongoose from 'mongoose';
import {
  WarehouseModel,
  IWarehouseDocument,
  WarehouseVerificationStatus,
} from '../../infrastructure/models/warehouse.model';
import { ShipmentModel } from '../../../shipments/infrastructure/models/shipment.model';
import { ShiprocketService } from '../../../shipments/infrastructure/services/shiprocket.service';

export interface WarehouseDTO {
  id: string;
  displayName: string;
  pickupNickname: string;
  companyName: string;
  contactPerson: string;
  contactPhone: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  district: string;
  state: string;
  postalCode: string;
  country: string;
  isPrimary: boolean;
  isActive: boolean;
  verificationStatus: WarehouseVerificationStatus;
  lastVerifiedAt: string | null;
  verificationMessage: string | null;
  verifiedShiprocketLocationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PickupWarehouseSnapshot {
  warehouseId: string;
  displayName: string;
  pickupNickname: string;
  companyName: string;
  postalCode: string;
  city: string;
  state: string;
}

const ACTIVE_SHIPMENT_STATUSES = ['PENDING', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY'];

export function mapWarehouseToDTO(doc: IWarehouseDocument | any): WarehouseDTO {
  return {
    id: doc._id.toString(),
    displayName: doc.displayName,
    pickupNickname: doc.pickupNickname,
    companyName: doc.companyName,
    contactPerson: doc.contactPerson,
    contactPhone: doc.contactPhone,
    addressLine1: doc.addressLine1,
    addressLine2: doc.addressLine2 || '',
    city: doc.city,
    district: doc.district,
    state: doc.state,
    postalCode: doc.postalCode,
    country: doc.country || 'India',
    isPrimary: Boolean(doc.isPrimary),
    isActive: Boolean(doc.isActive),
    verificationStatus: doc.verificationStatus || 'NOT_VERIFIED',
    lastVerifiedAt: doc.lastVerifiedAt ? new Date(doc.lastVerifiedAt).toISOString() : null,
    verificationMessage: doc.verificationMessage ?? null,
    verifiedShiprocketLocationId: doc.verifiedShiprocketLocationId ?? null,
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
  };
}

export function buildWarehouseSnapshot(wh: WarehouseDTO): PickupWarehouseSnapshot {
  return {
    warehouseId: wh.id,
    displayName: wh.displayName,
    pickupNickname: wh.pickupNickname,
    companyName: wh.companyName,
    postalCode: wh.postalCode,
    city: wh.city,
    state: wh.state,
  };
}

export class WarehouseService {
  private static readonly verificationLocks = new Set<string>();

  public static async listWarehouses(): Promise<WarehouseDTO[]> {
    if (mongoose.connection.readyState !== 1) return [];
    const docs = await WarehouseModel.find({}).sort({ isPrimary: -1, createdAt: 1 }).lean();
    return docs.map(mapWarehouseToDTO);
  }

  public static async getActivePrimaryWarehouse(): Promise<WarehouseDTO | null> {
    if (mongoose.connection.readyState !== 1) return null;
    const doc = await WarehouseModel.findOne({ isPrimary: true, isActive: true }).lean();
    if (!doc) return null;
    return mapWarehouseToDTO(doc);
  }

  public static async getById(id: string): Promise<WarehouseDTO | null> {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await WarehouseModel.findById(id).lean();
    return doc ? mapWarehouseToDTO(doc) : null;
  }

  public static async createWarehouse(input: Record<string, any>): Promise<WarehouseDTO> {
    const existingCount = await WarehouseModel.countDocuments({});
    const duplicateNick = await WarehouseModel.findOne({ pickupNickname: input.pickupNickname }).lean();
    if (duplicateNick) {
      const err: any = new Error(`A warehouse with pickup nickname "${input.pickupNickname}" already exists.`);
      err.statusCode = 409;
      throw err;
    }

    const shouldBePrimary = existingCount === 0 ? true : Boolean(input.isPrimary);
    const shouldBeActive = shouldBePrimary ? true : input.isActive !== false;

    if (shouldBePrimary) {
      await WarehouseModel.updateMany({ isPrimary: true }, { $set: { isPrimary: false } });
    }

    try {
      const created = await WarehouseModel.create({
        ...input,
        isPrimary: shouldBePrimary,
        isActive: shouldBeActive,
        verificationStatus: 'NOT_VERIFIED',
        lastVerifiedAt: null,
        verificationMessage: 'Warehouse saved. Run "Verify with Shiprocket" to confirm pickup location.',
        verifiedShiprocketLocationId: null,
      });

      return mapWarehouseToDTO(created);
    } catch (err: any) {
      if (err?.code === 11000) {
        const msg = String(err?.message || '');
        const isPrimaryConflict = Boolean(err?.keyPattern?.isPrimary) || msg.includes('isPrimary') || msg.includes('uniq_primary_warehouse');
        const conflictErr: any = new Error(
          isPrimaryConflict
            ? 'Another warehouse was concurrently set as primary. Please refresh and try again.'
            : `A warehouse with pickup nickname "${input.pickupNickname}" already exists.`
        );
        conflictErr.statusCode = 409;
        throw conflictErr;
      }
      throw err;
    }
  }

  public static async updateWarehouse(
    id: string,
    input: Record<string, any>
  ): Promise<{ before: WarehouseDTO; after: WarehouseDTO; changedFields: string[] }> {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      const err: any = new Error('Invalid warehouse ID');
      err.statusCode = 400;
      throw err;
    }
    const existing = await WarehouseModel.findById(id);
    if (!existing) {
      const err: any = new Error('Warehouse not found');
      err.statusCode = 404;
      throw err;
    }

    const before = mapWarehouseToDTO(existing);

    if (input.pickupNickname && input.pickupNickname !== existing.pickupNickname) {
      const conflict = await WarehouseModel.findOne({
        pickupNickname: input.pickupNickname,
        _id: { $ne: existing._id },
      }).lean();
      if (conflict) {
        const err: any = new Error(`A warehouse with pickup nickname "${input.pickupNickname}" already exists.`);
        err.statusCode = 409;
        throw err;
      }
    }

    if (input.isPrimary === false && existing.isPrimary) {
      const err: any = new Error('Cannot unset the primary warehouse directly. Set another active warehouse as primary first.');
      err.statusCode = 422;
      throw err;
    }

    if (input.isActive === false && existing.isPrimary) {
      const err: any = new Error('Cannot deactivate the primary pickup warehouse. Assign another active primary warehouse first.');
      err.statusCode = 422;
      throw err;
    }

    if (input.isPrimary === true && !existing.isPrimary) {
      if (input.isActive === false || !existing.isActive) {
        input.isActive = true;
      }
      await WarehouseModel.updateMany({ _id: { $ne: existing._id }, isPrimary: true }, { $set: { isPrimary: false } });
    }

    const verificationRelevantKeys = new Set([
      'pickupNickname',
      'companyName',
      'contactPerson',
      'contactPhone',
      'addressLine1',
      'addressLine2',
      'city',
      'district',
      'state',
      'postalCode',
      'country',
    ]);

    const changedFields: string[] = [];
    let requiresReverification = false;

    for (const [k, v] of Object.entries(input)) {
      if (v !== undefined && (existing as any)[k] !== v) {
        changedFields.push(k);
        (existing as any)[k] = v;
        if (verificationRelevantKeys.has(k)) {
          requiresReverification = true;
        }
      }
    }

    if (requiresReverification) {
      existing.verificationStatus = 'NOT_VERIFIED';
      existing.lastVerifiedAt = null;
      existing.verificationMessage = 'Warehouse details changed. Re-verify with Shiprocket.';
      existing.verifiedShiprocketLocationId = null;
    }

    try {
      await existing.save();
    } catch (err: any) {
      if (err?.code === 11000) {
        const msg = String(err?.message || '');
        const isPrimaryConflict = Boolean(err?.keyPattern?.isPrimary) || msg.includes('isPrimary') || msg.includes('uniq_primary_warehouse');
        const conflictErr: any = new Error(
          isPrimaryConflict
            ? 'Another warehouse was concurrently set as primary. Please refresh and try again.'
            : 'A warehouse with this pickup nickname already exists.'
        );
        conflictErr.statusCode = 409;
        throw conflictErr;
      }
      throw err;
    }
    return {
      before,
      after: mapWarehouseToDTO(existing),
      changedFields,
    };
  }

  public static async setPrimaryWarehouse(id: string): Promise<{ before: WarehouseDTO; after: WarehouseDTO }> {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      const err: any = new Error('Invalid warehouse ID');
      err.statusCode = 400;
      throw err;
    }
    const target = await WarehouseModel.findById(id);
    if (!target) {
      const err: any = new Error('Warehouse not found');
      err.statusCode = 404;
      throw err;
    }
    const before = mapWarehouseToDTO(target);
    await WarehouseModel.updateMany({ _id: { $ne: target._id }, isPrimary: true }, { $set: { isPrimary: false } });
    target.isPrimary = true;
    target.isActive = true;
    try {
      await target.save();
    } catch (err: any) {
      if (err?.code === 11000) {
        const conflictErr: any = new Error(
          'Another warehouse was concurrently set as primary. Please refresh and try again.'
        );
        conflictErr.statusCode = 409;
        throw conflictErr;
      }
      throw err;
    }
    return { before, after: mapWarehouseToDTO(target) };
  }

  public static async setWarehouseStatus(
    id: string,
    isActive: boolean
  ): Promise<{ before: WarehouseDTO; after: WarehouseDTO }> {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      const err: any = new Error('Invalid warehouse ID');
      err.statusCode = 400;
      throw err;
    }
    const target = await WarehouseModel.findById(id);
    if (!target) {
      const err: any = new Error('Warehouse not found');
      err.statusCode = 404;
      throw err;
    }
    if (!isActive) {
      if (target.isPrimary) {
        const err: any = new Error('Cannot deactivate the primary pickup warehouse. Select another primary warehouse first.');
        err.statusCode = 422;
        throw err;
      }
      const activeShipmentsCount = await ShipmentModel.countDocuments({
        status: { $in: ACTIVE_SHIPMENT_STATUSES },
        'pickupWarehouseSnapshot.warehouseId': target._id.toString(),
      });
      if (activeShipmentsCount > 0) {
        const err: any = new Error(
          `Cannot deactivate warehouse while ${activeShipmentsCount} active shipment(s) reference this warehouse.`
        );
        err.statusCode = 422;
        throw err;
      }
    }
    const before = mapWarehouseToDTO(target);
    target.isActive = isActive;
    await target.save();
    return { before, after: mapWarehouseToDTO(target) };
  }

  public static async verifyWithShiprocket(id: string): Promise<WarehouseDTO> {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      const err: any = new Error('Invalid warehouse ID');
      err.statusCode = 400;
      throw err;
    }
    if (WarehouseService.verificationLocks.has(id)) {
      const err: any = new Error('Verification is already in progress for this warehouse.');
      err.statusCode = 409;
      throw err;
    }

    const target = await WarehouseModel.findById(id);
    if (!target) {
      const err: any = new Error('Warehouse not found');
      err.statusCode = 404;
      throw err;
    }

    const emailConfigured = Boolean(process.env['SHIPROCKET_EMAIL']?.trim());
    const passwordConfigured = Boolean(process.env['SHIPROCKET_PASSWORD']?.trim());
    if (!emailConfigured || !passwordConfigured) {
      target.verificationStatus = 'CREDENTIALS_NOT_CONFIGURED';
      target.lastVerifiedAt = new Date();
      target.verificationMessage = 'Shiprocket API credentials are not configured on the server.';
      target.verifiedShiprocketLocationId = null;
      await target.save();
      return mapWarehouseToDTO(target);
    }

    WarehouseService.verificationLocks.add(id);
    try {
      const sr = ShiprocketService.getInstance();
      const locations = await sr.getPickupLocations();

      if (!Array.isArray(locations)) {
        target.verificationStatus = 'VERIFICATION_UNAVAILABLE';
        target.lastVerifiedAt = new Date();
        target.verificationMessage = 'Shiprocket returned an unexpected pickup-location response format.';
        target.verifiedShiprocketLocationId = null;
        await target.save();
        return mapWarehouseToDTO(target);
      }

      const targetNick = target.pickupNickname.trim();
      const exactMatch = locations.find(
        (loc: any) => typeof loc?.pickup_location === 'string' && loc.pickup_location.trim() === targetNick
      );

      if (!exactMatch) {
        const caseMatch = locations.find(
          (loc: any) =>
            typeof loc?.pickup_location === 'string' &&
            loc.pickup_location.trim().toLowerCase() === targetNick.toLowerCase()
        );
        target.verificationStatus = 'VERIFICATION_FAILED';
        target.lastVerifiedAt = new Date();
        target.verifiedShiprocketLocationId = null;
        target.verificationMessage = caseMatch
          ? `Pickup nickname case mismatch: Shiprocket has "${caseMatch.pickup_location}", expected "${targetNick}".`
          : `Pickup nickname "${targetNick}" was not found among ${locations.length} Shiprocket pickup location(s).`;
        await target.save();
        return mapWarehouseToDTO(target);
      }

      const srPin = exactMatch.pin_code ? String(exactMatch.pin_code).trim() : null;
      if (srPin && srPin !== target.postalCode.trim()) {
        target.verificationStatus = 'VERIFICATION_FAILED';
        target.lastVerifiedAt = new Date();
        target.verifiedShiprocketLocationId = exactMatch.id ? String(exactMatch.id) : null;
        target.verificationMessage = `PIN code mismatch for "${targetNick}": Shiprocket has ${srPin}, configured ${target.postalCode}.`;
        await target.save();
        return mapWarehouseToDTO(target);
      }

      const srCity = exactMatch.city ? String(exactMatch.city).trim().toLowerCase() : null;
      const cityMismatch = srCity && srCity !== target.city.trim().toLowerCase();

      target.verificationStatus = 'VERIFIED';
      target.lastVerifiedAt = new Date();
      target.verifiedShiprocketLocationId = exactMatch.id ? String(exactMatch.id) : null;
      target.verificationMessage = cityMismatch
        ? `Verified pickup nickname "${targetNick}" and PIN ${target.postalCode} (note: Shiprocket city is "${exactMatch.city}").`
        : `Verified with Shiprocket pickup location "${targetNick}" (PIN ${target.postalCode}).`;
      await target.save();
      return mapWarehouseToDTO(target);
    } catch (err: any) {
      const msg = String(err?.message || 'Unable to reach Shiprocket API');
      const isAuthFailure = msg.toLowerCase().includes('authentication failed') || msg.includes('401') || msg.includes('403');
      target.verificationStatus = isAuthFailure ? 'VERIFICATION_FAILED' : 'VERIFICATION_UNAVAILABLE';
      target.lastVerifiedAt = new Date();
      target.verifiedShiprocketLocationId = null;
      target.verificationMessage = isAuthFailure
        ? 'Shiprocket authentication failed. Check server API credentials.'
        : 'Shiprocket verification service is currently unavailable. Please retry later.';
      await target.save();
      return mapWarehouseToDTO(target);
    } finally {
      WarehouseService.verificationLocks.delete(id);
    }
  }
}
