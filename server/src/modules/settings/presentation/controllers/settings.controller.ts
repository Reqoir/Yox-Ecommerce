import { Request, Response } from 'express';
import { SettingsModel } from '../../infrastructure/models/settings.model';
import { ProductModel } from '../../../products/infrastructure/models/product.model';
import { ProductVariantModel } from '../../../products/infrastructure/models/product-variant.model';
import { CategoryModel } from '../../../categories/infrastructure/models/category.model';
import { RoleRepository } from '../../../roles/infrastructure/repositories/role.repository';
import { updateSettingBodySchema, storeConfigSchema } from '../validators/settings.validator';
import { AuditLogService } from '../../../audit-logs/application/services/audit-log.service';
import { resolveShippingMode } from '../../../orders/application/services/shipping-pricing.service';
import { WarehouseService } from '../../application/services/warehouse.service';
import { getIndianStateCodeByName, isKnownIndianStateCode } from '../../../invoices/application/services/indian-states.util';

const roleRepository = new RoleRepository();

export const PUBLIC_SETTINGS_KEYS = new Set([
  'store_config',
  'storefront.exclusive_offers',
  'storefront.hero_banners',
]);

const SENSITIVE_STORE_CONFIG_KEYS = new Set([
  'shiprocket',
  'razorpay',
  'msg91',
  'password',
  'secret',
  'token',
  'apiKey',
  'apiSecret',
]);

const PUBLIC_STORE_CONFIG_KEYS = new Set([
  'storeName', 'tagline', 'supportEmail', 'supportPhone', 'storeAddress',
  'currency', 'currencySymbol', 'shippingMode', 'freeShippingThreshold',
  'standardShippingFee', 'estimatedDeliveryDaysMin', 'estimatedDeliveryDaysMax',
  'deliveryPartner', 'codEnabled', 'codMaxLimit', 'taxRatePercent', 'isTaxInclusive',
  'returnsEnabled', 'returnWindowDays', 'minEvidencePhotos', 'returnPolicyNotice',
  'returnUsePrimaryWarehouse', 'returnPickupAddress', 'announcementEnabled',
  'announcementText', 'announcementLink', 'announcementBgColor', 'announcements',
  'maintenanceMode', 'maintenanceNotice',
]);

export function sanitizeStoreConfigForResponse(raw: Record<string, any> | null | undefined): Record<string, any> {
  const safe: Record<string, any> = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      if (PUBLIC_STORE_CONFIG_KEYS.has(k) && !SENSITIVE_STORE_CONFIG_KEYS.has(k)) {
        safe[k] = v;
      }
    }
  }
  return {
    ...DEFAULT_STORE_CONFIG,
    ...safe,
    shippingMode: resolveShippingMode(safe),
  };
}

export function sanitizeStoreConfigForAdmin(raw: Record<string, any> | null | undefined): Record<string, any> {
  const safe: Record<string, any> = {};
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw)) {
      if (!SENSITIVE_STORE_CONFIG_KEYS.has(key)) safe[key] = value;
    }
  }
  return { ...DEFAULT_STORE_CONFIG, ...safe, shippingMode: resolveShippingMode(safe) };
}

const checkHasManageSettings = async (user: any): Promise<boolean> => {
  if (!user || !user.role) return false;
  const userRoleStr = String(user.role).toLowerCase();
  if (userRoleStr === 'admin' || userRoleStr === 'super_admin') return true;
  try {
    const role = await roleRepository.findById(user.role);
    if (
      role &&
      (role.name.toUpperCase() === 'ADMIN' ||
        role.name.toUpperCase() === 'SUPER_ADMIN' ||
        role.hasPermission('*') ||
        role.hasPermission('manage_settings'))
    ) {
      return true;
    }
  } catch { }
  return false;
};

export const DEFAULT_STORE_CONFIG = {
  storeName: "YOX Men's Fashion",
  legalName: "",
  gstin: "",
  pan: "",
  sellerState: "",
  sellerStateCode: "",
  invoicePrefix: "YOX",
  invoiceTerms: "Computer-generated tax invoice. Subject to seller registered jurisdiction.",
  authorizedSignatory: "Authorized Signatory",
  tagline: "Elevate Your Style with Premium Contemporary Apparel",
  supportEmail: "support@yox.com",
  supportPhone: "+91 98765 43210",
  storeAddress: "",
  currency: "INR",
  currencySymbol: "₹",

  // Shipping & Delivery (100% Free Shipping nationwide on all orders)
  shippingMode: 'FREE_ALL' as const,
  freeShippingThreshold: 0,
  standardShippingFee: 0,
  estimatedDeliveryDaysMin: 2,
  estimatedDeliveryDaysMax: 4,
  deliveryPartner: "Priority Express Logistics",

  // Payment & COD
  codEnabled: true,
  codMaxLimit: 5000,
  taxRatePercent: 18,
  isTaxInclusive: true,

  // Returns & Refunds
  returnsEnabled: true,
  returnWindowDays: 7,
  minEvidencePhotos: 3,
  returnPolicyNotice: "Hassle-free 7-day returns on unworn items with original tags.",
  returnUsePrimaryWarehouse: true,
  returnPickupAddress: null,

  // Announcement & Store Alerts
  announcementEnabled: true,
  announcementText: "⚡ Festive Season Exclusive: Get Extra 10% Off with Code YOX10 | 100% Free Shipping On All Orders Nationwide",
  announcementLink: "/shop",
  announcementBgColor: "bg-black",
  announcements: [],

  // Maintenance Mode
  maintenanceMode: false,
  maintenanceNotice: "Store maintenance in progress. We will be back online shortly."
};

export class SettingsController {
  public async getSetting(req: Request, res: Response): Promise<void> {
    try {
      const { key } = req.params;

      // Access control: Non-public setting keys strictly require manage_settings permission
      if (!PUBLIC_SETTINGS_KEYS.has(key)) {
        if (typeof res.setHeader === 'function') {
          res.setHeader('Cache-Control', 'no-store, private');
          res.setHeader('Pragma', 'no-cache');
        }
        const isAuthorized = await checkHasManageSettings(req.user);
        if (!isAuthorized) {
          res.status(403).json({
            success: false,
            message: 'Access denied. You do not have permission to view internal configuration settings.',
          });
          return;
        }
      }

      const setting = await SettingsModel.findOne({ key });

      if (!setting) {
        if (key === 'store_config') {
          res.status(200).json({ success: true, data: sanitizeStoreConfigForResponse(DEFAULT_STORE_CONFIG) });
          return;
        }
        res.status(200).json({ success: true, data: null });
        return;
      }

      if (key === 'store_config') {
        const merged = sanitizeStoreConfigForResponse(setting.value);
        res.status(200).json({ success: true, data: merged });
        return;
      }

      // Handle special population logic for storefront offers
      if (key === 'storefront.exclusive_offers' && Array.isArray(setting.value?.productIds) && setting.value.productIds.length > 0) {
        const products = await ProductModel.find({
          _id: { $in: setting.value.productIds },
          isActive: true,
        }).lean();

        const prodIds = products.map((p: any) => p._id.toString());
        const catIds = Array.from(new Set(products.map((p: any) => p.categoryId).filter(Boolean)));

        const [variants, categories] = await Promise.all([
          prodIds.length > 0
            ? ProductVariantModel.find({ productId: { $in: prodIds }, isActive: true })
              .sort({ isDefault: -1, price: 1 })
              .lean()
            : Promise.resolve([]),
          catIds.length > 0
            ? CategoryModel.find({ _id: { $in: catIds } }).select('_id name').lean()
            : Promise.resolve([]),
        ]);

        const firstVariantByProd = new Map<string, any>();
        for (const v of variants) {
          const pid = String((v as any).productId);
          if (!firstVariantByProd.has(pid)) firstVariantByProd.set(pid, v);
        }
        const categoryNameById = new Map<string, string>(
          categories.map((c: any) => [c._id.toString(), c.name])
        );

        const populatedValue = {
          ...setting.value,
          products: products.map((p: any) => {
            const pid = p._id.toString();
            const firstVar = firstVariantByProd.get(pid);
            return {
              id: pid,
              category: (p.categoryId && categoryNameById.get(String(p.categoryId))) || 'Category',
              price: typeof firstVar?.price === 'number' ? firstVar.price.toFixed(2) : '0.00',
              oldPrice: typeof firstVar?.comparePrice === 'number' ? firstVar.comparePrice.toFixed(2) : null,
              title: p.name,
              image: p.thumbnail || '/images/placeholder.webp',
              slug: p.slug,
            };
          }),
        };

        res.status(200).json({ success: true, data: populatedValue });
        return;
      }

      if (!PUBLIC_SETTINGS_KEYS.has(key)) {
        if (typeof res.setHeader === 'function') {
          res.setHeader('Cache-Control', 'no-store, private');
          res.setHeader('Pragma', 'no-cache');
        }
      }
      res.status(200).json({ success: true, data: setting.value });
    } catch {
      res.status(500).json({ success: false, message: 'Failed to retrieve setting' });
    }
  }

  public async updateSetting(req: Request, res: Response): Promise<void> {
    try {
      const { key } = req.params;

      const bodyParse = updateSettingBodySchema.safeParse(req.body);
      if (!bodyParse.success) {
        const issues = bodyParse.error.issues || (bodyParse.error as any).errors || [];
        res.status(400).json({
          success: false,
          message: issues[0]?.message || 'Invalid request body format',
        });
        return;
      }

      const { value } = bodyParse.data;

      let finalValue: any = value;
      let previousSafeValue: any = null;
      if (key === 'store_config') {
        const configParse = storeConfigSchema.safeParse(value);
        if (!configParse.success) {
          const configIssues = configParse.error.issues || (configParse.error as any).errors || [];
          res.status(400).json({
            success: false,
            message: 'Invalid store configuration parameters',
            errors: configIssues.map((e: any) => ({
              field: e.path.join('.'),
              message: e.message,
            })),
          });
          return;
        }

        const existing = await SettingsModel.findOne({ key });
        previousSafeValue = existing?.value ? sanitizeStoreConfigForResponse(existing.value) : null;
        finalValue = {
          ...DEFAULT_STORE_CONFIG,
          ...(existing?.value || {}),
          ...configParse.data,
        };

        const gstin = String(finalValue.gstin || '').trim().toUpperCase();
        const pan = String(finalValue.pan || '').trim().toUpperCase();
        const sellerStateCode = String(finalValue.sellerStateCode || '').trim();
        if (gstin && pan && gstin.slice(2, 12) !== pan) {
          res.status(400).json({
            success: false,
            message: 'Invalid store configuration parameters',
            errors: [{ field: 'pan', message: 'PAN must match the PAN embedded in the GSTIN' }],
          });
          return;
        }
        finalValue.gstin = gstin;
        finalValue.pan = pan;
        finalValue.sellerStateCode = sellerStateCode;
        const stateCodeForName = getIndianStateCodeByName(finalValue.sellerState);
        if (sellerStateCode && !isKnownIndianStateCode(sellerStateCode)) {
          res.status(400).json({
            success: false,
            message: 'Invalid store configuration parameters',
            errors: [{ field: 'sellerStateCode', message: 'Seller state code must identify a supported Indian state or union territory' }],
          });
          return;
        }
        if (sellerStateCode && stateCodeForName && sellerStateCode !== stateCodeForName) {
          res.status(400).json({
            success: false,
            message: 'Invalid store configuration parameters',
            errors: [{ field: 'sellerStateCode', message: 'Seller state code does not match the configured seller state' }],
          });
          return;
        }
        if (gstin && sellerStateCode && gstin.slice(0, 2) !== sellerStateCode) {
          res.status(400).json({
            success: false,
            message: 'Invalid store configuration parameters',
            errors: [{ field: 'sellerStateCode', message: 'Seller state code must match the first two characters of the GSTIN' }],
          });
          return;
        }
      } else {
        const existing = await SettingsModel.findOne({ key }).lean();
        previousSafeValue = existing?.value ?? null;
      }

      const setting = await SettingsModel.findOneAndUpdate(
        { key },
        { value: finalValue },
        { new: true, upsert: true }
      );

      const responseValue = key === 'store_config' ? sanitizeStoreConfigForAdmin(setting.value) : setting.value;
      const auditResponseValue = key === 'store_config' ? sanitizeStoreConfigForResponse(setting.value) : responseValue;

      // Record critical audit log for security settings modification (never log secret fields)
      try {
        await AuditLogService.getInstance()?.record(
          {
            actorId: (req.user as any)?.id || 'ADMIN',
            actorRole: (req.user as any)?.role || 'ADMIN',
            action: 'SECURITY_SETTINGS_UPDATED',
            resourceType: 'Settings',
            resourceId: key,
            description: `Updated configuration settings for: ${key}`,
            before: key === 'store_config' ? previousSafeValue : undefined,
            after: key === 'store_config'
              ? auditResponseValue
              : {
                key,
                updatedFields: typeof finalValue === 'object' && finalValue !== null ? Object.keys(finalValue) : [key],
              },
          },
          req
        );
      } catch (auditErr: any) {
        console.error('[AuditLog] Failed to record settings update audit log:', auditErr?.message);
      }

      res.status(200).json({ success: true, data: responseValue });
    } catch {
      res.status(500).json({ success: false, message: 'Failed to update setting' });
    }
  }

  public async getAdminStoreConfig(_req: Request, res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Pragma', 'no-cache');
    try {
      const setting = await SettingsModel.findOne({ key: 'store_config' }).lean();
      res.status(200).json({
        success: true,
        data: sanitizeStoreConfigForAdmin(setting?.value || DEFAULT_STORE_CONFIG),
      });
    } catch {
      res.status(500).json({ success: false, message: 'Failed to retrieve store configuration' });
    }
  }

  public async getShiprocketStatus(_req: Request, res: Response): Promise<void> {
    if (typeof res.setHeader === 'function') {
      res.setHeader('Cache-Control', 'no-store, private');
      res.setHeader('Pragma', 'no-cache');
    }
    try {
      let emailConfigured = Boolean(process.env['SHIPROCKET_EMAIL']?.trim());
      let passwordConfigured = Boolean(process.env['SHIPROCKET_PASSWORD']?.trim());
      let legacyPickupLocation: string | null = null;
      let legacyPickupPostcode: string | null = null;

      try {
        const storeSetting = await SettingsModel.findOne({ key: 'store_config' }).lean();
        const sr = storeSetting?.value?.shiprocket;
        if (sr) {
          if (sr.email) emailConfigured = true;
          if (sr.password) passwordConfigured = true;
          if (sr.pickupLocation) legacyPickupLocation = String(sr.pickupLocation).trim();
          if (sr.pickupPostcode) legacyPickupPostcode = String(sr.pickupPostcode).trim();
        }
      } catch { }

      const primaryWarehouse = await WarehouseService.getActivePrimaryWarehouse();
      const credentialsConfigured = emailConfigured && passwordConfigured;
      const webhookSecretConfigured = Boolean(process.env['SHIPROCKET_WEBHOOK_SECRET']?.trim());

      res.status(200).json({
        success: true,
        data: {
          credentialsConfigured,
          webhookSecretConfigured,
          warehouseConfigured: Boolean(primaryWarehouse),
          warehouseId: primaryWarehouse?.id || null,
          pickupLocation: primaryWarehouse?.pickupNickname || legacyPickupLocation,
          pickupPostcode: primaryWarehouse?.postalCode || legacyPickupPostcode,
          verificationStatus: primaryWarehouse?.verificationStatus || null,
          lastVerifiedAt: primaryWarehouse?.lastVerifiedAt || null,
          liveVerified: primaryWarehouse?.verificationStatus === 'VERIFIED',
          statusLabel: !credentialsConfigured
            ? 'Credentials Not Configured'
            : primaryWarehouse?.verificationStatus === 'VERIFIED'
              ? 'Credentials Configured & Primary Warehouse Verified'
              : 'Credentials Configured (Verify on Dispatch)',
        },
      });
    } catch {
      res.status(500).json({ success: false, message: 'Failed to inspect Shiprocket configuration status' });
    }
  }
}
