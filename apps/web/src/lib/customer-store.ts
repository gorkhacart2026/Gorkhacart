import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Prisma } from "@gorkhacart/db";
import { prisma } from "./db";
import { resolveDataDir } from "./data-dir";
import {
  canUsePostgres,
  findCustomerAccountById,
  isProtectedAdminEmail,
  isUuid,
  markPostgresUnavailable,
  normalizeEmail,
  syncExternalCustomerToAccountStore,
  updateCustomerAccountProfile,
} from "./customer-account-security";

// ============================================================
// Gorkhacart — Customer Profile, Address & Account Store
// Partitioned by customerId and synchronized with PostgreSQL
// ============================================================

export type NepalProvince =
  | "Koshi"
  | "Madhesh"
  | "Bagmati"
  | "Gandaki"
  | "Lumbini"
  | "Karnali"
  | "Sudurpashchim";

export interface CustomerProfile {
  customerId: string;
  email: string;
  fullName: string;
  phone: string;
  avatarUrl?: string | null;
  preferredLanguage: "ne" | "en";
  memberSince: string;
  updatedAt: string;
}

export interface CustomerAddress {
  id: string;
  customerId: string;
  label: "Home" | "Work" | "Other";
  recipientName: string;
  phone: string;
  province: NepalProvince;
  district: string;
  municipality: string;
  ward: number;
  street: string;
  landmark?: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerReturnRequest {
  id: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  itemId: string;
  itemName: string;
  quantity: number;
  reason:
    | "damaged_in_transit"
    | "wrong_item"
    | "defective"
    | "size_not_fitting"
    | "quality_not_as_described"
    | "other";
  customerNotes: string;
  status:
    | "return_requested"
    | "item_received"
    | "inspected"
    | "refund_pending"
    | "refund_completed"
    | "rejected";
  disposition?: "resellable" | "defective_damaged";
  refundAmountNpr: number;
  customerVisibleNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerWishlistItem {
  id: string;
  customerId: string;
  productId: string;
  productTitle: string;
  productPrice: number;
  productImage: string;
  productCategory: string;
  inStock: boolean;
  addedAt: string;
}

// File persistence helpers
function getFilePath(filename: string): string {
  const dataDir = resolveDataDir();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  }
  return path.join(dataDir, filename);
}

function readJsonFile<T>(filename: string): T[] {
  const filePath = getFilePath(filename);
  try {
    if (!fs.existsSync(filePath)) return [];
    const content = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(content);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeJsonFile<T>(filename: string, data: T[]): void {
  const filePath = getFilePath(filename);
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

// ------------------------------------------------------------
// 1. Customer Profiles
// ------------------------------------------------------------
export function getCustomerProfile(
  customerId: string,
  fallbackName?: string,
  fallbackEmail?: string
): CustomerProfile {
  const profiles = readJsonFile<CustomerProfile>("customer_profiles.json");
  let profile = profiles.find((p) => p.customerId === customerId);

  if (!profile) {
    const now = new Date().toISOString();
    profile = {
      customerId,
      email: fallbackEmail || "",
      fullName: fallbackName || "Valued Shopper",
      phone: "",
      avatarUrl: null,
      preferredLanguage: "en",
      memberSince: now,
      updatedAt: now,
    };
    profiles.push(profile);
    writeJsonFile("customer_profiles.json", profiles);
  } else {
    profile = {
      ...profile,
      avatarUrl: profile.avatarUrl ?? null,
    };
  }

  return profile;
}

export function updateCustomerProfile(
  customerId: string,
  updates: Partial<
    Pick<
      CustomerProfile,
      "fullName" | "phone" | "preferredLanguage" | "avatarUrl" | "email"
    >
  >,
  fallbackEmail?: string
): CustomerProfile {
  const profiles = readJsonFile<CustomerProfile>("customer_profiles.json");
  const idx = profiles.findIndex((p) => p.customerId === customerId);
  const now = new Date().toISOString();

  if (idx >= 0) {
    profiles[idx] = {
      ...profiles[idx],
      email:
        updates.email !== undefined
          ? updates.email.trim().toLowerCase()
          : profiles[idx].email || fallbackEmail || "",
      ...(updates.fullName !== undefined
        ? { fullName: updates.fullName.trim() }
        : {}),
      ...(updates.phone !== undefined ? { phone: updates.phone.trim() } : {}),
      ...(updates.avatarUrl !== undefined ? { avatarUrl: updates.avatarUrl } : {}),
      ...(updates.preferredLanguage !== undefined
        ? { preferredLanguage: updates.preferredLanguage === "ne" ? "ne" : "en" }
        : {}),
      updatedAt: now,
    };
    writeJsonFile("customer_profiles.json", profiles);
    return profiles[idx];
  }

  const newProfile: CustomerProfile = {
    customerId,
    email: updates.email ? updates.email.trim().toLowerCase() : fallbackEmail || "",
    fullName: updates.fullName ? updates.fullName.trim() : "Valued Shopper",
    phone: updates.phone ? updates.phone.trim() : "",
    avatarUrl: updates.avatarUrl ?? null,
    preferredLanguage: updates.preferredLanguage === "ne" ? "ne" : "en",
    memberSince: now,
    updatedAt: now,
  };
  profiles.push(newProfile);
  writeJsonFile("customer_profiles.json", profiles);
  return newProfile;
}

export async function getCustomerProfileAsync(
  customerId: string,
  fallbackName?: string,
  fallbackEmail?: string
): Promise<CustomerProfile> {
  const fileProfile = getCustomerProfile(customerId, fallbackName, fallbackEmail);
  const account = await findCustomerAccountById(
    customerId,
    fallbackEmail || fileProfile.email
  ).catch(() => null);

  if (!account && fallbackEmail && (await canUsePostgres()) && !isProtectedAdminEmail(fallbackEmail)) {
    const synced = await syncExternalCustomerToAccountStore({
      id: customerId,
      supabaseUserId: isUuid(customerId) ? customerId : undefined,
      email: fallbackEmail,
      name: fileProfile.fullName || fallbackName,
      phone: fileProfile.phone || null,
      avatarUrl: fileProfile.avatarUrl ?? null,
      preferredLanguage: fileProfile.preferredLanguage,
    }).catch(() => null);
    if (synced) {
      return updateCustomerProfile(
        customerId,
        {
          fullName: synced.name,
          phone: synced.phone ?? "",
          avatarUrl: synced.avatarUrl ?? null,
          preferredLanguage: synced.preferredLanguage === "ne" ? "ne" : "en",
          email: synced.email,
        },
        synced.email
      );
    }
  }

  if (account) {
    const merged = updateCustomerProfile(
      customerId,
      {
        email: account.email,
        fullName: account.name || fileProfile.fullName,
        phone: account.phone ?? fileProfile.phone ?? "",
        avatarUrl:
          account.avatarUrl !== undefined
            ? account.avatarUrl
            : fileProfile.avatarUrl ?? null,
        preferredLanguage: account.preferredLanguage === "ne" ? "ne" : "en",
      },
      account.email
    );
    return {
      ...merged,
      memberSince: account.createdAt || merged.memberSince,
    };
  }

  return fileProfile;
}

export async function updateCustomerProfileAsync(
  customerId: string,
  updates: Partial<
    Pick<
      CustomerProfile,
      "fullName" | "phone" | "preferredLanguage" | "avatarUrl" | "email"
    >
  >,
  fallbackEmail?: string
): Promise<CustomerProfile> {
  const saved = updateCustomerProfile(customerId, updates, fallbackEmail);
  await updateCustomerAccountProfile(
    customerId,
    updates.email || fallbackEmail || saved.email,
    {
      fullName: updates.fullName,
      phone: updates.phone !== undefined ? updates.phone || null : undefined,
      preferredLanguage: updates.preferredLanguage,
      avatarUrl: updates.avatarUrl,
    }
  ).catch(() => null);
  return saved;
}

// ------------------------------------------------------------
// 2. Customer Delivery Addresses
// ------------------------------------------------------------
function normalizeAddressRecord(
  raw: any,
  customerId: string
): CustomerAddress | null {
  if (!raw || typeof raw !== "object" || typeof raw.id !== "string") return null;
  const now = new Date().toISOString();
  return {
    id: raw.id,
    customerId,
    label: ["Home", "Work", "Other"].includes(raw.label) ? raw.label : "Home",
    recipientName: String(raw.recipientName || "").trim(),
    phone: String(raw.phone || "").trim(),
    province: raw.province as NepalProvince,
    district: String(raw.district || "").trim(),
    municipality: String(raw.municipality || "").trim(),
    ward: Math.max(1, Math.min(35, Number(raw.ward) || 1)),
    street: String(raw.street || "").trim(),
    landmark: raw.landmark ? String(raw.landmark).trim() : undefined,
    isDefault: Boolean(raw.isDefault),
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
  };
}

function replaceCustomerAddressesInFile(
  customerId: string,
  nextCustomerAddresses: CustomerAddress[]
): void {
  const all = readJsonFile<CustomerAddress>("customer_addresses.json").filter(
    (a) => a.customerId !== customerId
  );
  all.push(...nextCustomerAddresses);
  writeJsonFile("customer_addresses.json", all);
}

async function resolvePostgresCustomerRecord(
  customerId: string,
  fallbackEmail?: string
) {
  if (!(await canUsePostgres())) return null;
  const account = await findCustomerAccountById(customerId, fallbackEmail).catch(
    () => null
  );
  if (!account || account.role !== "CUSTOMER") return null;

  try {
    const customer = await prisma.customer.upsert({
      where: { userId: account.id },
      create: {
        userId: account.id,
        phone: account.phone,
        avatarUrl: account.avatarUrl,
        preferredLanguage: account.preferredLanguage || "en",
        addresses: [],
      },
      update: {},
    });
    return { account, customer };
  } catch (err) {
    if (!markPostgresUnavailable(err)) {
      throw err;
    }
    return null;
  }
}

async function syncCustomerAddressesToPostgres(
  customerId: string,
  addresses: CustomerAddress[],
  fallbackEmail?: string
): Promise<void> {
  const resolved = await resolvePostgresCustomerRecord(customerId, fallbackEmail);
  if (!resolved) return;

  try {
    await prisma.customer.update({
      where: { id: resolved.customer.id },
      data: {
        addresses: addresses as unknown as Prisma.InputJsonValue,
      },
    });
  } catch (err) {
    if (!markPostgresUnavailable(err)) {
      throw err;
    }
  }
}

export function getCustomerAddresses(customerId: string): CustomerAddress[] {
  const addresses = readJsonFile<CustomerAddress>("customer_addresses.json");
  return addresses.filter((a) => a.customerId === customerId);
}

export async function getCustomerAddressesAsync(
  customerId: string,
  fallbackEmail?: string
): Promise<CustomerAddress[]> {
  const resolved = await resolvePostgresCustomerRecord(customerId, fallbackEmail);
  const fileAddresses = getCustomerAddresses(customerId);

  if (resolved) {
    const dbRaw = Array.isArray(resolved.customer.addresses)
      ? resolved.customer.addresses
      : [];
    const dbAddresses = dbRaw
      .map((item) => normalizeAddressRecord(item, customerId))
      .filter((item): item is CustomerAddress => item !== null);

    if (dbAddresses.length > 0) {
      replaceCustomerAddressesInFile(customerId, dbAddresses);
      return dbAddresses;
    }

    if (fileAddresses.length > 0) {
      await syncCustomerAddressesToPostgres(
        customerId,
        fileAddresses,
        fallbackEmail
      );
      return fileAddresses;
    }
  }

  return fileAddresses;
}

export function addCustomerAddress(
  customerId: string,
  data: Omit<CustomerAddress, "id" | "customerId" | "createdAt" | "updatedAt">
): CustomerAddress {
  const addresses = readJsonFile<CustomerAddress>("customer_addresses.json");
  const existingForCustomer = addresses.filter((a) => a.customerId === customerId);
  const now = new Date().toISOString();

  // If this is the customer's first address, make it default automatically
  const isDefault = existingForCustomer.length === 0 || !!data.isDefault;

  // If this address is default, clear isDefault on all other addresses for this customer
  if (isDefault) {
    for (const a of addresses) {
      if (a.customerId === customerId) a.isDefault = false;
    }
  }

  const newAddress: CustomerAddress = {
    id: `addr-${randomUUID().slice(0, 8)}`,
    customerId,
    label: ["Home", "Work", "Other"].includes(data.label) ? data.label : "Home",
    recipientName: data.recipientName.trim(),
    phone: data.phone.trim(),
    province: data.province,
    district: data.district.trim(),
    municipality: data.municipality.trim(),
    ward: Math.max(1, Math.min(35, Number(data.ward) || 1)),
    street: data.street.trim(),
    landmark: data.landmark ? data.landmark.trim() : undefined,
    isDefault,
    createdAt: now,
    updatedAt: now,
  };

  addresses.push(newAddress);
  writeJsonFile("customer_addresses.json", addresses);
  return newAddress;
}

export async function addCustomerAddressAsync(
  customerId: string,
  data: Omit<CustomerAddress, "id" | "customerId" | "createdAt" | "updatedAt">,
  fallbackEmail?: string
): Promise<CustomerAddress> {
  await getCustomerAddressesAsync(customerId, fallbackEmail);
  const created = addCustomerAddress(customerId, data);
  await syncCustomerAddressesToPostgres(
    customerId,
    getCustomerAddresses(customerId),
    fallbackEmail
  );
  return created;
}

export const createCustomerAddress = addCustomerAddress;

export function updateCustomerAddress(
  customerId: string,
  addressId: string,
  updates: Partial<
    Omit<CustomerAddress, "id" | "customerId" | "createdAt" | "updatedAt">
  >
): CustomerAddress | null {
  const addresses = readJsonFile<CustomerAddress>("customer_addresses.json");
  const target = addresses.find(
    (a) => a.id === addressId && a.customerId === customerId
  );
  if (!target) return null; // Enforces strict IDOR protection

  const now = new Date().toISOString();

  if (updates.isDefault) {
    for (const a of addresses) {
      if (a.customerId === customerId) a.isDefault = false;
    }
  }

  if (updates.label !== undefined) target.label = updates.label;
  if (updates.recipientName !== undefined)
    target.recipientName = updates.recipientName.trim();
  if (updates.phone !== undefined) target.phone = updates.phone.trim();
  if (updates.province !== undefined) target.province = updates.province;
  if (updates.district !== undefined) target.district = updates.district.trim();
  if (updates.municipality !== undefined)
    target.municipality = updates.municipality.trim();
  if (updates.ward !== undefined)
    target.ward = Math.max(1, Math.min(35, Number(updates.ward) || 1));
  if (updates.street !== undefined) target.street = updates.street.trim();
  if (updates.landmark !== undefined)
    target.landmark = updates.landmark ? updates.landmark.trim() : undefined;
  if (updates.isDefault !== undefined) target.isDefault = !!updates.isDefault;
  target.updatedAt = now;

  // Guarantee that at least one default address exists if customer has addresses
  const customerAddrs = addresses.filter((a) => a.customerId === customerId);
  if (!customerAddrs.some((a) => a.isDefault) && customerAddrs.length > 0) {
    customerAddrs[0].isDefault = true;
  }

  writeJsonFile("customer_addresses.json", addresses);
  return target;
}

export async function updateCustomerAddressAsync(
  customerId: string,
  addressId: string,
  updates: Partial<
    Omit<CustomerAddress, "id" | "customerId" | "createdAt" | "updatedAt">
  >,
  fallbackEmail?: string
): Promise<CustomerAddress | null> {
  await getCustomerAddressesAsync(customerId, fallbackEmail);
  const updated = updateCustomerAddress(customerId, addressId, updates);
  if (!updated) return null;
  await syncCustomerAddressesToPostgres(
    customerId,
    getCustomerAddresses(customerId),
    fallbackEmail
  );
  return updated;
}

export function deleteCustomerAddress(
  customerId: string,
  addressId: string
): boolean {
  const addresses = readJsonFile<CustomerAddress>("customer_addresses.json");
  const idx = addresses.findIndex(
    (a) => a.id === addressId && a.customerId === customerId
  );
  if (idx === -1) return false;

  const wasDefault = addresses[idx].isDefault;
  addresses.splice(idx, 1);

  // If deleted was default, assign default to next remaining address for this customer
  if (wasDefault) {
    const remaining = addresses.filter((a) => a.customerId === customerId);
    if (remaining.length > 0) {
      remaining[0].isDefault = true;
    }
  }

  writeJsonFile("customer_addresses.json", addresses);
  return true;
}

export async function deleteCustomerAddressAsync(
  customerId: string,
  addressId: string,
  fallbackEmail?: string
): Promise<boolean> {
  await getCustomerAddressesAsync(customerId, fallbackEmail);
  const ok = deleteCustomerAddress(customerId, addressId);
  if (!ok) return false;
  await syncCustomerAddressesToPostgres(
    customerId,
    getCustomerAddresses(customerId),
    fallbackEmail
  );
  return true;
}

export function setDefaultCustomerAddress(
  customerId: string,
  addressId: string
): boolean {
  const addresses = readJsonFile<CustomerAddress>("customer_addresses.json");
  const target = addresses.find(
    (a) => a.id === addressId && a.customerId === customerId
  );
  if (!target) return false;

  for (const a of addresses) {
    if (a.customerId === customerId) a.isDefault = a.id === addressId;
  }
  target.updatedAt = new Date().toISOString();
  writeJsonFile("customer_addresses.json", addresses);
  return true;
}

export async function setDefaultCustomerAddressAsync(
  customerId: string,
  addressId: string,
  fallbackEmail?: string
): Promise<boolean> {
  await getCustomerAddressesAsync(customerId, fallbackEmail);
  const ok = setDefaultCustomerAddress(customerId, addressId);
  if (!ok) return false;
  await syncCustomerAddressesToPostgres(
    customerId,
    getCustomerAddresses(customerId),
    fallbackEmail
  );
  return true;
}

// ------------------------------------------------------------
// 3. Customer Returns & Refunds
// ------------------------------------------------------------
export function getCustomerReturns(customerId: string): CustomerReturnRequest[] {
  const returns = readJsonFile<CustomerReturnRequest>("customer_returns.json");
  return returns.filter((r) => r.customerId === customerId);
}

export function createReturnRequest(
  customerId: string,
  data: {
    orderId: string;
    orderNumber: string;
    itemId: string;
    itemName: string;
    quantity: number;
    reason: CustomerReturnRequest["reason"];
    customerNotes: string;
    refundAmountNpr: number;
  }
): CustomerReturnRequest {
  const returns = readJsonFile<CustomerReturnRequest>("customer_returns.json");
  const now = new Date().toISOString();

  const newReturn: CustomerReturnRequest = {
    id: `RET-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`,
    orderId: data.orderId,
    orderNumber: data.orderNumber,
    customerId,
    itemId: data.itemId,
    itemName: data.itemName,
    quantity: Math.max(1, data.quantity || 1),
    reason: data.reason,
    customerNotes: (data.customerNotes || "").trim(),
    status: "return_requested",
    refundAmountNpr: data.refundAmountNpr,
    customerVisibleNotes:
      "Return request submitted. Our Kathmandu hub team will contact you to schedule parcel pickup.",
    createdAt: now,
    updatedAt: now,
  };

  returns.unshift(newReturn);
  writeJsonFile("customer_returns.json", returns);
  return newReturn;
}

// ------------------------------------------------------------
// 4. Customer Wishlist
// ------------------------------------------------------------
export function getCustomerWishlist(customerId: string): CustomerWishlistItem[] {
  const wishlists = readJsonFile<CustomerWishlistItem>("customer_wishlists.json");
  return wishlists.filter((w) => w.customerId === customerId);
}

export function addToCustomerWishlist(
  customerId: string,
  item: Omit<CustomerWishlistItem, "id" | "customerId" | "addedAt">
): CustomerWishlistItem {
  const wishlists = readJsonFile<CustomerWishlistItem>("customer_wishlists.json");
  const existing = wishlists.find(
    (w) => w.customerId === customerId && w.productId === item.productId
  );
  if (existing) return existing;

  const newItem: CustomerWishlistItem = {
    id: `wsh-${randomUUID().slice(0, 8)}`,
    customerId,
    productId: item.productId,
    productTitle: item.productTitle,
    productPrice: item.productPrice,
    productImage: item.productImage,
    productCategory: item.productCategory,
    inStock: item.inStock,
    addedAt: new Date().toISOString(),
  };

  wishlists.unshift(newItem);
  writeJsonFile("customer_wishlists.json", wishlists);
  return newItem;
}

export function removeFromCustomerWishlist(
  customerId: string,
  productId: string
): boolean {
  const wishlists = readJsonFile<CustomerWishlistItem>("customer_wishlists.json");
  const idx = wishlists.findIndex(
    (w) => w.customerId === customerId && (w.productId === productId || w.id === productId)
  );
  if (idx === -1) return false;
  wishlists.splice(idx, 1);
  writeJsonFile("customer_wishlists.json", wishlists);
  return true;
}

// ------------------------------------------------------------
// 5. Statutory Personal Data Erasure (Nepal Privacy Act 2075)
// Scrubs PII while leaving historical tax invoices in orders intact
// ------------------------------------------------------------
export function eraseCustomerPersonalData(customerId: string): {
  profileScrubbed: boolean;
  addressesDeleted: number;
  wishlistDeleted: number;
} {
  // 1. Scrub customer profile
  const profiles = readJsonFile<CustomerProfile>("customer_profiles.json");
  const pIdx = profiles.findIndex((p) => p.customerId === customerId);
  let profileScrubbed = false;
  if (pIdx !== -1) {
    profiles[pIdx] = {
      customerId,
      email: `erased_${customerId.slice(0, 8)}@erased.gorkhakart.np`,
      fullName: "Anonymized Customer",
      phone: "+977 9800000000",
      avatarUrl: null,
      preferredLanguage: "en",
      memberSince: profiles[pIdx].memberSince,
      updatedAt: new Date().toISOString(),
    };
    writeJsonFile("customer_profiles.json", profiles);
    profileScrubbed = true;
  }

  // 2. Delete all private saved addresses
  const addresses = readJsonFile<CustomerAddress>("customer_addresses.json");
  const filteredAddresses = addresses.filter((a) => a.customerId !== customerId);
  const addressesDeleted = addresses.length - filteredAddresses.length;
  if (addressesDeleted > 0) {
    writeJsonFile("customer_addresses.json", filteredAddresses);
  }

  // 3. Clear wishlist
  const wishlists = readJsonFile<CustomerWishlistItem>("customer_wishlists.json");
  const filteredWishlists = wishlists.filter((w) => w.customerId !== customerId);
  const wishlistDeleted = wishlists.length - filteredWishlists.length;
  if (wishlistDeleted > 0) {
    writeJsonFile("customer_wishlists.json", filteredWishlists);
  }

  // 4. Scrub local account store record so erased user cannot log back in
  const accounts = readJsonFile<{ id: string; email: string; isActive?: boolean; passwordHash?: string; name?: string; phone?: string | null; avatarUrl?: string | null }>(
    "customer_accounts.json"
  );
  const aIdx = accounts.findIndex((a) => a.id === customerId);
  if (aIdx !== -1) {
    accounts[aIdx] = {
      ...accounts[aIdx],
      email: `erased_${customerId.slice(0, 8)}@erased.gorkhakart.np`,
      name: "Anonymized Customer",
      phone: null,
      avatarUrl: null,
      passwordHash: "",
      isActive: false,
    };
    writeJsonFile("customer_accounts.json", accounts);
  }

  return { profileScrubbed, addressesDeleted, wishlistDeleted };
}

export async function eraseCustomerPersonalDataAsync(
  customerId: string,
  fallbackEmail?: string
): Promise<{
  profileScrubbed: boolean;
  addressesDeleted: number;
  wishlistDeleted: number;
}> {
  const result = eraseCustomerPersonalData(customerId);
  const cleanEmail = normalizeEmail(fallbackEmail);

  if (await canUsePostgres()) {
    try {
      const account = await findCustomerAccountById(customerId, cleanEmail);
      if (account && account.role === "CUSTOMER") {
        await prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { id: account.id },
            data: {
              isActive: false,
              name: "Anonymized Customer",
              phone: null,
              avatarUrl: null,
              email: `erased_${account.id.slice(0, 8)}@erased.gorkhakart.np`,
            },
          });
          await tx.customer.updateMany({
            where: { userId: account.id },
            data: {
              phone: null,
              avatarUrl: null,
              addresses: [],
            },
          });
        });
      }
    } catch (err) {
      if (!markPostgresUnavailable(err)) {
        throw err;
      }
    }
  }

  return result;
}
