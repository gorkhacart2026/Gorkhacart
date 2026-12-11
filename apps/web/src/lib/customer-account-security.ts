import fs from "fs";
import net from "node:net";
import path from "path";
import { randomUUID } from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { resolveDataDir } from "@/lib/data-dir";
import { sanitizeEmail, sanitizePhone, sanitizeText } from "@/lib/sanitize";

export const MAX_CLIENT_LOGIN_ATTEMPTS = 3;
export const CLIENT_LOGIN_LOCKOUT_MS = 30 * 60 * 1000;
export const CLIENT_LOCKOUT_MESSAGE =
  "Your account has been temporarily locked due to multiple unsuccessful login attempts. Please try again after 30 minutes.";
export const BCRYPT_ROUNDS = 12;

export interface CustomerAccountRecord {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  phone: string | null;
  avatarUrl: string | null;
  preferredLanguage: string;
  role: "CUSTOMER" | "SELLER" | "ADMIN";
  isActive: boolean;
  supabaseUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LockoutStatus {
  locked: boolean;
  failedAttempts: number;
  attemptsRemaining: number;
  lockedUntil: string | null;
  remainingSeconds: number;
}

interface StoredLockoutRecord {
  email: string;
  failedAttempts: number;
  lockedUntil: string | null;
  lastFailedAttemptAt: string | null;
  updatedAt: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_AVATAR_LENGTH = 512 * 1024; // 512 KB base64/URL cap

// Per-email async mutex so concurrent login requests serialize within a Node worker.
const emailQueues = new Map<string, Promise<unknown>>();
let dbUnavailableUntil = 0;
let dbVerifiedAt = 0;
let dbProbeInFlight: Promise<boolean> | null = null;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

export function normalizeEmail(email: unknown): string {
  if (typeof email !== "string") return "";
  return email.trim().toLowerCase();
}

export function isProtectedAdminEmail(email: unknown): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  const adminEmail = normalizeEmail(process.env.ADMIN_EMAIL);
  return Boolean(adminEmail && normalized === adminEmail);
}

export function resetAccountSecurityCachesForTests(): void {
  dbUnavailableUntil = 0;
  dbVerifiedAt = 0;
  dbProbeInFlight = null;
  emailQueues.clear();
}

function canUsePostgresSync(): boolean {
  if (!process.env.DATABASE_URL?.trim()) return false;
  if (Date.now() < dbUnavailableUntil) return false;
  return typeof (prisma as unknown as { user?: unknown })?.user !== "undefined";
}

function probeTcpReachable(urlStr: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(urlStr);
      const host = parsed.hostname;
      const port = Number(parsed.port || (parsed.protocol.startsWith("postgres") ? 5432 : 0));
      if (!host || !port) {
        resolve(true);
        return;
      }

      const socket = net.createConnection({ host, port });
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(ok);
      };

      socket.setTimeout(300);
      socket.once("connect", () => finish(true));
      socket.once("timeout", () => finish(false));
      socket.once("error", () => finish(false));
    } catch {
      resolve(true);
    }
  });
}

export async function canUsePostgres(): Promise<boolean> {
  if (!canUsePostgresSync()) return false;
  const now = Date.now();
  if (now - dbVerifiedAt < 3_000) return true;
  if (dbProbeInFlight) return dbProbeInFlight;

  dbProbeInFlight = probeTcpReachable(process.env.DATABASE_URL!.trim()).then(
    (reachable) => {
      dbProbeInFlight = null;
      if (reachable) {
        dbVerifiedAt = Date.now();
        return true;
      }
      dbUnavailableUntil = Date.now() + 15_000;
      return false;
    }
  );
  return dbProbeInFlight;
}

export function markPostgresUnavailable(err: unknown): boolean {
  const code = (err as { code?: string })?.code ?? "";
  const name = (err as { name?: string })?.name ?? "";
  const message = String((err as { message?: string })?.message ?? "");

  const isTransient =
    name === "PrismaClientInitializationError" ||
    code === "P1000" ||
    code === "P1001" ||
    code === "P1002" ||
    code === "P1003" ||
    code === "P1008" ||
    code === "P1017" ||
    code === "P2021" ||
    code === "P2022" ||
    /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|Can't reach database server|does not exist/i.test(
      message
    );

  if (isTransient) {
    // Avoid repeated Windows SYN timeouts when local Postgres is stopped.
    dbUnavailableUntil = Date.now() + 15_000;
    return true;
  }
  return false;
}

export async function withEmailLock<T>(
  email: string,
  task: () => Promise<T>
): Promise<T> {
  const key = normalizeEmail(email) || "__anonymous__";
  const previous = emailQueues.get(key) ?? Promise.resolve();

  let releaseCurrent!: () => void;
  const currentGate = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  emailQueues.set(key, currentGate);

  await previous.catch(() => undefined);
  try {
    return await task();
  } finally {
    releaseCurrent();
    if (emailQueues.get(key) === currentGate) {
      emailQueues.delete(key);
    }
  }
}

function ensurePrivateDataDir(): string {
  const dir = resolveDataDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function readJsonList<T>(filename: string): T[] {
  const dir = ensurePrivateDataDir();
  const filePath = path.join(dir, filename);
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJsonList<T>(filename: string, items: T[]): void {
  const dir = ensurePrivateDataDir();
  const filePath = path.join(dir, filename);
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  fs.writeFileSync(tmpPath, JSON.stringify(items, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

export function validateAvatarInput(
  raw: unknown
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: "Profile picture must be a valid image URL or uploaded image." };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  if (trimmed.length > MAX_AVATAR_LENGTH) {
    return {
      ok: false,
      error: "Profile picture is too large. Please upload an image under 350 KB.",
    };
  }
  if (/<script|javascript:|vbscript:|data:image\/svg/i.test(trimmed)) {
    return { ok: false, error: "Unsupported or unsafe image format." };
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return { ok: true, value: trimmed };
  }
  if (trimmed.startsWith("/uploads/") || trimmed.startsWith("/images/")) {
    return { ok: true, value: trimmed };
  }
  try {
    const parsed = new URL(trimmed);
    const isHttp = parsed.protocol === "https:" || (parsed.protocol === "http:" && parsed.hostname === "localhost");
    if (!isHttp || parsed.toString().length > 2048) {
      return {
        ok: false,
        error: "Profile picture URL must use HTTPS or be a valid uploaded PNG, JPEG, or WebP image.",
      };
    }
    return { ok: true, value: parsed.toString() };
  } catch {
    return {
      ok: false,
      error: "Profile picture must be a valid HTTPS URL or uploaded PNG, JPEG, or WebP image.",
    };
  }
}

function mapPrismaUserToAccount(user: {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  phone: string | null;
  avatarUrl: string | null;
  preferredLanguage: string;
  role: "CUSTOMER" | "SELLER" | "ADMIN";
  isActive: boolean;
  supabaseUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}): CustomerAccountRecord {
  return {
    id: user.id,
    email: user.email,
    passwordHash: user.passwordHash,
    name: user.name,
    phone: user.phone ?? null,
    avatarUrl: user.avatarUrl ?? null,
    preferredLanguage: user.preferredLanguage || "en",
    role: user.role,
    isActive: user.isActive,
    supabaseUserId: user.supabaseUserId ?? null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

function readFallbackAccounts(): CustomerAccountRecord[] {
  return readJsonList<CustomerAccountRecord>("customer_accounts.json");
}

function upsertFallbackAccount(account: CustomerAccountRecord): void {
  const accounts = readFallbackAccounts();
  const idx = accounts.findIndex(
    (item) =>
      item.id === account.id ||
      normalizeEmail(item.email) === normalizeEmail(account.email)
  );
  if (idx >= 0) {
    accounts[idx] = account;
  } else {
    accounts.unshift(account);
  }
  writeJsonList("customer_accounts.json", accounts);
}

export async function findCustomerAccountByEmail(
  email: string
): Promise<CustomerAccountRecord | null> {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;

  if (await canUsePostgres()) {
    try {
      const user = await prisma.user.findUnique({
        where: { email: normalized },
      });
      if (user) {
        return mapPrismaUserToAccount(user);
      }
    } catch (err) {
      if (!markPostgresUnavailable(err)) {
        throw err;
      }
    }
  }

  const fallback = readFallbackAccounts().find(
    (item) => normalizeEmail(item.email) === normalized
  );
  return fallback ?? null;
}

export async function findCustomerAccountById(
  id: string,
  fallbackEmail?: string
): Promise<CustomerAccountRecord | null> {
  if (await canUsePostgres()) {
    try {
      if (isUuid(id)) {
        const byId = await prisma.user.findUnique({ where: { id } });
        if (byId) return mapPrismaUserToAccount(byId);

        const bySupabase = await prisma.user.findUnique({
          where: { supabaseUserId: id },
        });
        if (bySupabase) return mapPrismaUserToAccount(bySupabase);
      }
      const cleanEmail = normalizeEmail(fallbackEmail);
      if (cleanEmail) {
        const byEmail = await prisma.user.findUnique({
          where: { email: cleanEmail },
        });
        if (byEmail) return mapPrismaUserToAccount(byEmail);
      }
    } catch (err) {
      if (!markPostgresUnavailable(err)) {
        throw err;
      }
    }
  }

  const accounts = readFallbackAccounts();
  const cleanEmail = normalizeEmail(fallbackEmail);
  return (
    accounts.find(
      (item) =>
        item.id === id ||
        item.supabaseUserId === id ||
        (cleanEmail && normalizeEmail(item.email) === cleanEmail)
    ) ?? null
  );
}

export async function registerCustomerAccount(input: {
  id?: string;
  email: string;
  password: string;
  name: string;
  phone?: string;
  supabaseUserId?: string;
}): Promise<
  | { ok: true; account: CustomerAccountRecord }
  | { ok: false; status: number; error: string }
> {
  const cleanEmail = sanitizeEmail(input.email);
  if (!cleanEmail) {
    return { ok: false, status: 400, error: "Please enter a valid email address." };
  }
  if (isProtectedAdminEmail(cleanEmail)) {
    return {
      ok: false,
      status: 409,
      error: "An account with this email already exists.",
    };
  }

  const cleanName = sanitizeText(input.name);
  if (cleanName.length < 2 || cleanName.length > 100) {
    return {
      ok: false,
      status: 400,
      error: "Full name must be between 2 and 100 characters.",
    };
  }

  if (
    typeof input.password !== "string" ||
    input.password.length < 8 ||
    input.password.length > 128
  ) {
    return {
      ok: false,
      status: 400,
      error: "Password must be between 8 and 128 characters.",
    };
  }

  const cleanPhone = input.phone ? sanitizePhone(input.phone) : null;

  return withEmailLock(cleanEmail, async () => {
    const existing = await findCustomerAccountByEmail(cleanEmail);
    if (existing) {
      return {
        ok: false,
        status: 409,
        error: "An account with this email already exists.",
      };
    }

    const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
    const nowIso = new Date().toISOString();

    if (await canUsePostgres()) {
      try {
        const created = await prisma.user.create({
          data: {
            ...(isUuid(input.id) ? { id: input.id } : {}),
            email: cleanEmail,
            passwordHash,
            supabaseUserId: isUuid(input.supabaseUserId)
              ? input.supabaseUserId
              : null,
            name: cleanName,
            phone: cleanPhone || null,
            preferredLanguage: "en",
            role: "CUSTOMER",
            isActive: true,
            customer: {
              create: {
                phone: cleanPhone || null,
                preferredLanguage: "en",
                addresses: [],
              },
            },
          },
        });
        const mapped = mapPrismaUserToAccount(created);
        upsertFallbackAccount(mapped);
        return { ok: true, account: mapped };
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === "P2002") {
          return {
            ok: false,
            status: 409,
            error: "An account with this email already exists.",
          };
        }
        if (!markPostgresUnavailable(err)) {
          throw err;
        }
      }
    }

    const providedId = typeof input.id === "string" ? input.id.trim() : "";
    const fallbackAccount: CustomerAccountRecord = {
      id: providedId || randomUUID(),
      email: cleanEmail,
      passwordHash,
      name: cleanName,
      phone: cleanPhone || null,
      avatarUrl: null,
      preferredLanguage: "en",
      role: "CUSTOMER",
      isActive: true,
      supabaseUserId: input.supabaseUserId ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    upsertFallbackAccount(fallbackAccount);
    return { ok: true, account: fallbackAccount };
  });
}

export async function verifyCustomerAccountPassword(
  email: string,
  password: string
): Promise<
  | { ok: true; account: CustomerAccountRecord }
  | { ok: false; reason: "not_found" | "invalid_password" | "not_customer" }
> {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail || !password) {
    return { ok: false, reason: "invalid_password" };
  }

  const account = await findCustomerAccountByEmail(cleanEmail);
  if (!account) {
    return { ok: false, reason: "not_found" };
  }
  if (account.role !== "CUSTOMER" || isProtectedAdminEmail(cleanEmail)) {
    return { ok: false, reason: "not_customer" };
  }
  if (!account.passwordHash) {
    return { ok: false, reason: "invalid_password" };
  }

  const matched = await bcrypt.compare(password, account.passwordHash);
  if (!matched) {
    return { ok: false, reason: "invalid_password" };
  }
  return { ok: true, account };
}

export async function syncExternalCustomerToAccountStore(input: {
  id?: string;
  email: string;
  name?: string;
  phone?: string | null;
  avatarUrl?: string | null;
  preferredLanguage?: string;
  supabaseUserId?: string;
  plainPassword?: string;
}): Promise<CustomerAccountRecord | null> {
  const cleanEmail = sanitizeEmail(input.email);
  if (!cleanEmail || isProtectedAdminEmail(cleanEmail)) {
    return null;
  }

  return withEmailLock(cleanEmail, async () => {
    const cleanName = sanitizeText(input.name || cleanEmail.split("@")[0] || "Customer");
    const cleanPhone = input.phone ? sanitizePhone(input.phone) : undefined;
    const passwordHash = input.plainPassword
      ? await bcrypt.hash(input.plainPassword, BCRYPT_ROUNDS)
      : undefined;

    if (await canUsePostgres()) {
      try {
        let user = await prisma.user.findUnique({ where: { email: cleanEmail } });
        if (!user && isUuid(input.supabaseUserId)) {
          user = await prisma.user.findUnique({
            where: { supabaseUserId: input.supabaseUserId },
          });
        }

        if (!user) {
          const initialHash =
            passwordHash ?? (await bcrypt.hash(randomUUID(), BCRYPT_ROUNDS));
          user = await prisma.user.create({
            data: {
              ...(isUuid(input.id) ? { id: input.id } : {}),
              email: cleanEmail,
              passwordHash: initialHash,
              supabaseUserId: isUuid(input.supabaseUserId)
                ? input.supabaseUserId
                : null,
              name: cleanName || "Customer",
              phone: cleanPhone ?? null,
              avatarUrl: input.avatarUrl ?? null,
              preferredLanguage: input.preferredLanguage === "ne" ? "ne" : "en",
              role: "CUSTOMER",
              isActive: true,
              customer: {
                create: {
                  phone: cleanPhone ?? null,
                  avatarUrl: input.avatarUrl ?? null,
                  preferredLanguage:
                    input.preferredLanguage === "ne" ? "ne" : "en",
                  addresses: [],
                },
              },
            },
          });
        } else if (user.role === "CUSTOMER") {
          const updateData: {
            supabaseUserId?: string;
            passwordHash?: string;
            name?: string;
            phone?: string;
          } = {};
          if (isUuid(input.supabaseUserId) && !user.supabaseUserId) {
            updateData.supabaseUserId = input.supabaseUserId;
          }
          if (passwordHash) {
            updateData.passwordHash = passwordHash;
          }
          // Preserve existing customized DB profile values if already set.
          if (!user.name && cleanName) {
            updateData.name = cleanName;
          }
          if (!user.phone && cleanPhone) {
            updateData.phone = cleanPhone;
          }
          if (Object.keys(updateData).length > 0) {
            user = await prisma.user.update({
              where: { id: user.id },
              data: updateData,
            });
          }
          await prisma.customer.upsert({
            where: { userId: user.id },
            create: {
              userId: user.id,
              phone: user.phone,
              avatarUrl: user.avatarUrl,
              preferredLanguage: user.preferredLanguage,
              addresses: [],
            },
            update: {},
          });
        }

        const mapped = mapPrismaUserToAccount(user);
        upsertFallbackAccount(mapped);
        return mapped;
      } catch (err) {
        if (!markPostgresUnavailable(err)) {
          throw err;
        }
      }
    }

    const accounts = readFallbackAccounts();
    const existing = accounts.find(
      (item) =>
        normalizeEmail(item.email) === cleanEmail ||
        (input.supabaseUserId && item.supabaseUserId === input.supabaseUserId)
    );
    const nowIso = new Date().toISOString();

    if (existing) {
      const updated: CustomerAccountRecord = {
        ...existing,
        email: cleanEmail,
        name: existing.name || cleanName || "Customer",
        phone: existing.phone ?? cleanPhone ?? null,
        passwordHash: passwordHash ?? existing.passwordHash,
        supabaseUserId: existing.supabaseUserId ?? input.supabaseUserId ?? null,
        updatedAt: nowIso,
      };
      upsertFallbackAccount(updated);
      return updated;
    }

    const created: CustomerAccountRecord = {
      id: input.id?.trim() || input.supabaseUserId || randomUUID(),
      email: cleanEmail,
      passwordHash:
        passwordHash ?? (await bcrypt.hash(randomUUID(), BCRYPT_ROUNDS)),
      name: cleanName || "Customer",
      phone: cleanPhone ?? null,
      avatarUrl: input.avatarUrl ?? null,
      preferredLanguage: input.preferredLanguage === "ne" ? "ne" : "en",
      role: "CUSTOMER",
      isActive: true,
      supabaseUserId: input.supabaseUserId ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    upsertFallbackAccount(created);
    return created;
  });
}

export async function updateCustomerPasswordByIdentity(input: {
  customerId?: string;
  email?: string;
  supabaseUserId?: string;
  newPassword: string;
}): Promise<boolean> {
  if (
    typeof input.newPassword !== "string" ||
    input.newPassword.length < 8 ||
    input.newPassword.length > 128
  ) {
    return false;
  }

  const hash = await bcrypt.hash(input.newPassword, BCRYPT_ROUNDS);
  const cleanEmail = normalizeEmail(input.email);

  if (await canUsePostgres()) {
    try {
      const existing = await findCustomerAccountById(
        input.customerId ?? "",
        cleanEmail
      );
      if (existing && existing.role === "CUSTOMER") {
        const updated = await prisma.user.update({
          where: { id: existing.id },
          data: { passwordHash: hash },
        });
        upsertFallbackAccount(mapPrismaUserToAccount(updated));
        return true;
      }
    } catch (err) {
      if (!markPostgresUnavailable(err)) {
        throw err;
      }
    }
  }

  const accounts = readFallbackAccounts();
  const idx = accounts.findIndex(
    (item) =>
      (input.customerId && item.id === input.customerId) ||
      (input.supabaseUserId && item.supabaseUserId === input.supabaseUserId) ||
      (cleanEmail && normalizeEmail(item.email) === cleanEmail)
  );
  if (idx === -1) return false;
  accounts[idx] = {
    ...accounts[idx],
    passwordHash: hash,
    updatedAt: new Date().toISOString(),
  };
  writeJsonList("customer_accounts.json", accounts);
  return true;
}

export async function updateCustomerAccountProfile(
  customerId: string,
  email: string | undefined,
  updates: {
    fullName?: string;
    phone?: string | null;
    preferredLanguage?: string;
    avatarUrl?: string | null;
  }
): Promise<CustomerAccountRecord | null> {
  if (await canUsePostgres()) {
    try {
      const account = await findCustomerAccountById(customerId, email);
      if (account && account.role === "CUSTOMER") {
        const userUpdates: {
          name?: string;
          phone?: string | null;
          preferredLanguage?: string;
          avatarUrl?: string | null;
        } = {};
        const customerUpdates: {
          phone?: string | null;
          preferredLanguage?: string;
          avatarUrl?: string | null;
        } = {};

        if (updates.fullName !== undefined) {
          userUpdates.name = updates.fullName;
        }
        if (updates.phone !== undefined) {
          userUpdates.phone = updates.phone;
          customerUpdates.phone = updates.phone;
        }
        if (updates.preferredLanguage !== undefined) {
          userUpdates.preferredLanguage = updates.preferredLanguage;
          customerUpdates.preferredLanguage = updates.preferredLanguage;
        }
        if (updates.avatarUrl !== undefined) {
          userUpdates.avatarUrl = updates.avatarUrl;
          customerUpdates.avatarUrl = updates.avatarUrl;
        }

        const updatedUser = await prisma.user.update({
          where: { id: account.id },
          data: userUpdates,
        });
        await prisma.customer.upsert({
          where: { userId: account.id },
          create: {
            userId: account.id,
            phone: updatedUser.phone,
            avatarUrl: updatedUser.avatarUrl,
            preferredLanguage: updatedUser.preferredLanguage,
            addresses: [],
          },
          update: customerUpdates,
        });

        const mapped = mapPrismaUserToAccount(updatedUser);
        upsertFallbackAccount(mapped);
        return mapped;
      }
    } catch (err) {
      if (!markPostgresUnavailable(err)) {
        throw err;
      }
    }
  }

  const accounts = readFallbackAccounts();
  const cleanEmail = normalizeEmail(email);
  const idx = accounts.findIndex(
    (item) =>
      item.id === customerId ||
      (cleanEmail && normalizeEmail(item.email) === cleanEmail)
  );
  if (idx === -1) return null;

  const updated: CustomerAccountRecord = {
    ...accounts[idx],
    name: updates.fullName ?? accounts[idx].name,
    phone: updates.phone !== undefined ? updates.phone : accounts[idx].phone,
    preferredLanguage:
      updates.preferredLanguage ?? accounts[idx].preferredLanguage,
    avatarUrl:
      updates.avatarUrl !== undefined ? updates.avatarUrl : accounts[idx].avatarUrl,
    updatedAt: new Date().toISOString(),
  };
  accounts[idx] = updated;
  writeJsonList("customer_accounts.json", accounts);
  return updated;
}

export async function updateCustomerEmailWithPassword(input: {
  customerId: string;
  currentEmail: string;
  newEmail: string;
  currentPassword: string;
  syncExternal?: () => Promise<{ ok: boolean; error?: string }>;
  verifyExternalPassword?: () => Promise<boolean>;
}): Promise<
  | { ok: true; account: CustomerAccountRecord }
  | { ok: false; status: number; error: string }
> {
  const currentNormalized = normalizeEmail(input.currentEmail);
  const nextEmail = sanitizeEmail(input.newEmail);

  if (!nextEmail) {
    return { ok: false, status: 400, error: "Please enter a valid new email address." };
  }
  if (nextEmail === currentNormalized) {
    return {
      ok: false,
      status: 400,
      error: "New email address must differ from your current email.",
    };
  }
  if (isProtectedAdminEmail(nextEmail)) {
    return {
      ok: false,
      status: 409,
      error: "An account with this email address already exists.",
    };
  }
  if (!input.currentPassword || typeof input.currentPassword !== "string") {
    return {
      ok: false,
      status: 400,
      error: "Current password is required to change your email address.",
    };
  }

  const account = await findCustomerAccountById(input.customerId, currentNormalized);
  if (!account) {
    return { ok: false, status: 404, error: "Customer account not found." };
  }

  let passwordValid = false;
  if (account.passwordHash) {
    passwordValid = await bcrypt.compare(input.currentPassword, account.passwordHash);
  }
  if (!passwordValid && input.verifyExternalPassword) {
    passwordValid = await input.verifyExternalPassword();
  }
  if (!passwordValid) {
    return {
      ok: false,
      status: 401,
      error: "Current password is incorrect. Email address was not changed.",
    };
  }

  const conflict = await findCustomerAccountByEmail(nextEmail);
  if (conflict && conflict.id !== account.id) {
    return {
      ok: false,
      status: 409,
      error: "An account with this email address already exists.",
    };
  }

  if (input.syncExternal) {
    const extResult = await input.syncExternal();
    if (!extResult.ok) {
      return {
        ok: false,
        status: 400,
        error: extResult.error || "Failed to update authentication email.",
      };
    }
  }

  const nextHash = account.passwordHash || (await bcrypt.hash(input.currentPassword, BCRYPT_ROUNDS));

  if (await canUsePostgres()) {
    try {
      const updatedUser = await prisma.user.update({
        where: { id: account.id },
        data: {
          email: nextEmail,
          passwordHash: nextHash,
        },
      });
      await prisma.customerLoginAttempt
        .deleteMany({ where: { email: currentNormalized } })
        .catch(() => undefined);

      const mapped = mapPrismaUserToAccount(updatedUser);
      upsertFallbackAccount(mapped);
      return { ok: true, account: mapped };
    } catch (err) {
      if ((err as { code?: string })?.code === "P2002") {
        return {
          ok: false,
          status: 409,
          error: "An account with this email address already exists.",
        };
      }
      if (!markPostgresUnavailable(err)) {
        throw err;
      }
    }
  }

  const accounts = readFallbackAccounts();
  const idx = accounts.findIndex((item) => item.id === account.id);
  const updatedRecord: CustomerAccountRecord = {
    ...account,
    email: nextEmail,
    passwordHash: nextHash,
    updatedAt: new Date().toISOString(),
  };
  if (idx >= 0) {
    accounts[idx] = updatedRecord;
  } else {
    accounts.unshift(updatedRecord);
  }
  writeJsonList("customer_accounts.json", accounts);
  return { ok: true, account: updatedRecord };
}

function buildLockoutStatus(
  failedAttempts: number,
  lockedUntilDate: Date | null,
  nowMs: number
): LockoutStatus {
  if (lockedUntilDate && lockedUntilDate.getTime() > nowMs) {
    const remainingMs = lockedUntilDate.getTime() - nowMs;
    return {
      locked: true,
      failedAttempts,
      attemptsRemaining: 0,
      lockedUntil: lockedUntilDate.toISOString(),
      remainingSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
    };
  }
  const boundedFailures = Math.min(MAX_CLIENT_LOGIN_ATTEMPTS, Math.max(0, failedAttempts));
  return {
    locked: false,
    failedAttempts: boundedFailures,
    attemptsRemaining: Math.max(0, MAX_CLIENT_LOGIN_ATTEMPTS - boundedFailures),
    lockedUntil: null,
    remainingSeconds: 0,
  };
}

function readFallbackLockouts(): StoredLockoutRecord[] {
  return readJsonList<StoredLockoutRecord>("customer_login_attempts.json");
}

function writeFallbackLockout(record: StoredLockoutRecord | null, email: string): void {
  const cleanEmail = normalizeEmail(email);
  const list = readFallbackLockouts();
  const filtered = list.filter((item) => normalizeEmail(item.email) !== cleanEmail);
  if (record) {
    filtered.push(record);
  }
  writeJsonList("customer_login_attempts.json", filtered);
}

/**
 * Checks whether a Client Panel account is currently locked out.
 * Never tracks or locks protected Admin or non-customer accounts.
 */
export async function checkCustomerLoginLockout(
  email: string
): Promise<LockoutStatus> {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail || isProtectedAdminEmail(cleanEmail)) {
    return buildLockoutStatus(0, null, Date.now());
  }

  return withEmailLock(cleanEmail, async () => {
    const now = new Date();
    const nowMs = now.getTime();

    if (await canUsePostgres()) {
      try {
        const result = await prisma.$transaction(async (tx) => {
          const user = await tx.user.findUnique({
            where: { email: cleanEmail },
            select: { role: true },
          });
          if (user && user.role !== "CUSTOMER") {
            return buildLockoutStatus(0, null, nowMs);
          }

          const attempt = await tx.customerLoginAttempt.findUnique({
            where: { email: cleanEmail },
          });
          if (!attempt) {
            return buildLockoutStatus(0, null, nowMs);
          }

          if (attempt.lockedUntil && attempt.lockedUntil.getTime() <= nowMs) {
            await tx.customerLoginAttempt.update({
              where: { email: cleanEmail },
              data: { failedAttempts: 0, lockedUntil: null },
            });
            if (user) {
              await tx.user.updateMany({
                where: { email: cleanEmail, role: "CUSTOMER" },
                data: { failedLoginAttempts: 0, lockedUntil: null },
              });
            }
            return buildLockoutStatus(0, null, nowMs);
          }

          return buildLockoutStatus(
            attempt.failedAttempts,
            attempt.lockedUntil,
            nowMs
          );
        });
        return result;
      } catch (err) {
        if (!markPostgresUnavailable(err)) {
          throw err;
        }
      }
    }

    const fallbackAccounts = readFallbackAccounts();
    const matchedAccount = fallbackAccounts.find(
      (item) => normalizeEmail(item.email) === cleanEmail
    );
    if (matchedAccount && matchedAccount.role !== "CUSTOMER") {
      return buildLockoutStatus(0, null, nowMs);
    }

    const records = readFallbackLockouts();
    const record = records.find((item) => normalizeEmail(item.email) === cleanEmail);
    if (!record) {
      return buildLockoutStatus(0, null, nowMs);
    }

    const lockedUntilDate = record.lockedUntil ? new Date(record.lockedUntil) : null;
    if (lockedUntilDate && lockedUntilDate.getTime() <= nowMs) {
      writeFallbackLockout(null, cleanEmail);
      return buildLockoutStatus(0, null, nowMs);
    }

    return buildLockoutStatus(record.failedAttempts, lockedUntilDate, nowMs);
  });
}

/**
 * Atomically records a failed Client Panel login attempt.
 * Locks the account for 30 minutes on the 3rd consecutive failure.
 * Concurrency-safe in both PostgreSQL (`SELECT ... FOR UPDATE`) and fallback mode.
 */
export async function recordFailedCustomerLogin(
  email: string
): Promise<LockoutStatus> {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail || isProtectedAdminEmail(cleanEmail)) {
    return buildLockoutStatus(0, null, Date.now());
  }

  return withEmailLock(cleanEmail, async () => {
    const now = new Date();
    const nowMs = now.getTime();

    if (await canUsePostgres()) {
      try {
        const status = await prisma.$transaction(async (tx) => {
          const user = await tx.user.findUnique({
            where: { email: cleanEmail },
            select: { role: true },
          });
          if (user && user.role !== "CUSTOMER") {
            return buildLockoutStatus(0, null, nowMs);
          }

          await tx.$executeRaw`
            INSERT INTO customer_login_attempts (email, failed_attempts, updated_at)
            VALUES (${cleanEmail}, 0, NOW())
            ON CONFLICT (email) DO NOTHING
          `;

          const rows = await tx.$queryRaw<
            Array<{
              failed_attempts: number;
              locked_until: Date | null;
            }>
          >`
            SELECT failed_attempts, locked_until
            FROM customer_login_attempts
            WHERE email = ${cleanEmail}
            FOR UPDATE
          `;

          const current = rows[0] ?? { failed_attempts: 0, locked_until: null };

          if (current.locked_until && current.locked_until.getTime() > nowMs) {
            return buildLockoutStatus(
              current.failed_attempts,
              current.locked_until,
              nowMs
            );
          }

          const baseAttempts =
            current.locked_until && current.locked_until.getTime() <= nowMs
              ? 0
              : current.failed_attempts;

          const nextAttempts = Math.min(
            MAX_CLIENT_LOGIN_ATTEMPTS,
            baseAttempts + 1
          );
          const nextLockedUntil =
            nextAttempts >= MAX_CLIENT_LOGIN_ATTEMPTS
              ? new Date(nowMs + CLIENT_LOGIN_LOCKOUT_MS)
              : null;

          await tx.customerLoginAttempt.update({
            where: { email: cleanEmail },
            data: {
              failedAttempts: nextAttempts,
              lockedUntil: nextLockedUntil,
              lastFailedAttemptAt: now,
            },
          });

          if (user) {
            await tx.user.updateMany({
              where: { email: cleanEmail, role: "CUSTOMER" },
              data: {
                failedLoginAttempts: nextAttempts,
                lockedUntil: nextLockedUntil,
                lastFailedLoginAt: now,
              },
            });
          }

          return buildLockoutStatus(nextAttempts, nextLockedUntil, nowMs);
        });
        return status;
      } catch (err) {
        if (!markPostgresUnavailable(err)) {
          throw err;
        }
      }
    }

    const matchedAccount = readFallbackAccounts().find(
      (item) => normalizeEmail(item.email) === cleanEmail
    );
    if (matchedAccount && matchedAccount.role !== "CUSTOMER") {
      return buildLockoutStatus(0, null, nowMs);
    }

    const existing = readFallbackLockouts().find(
      (item) => normalizeEmail(item.email) === cleanEmail
    );
    const existingLockDate = existing?.lockedUntil
      ? new Date(existing.lockedUntil)
      : null;

    if (existingLockDate && existingLockDate.getTime() > nowMs) {
      return buildLockoutStatus(
        existing?.failedAttempts ?? MAX_CLIENT_LOGIN_ATTEMPTS,
        existingLockDate,
        nowMs
      );
    }

    const baseAttempts =
      existingLockDate && existingLockDate.getTime() <= nowMs
        ? 0
        : existing?.failedAttempts ?? 0;
    const nextAttempts = Math.min(MAX_CLIENT_LOGIN_ATTEMPTS, baseAttempts + 1);
    const nextLockedUntil =
      nextAttempts >= MAX_CLIENT_LOGIN_ATTEMPTS
        ? new Date(nowMs + CLIENT_LOGIN_LOCKOUT_MS)
        : null;

    const updatedRecord: StoredLockoutRecord = {
      email: cleanEmail,
      failedAttempts: nextAttempts,
      lockedUntil: nextLockedUntil ? nextLockedUntil.toISOString() : null,
      lastFailedAttemptAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    writeFallbackLockout(updatedRecord, cleanEmail);

    return buildLockoutStatus(nextAttempts, nextLockedUntil, nowMs);
  });
}

export async function clearCustomerLoginFailures(email: string): Promise<void> {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail || isProtectedAdminEmail(cleanEmail)) return;

  await withEmailLock(cleanEmail, async () => {
    if (await canUsePostgres()) {
      try {
        await prisma.$transaction(async (tx) => {
          await tx.customerLoginAttempt.deleteMany({
            where: { email: cleanEmail },
          });
          await tx.user.updateMany({
            where: { email: cleanEmail, role: "CUSTOMER" },
            data: {
              failedLoginAttempts: 0,
              lockedUntil: null,
              lastFailedLoginAt: null,
            },
          });
        });
      } catch (err) {
        if (!markPostgresUnavailable(err)) {
          throw err;
        }
      }
    }

    writeFallbackLockout(null, cleanEmail);
  });
}
