import { OAuth2Client } from "google-auth-library";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import nodemailer from "nodemailer";
import { randomInt, randomBytes } from "node:crypto";
import { z } from "zod";
import prisma from "../../shared/db/client";

const JWT_SECRET = process.env.JWT_SECRET;
const EMAIL_USER = process.env.EMAIL_USER;
const EMAIL_PASS = process.env.EMAIL_PASS;

// Configure nodemailer
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: EMAIL_USER,
    pass: EMAIL_PASS,
  },
});

const MAX_CLIENT_LOGIN_ATTEMPTS = 3;
const CLIENT_LOCKOUT_MS = 30 * 60 * 1000;
const CLIENT_LOCKOUT_MESSAGE =
  "Your account has been temporarily locked due to multiple unsuccessful login attempts. Please try again after 30 minutes.";

export class CustomerAccountLockedError extends Error {
  lockedUntil: string;
  remainingSeconds: number;

  constructor(lockedUntil: Date, nowMs: number) {
    super(CLIENT_LOCKOUT_MESSAGE);
    this.name = "CustomerAccountLockedError";
    this.lockedUntil = lockedUntil.toISOString();
    this.remainingSeconds = Math.max(
      1,
      Math.ceil((lockedUntil.getTime() - nowMs) / 1000)
    );
  }
}

export class AuthService {
  static async signup(data: any) {
    const { email, password, name } = z.object({
      email: z.string().trim().toLowerCase().email(),
      password: z.string().min(8).max(72).refine(value => Buffer.byteLength(value, "utf8") <= 72, "Password is too long"),
      name: z.string().trim().min(2).max(100),
    }).parse(data);
    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) throw new Error("Email already registered");

    const passwordHash = await bcrypt.hash(password, 12);

    try {
      const user = await prisma.user.create({
        data: {
          email,
          passwordHash,
          name,
          role: "CUSTOMER",
          customer: { create: {} },
        },
      });

      return this.generateToken(user);
    } catch (error: any) {
      if (error?.code === "P2002" || String(error?.message).includes("Unique constraint failed")) {
        throw new Error("Email already registered");
      }
      throw error;
    }
  }

  static async google(data: unknown) {
    const { credential, nonce } = z.object({ credential: z.string().min(1).max(16384), nonce: z.string().min(16).max(256) }).parse(data);
    const audience = process.env.GOOGLE_CLIENT_ID;
    if (!audience) throw new Error("Google sign-in is not configured");
    const ticket = await new OAuth2Client(audience).verifyIdToken({ idToken: credential, audience });
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email || !payload.email_verified || payload.nonce !== nonce) throw new Error("Invalid credentials");
    const email = payload.email.toLowerCase();
    let user = await prisma.user.findUnique({ where: { googleSubject: payload.sub } });
    if (!user) {
      // Do not silently link an unverified password account by email.
      if (await prisma.user.findUnique({ where: { email } })) throw new Error("Email already registered");
      user = await prisma.user.create({ data: {
        email, googleSubject: payload.sub, name: payload.name || "Customer", role: "CUSTOMER",
        passwordHash: await bcrypt.hash(randomBytes(48).toString("base64url"), 12), customer: { create: {} },
      } });
    }
    if (!user.isActive || user.role !== "CUSTOMER") throw new Error("Invalid credentials");
    return this.generateToken(user);
  }

  static async login(data: any) {
    const { email, password } = z.object({
      email: z.string().trim().toLowerCase().email(),
      password: z.string().min(1).max(72).refine(value => Buffer.byteLength(value, "utf8") <= 72, "Password is too long"),
    }).parse(data);

    const protectedAdminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const user = await prisma.user.findUnique({ where: { email } });

    // Never allow or lock non-customer (ADMIN / SELLER) accounts on customer login.
    if (user && (!user.isActive || user.role !== "CUSTOMER")) {
      throw new Error("Invalid credentials");
    }

    const supportsLockoutTx =
      typeof (prisma as any).$transaction === "function" &&
      (!protectedAdminEmail || email !== protectedAdminEmail);

    if (supportsLockoutTx) {
      const nowMs = Date.now();
      const lockedUntil = await prisma.$transaction(async (tx: any) => {
        const attempt = await tx.customerLoginAttempt?.findUnique?.({ where: { email } });
        if (!attempt?.lockedUntil) return null;
        if (attempt.lockedUntil.getTime() > nowMs) {
          return attempt.lockedUntil as Date;
        }
        await tx.customerLoginAttempt.update({
          where: { email },
          data: { failedAttempts: 0, lockedUntil: null },
        });
        if (user) {
          await tx.user.updateMany({
            where: { email, role: "CUSTOMER" },
            data: { failedLoginAttempts: 0, lockedUntil: null },
          });
        }
        return null;
      });
      if (lockedUntil) {
        throw new CustomerAccountLockedError(lockedUntil, nowMs);
      }
    }

    if (!user) {
      if (supportsLockoutTx) {
        await this.recordFailedCustomerLogin(email, false);
      }
      throw new Error("Invalid credentials");
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      if (supportsLockoutTx) {
        await this.recordFailedCustomerLogin(email, true);
      }
      throw new Error("Invalid credentials");
    }

    if (supportsLockoutTx) {
      await prisma.$transaction(async (tx: any) => {
        await tx.customerLoginAttempt?.deleteMany?.({ where: { email } });
        await tx.user.updateMany({
          where: { email, role: "CUSTOMER" },
          data: { failedLoginAttempts: 0, lockedUntil: null, lastFailedLoginAt: null },
        });
      });
    }

    return this.generateToken(user);
  }

  private static async recordFailedCustomerLogin(email: string, hasCustomerUser: boolean) {
    const now = new Date();
    const nowMs = now.getTime();
    const lockedUntil = await prisma.$transaction(async (tx: any) => {
      await tx.$executeRaw`
        INSERT INTO customer_login_attempts (email, failed_attempts, updated_at)
        VALUES (${email}, 0, NOW())
        ON CONFLICT (email) DO NOTHING
      `;
      const rows = (await tx.$queryRaw`
        SELECT failed_attempts, locked_until
        FROM customer_login_attempts
        WHERE email = ${email}
        FOR UPDATE
      `) as Array<{ failed_attempts: number; locked_until: Date | null }>;
      const current = rows[0] ?? { failed_attempts: 0, locked_until: null };
      if (current.locked_until && current.locked_until.getTime() > nowMs) {
        return current.locked_until;
      }
      const base =
        current.locked_until && current.locked_until.getTime() <= nowMs
          ? 0
          : current.failed_attempts;
      const nextAttempts = Math.min(MAX_CLIENT_LOGIN_ATTEMPTS, base + 1);
      const nextLock =
        nextAttempts >= MAX_CLIENT_LOGIN_ATTEMPTS
          ? new Date(nowMs + CLIENT_LOCKOUT_MS)
          : null;

      await tx.customerLoginAttempt.update({
        where: { email },
        data: {
          failedAttempts: nextAttempts,
          lockedUntil: nextLock,
          lastFailedAttemptAt: now,
        },
      });
      if (hasCustomerUser) {
        await tx.user.updateMany({
          where: { email, role: "CUSTOMER" },
          data: {
            failedLoginAttempts: nextAttempts,
            lockedUntil: nextLock,
            lastFailedLoginAt: now,
          },
        });
      }
      return nextLock;
    });

    if (lockedUntil) {
      throw new CustomerAccountLockedError(lockedUntil, nowMs);
    }
  }

  static async backendLogin(data: any) {
    const { email, password } = data;
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive || user.role !== "ADMIN") {
      throw new Error("Invalid credentials or not an admin");
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      throw new Error("Invalid credentials");
    }

    // Generate OTP
    const otpCode = randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    await prisma.otp.create({
      data: {
        userId: user.id,
        code: otpCode,
        expiresAt,
      },
    });

    try {
      // Send OTP via email
      await transporter.sendMail({
        from: `"Gorkhacart" <${EMAIL_USER}>`,
        to: email,
        subject: "Backend Access OTP",
        text: `Your OTP for Gorkhacart backend access is: ${otpCode}. It expires in 10 minutes.`,
      });
    } catch (error) {
      console.error("Failed to send email. Ensure EMAIL_USER and EMAIL_PASS are correct.");
      // Just for local dev
      throw new Error("Email delivery unavailable");
    }

    return { message: "OTP sent to email", userId: user.id };
  }

  static async verifyOtp(data: any) {
    const { userId, code } = data;
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) {
      throw new Error("User not found");
    }

    const otp = await prisma.otp.findFirst({
      where: {
        userId,
        code,
        isUsed: false,
        expiresAt: { gt: new Date() },
      },
    });

    if (!otp) {
      throw new Error("Invalid or expired OTP");
    }

    await prisma.otp.update({
      where: { id: otp.id },
      data: { isUsed: true },
    });

    return this.generateToken(user);
  }

  private static async generateToken(user: any) {
    if (!JWT_SECRET) throw new Error("JWT_SECRET must be configured before authentication can be used.");
    const seller = user.role === "SELLER"
      ? await prisma.seller.findUnique({ where: { userId: user.id } })
      : null;
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role, sellerId: seller?.id },
      JWT_SECRET,
      { expiresIn: "7d" }
    );
    return {
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role.toLowerCase(),
        phone: user.phone ?? null,
        avatarUrl: user.avatarUrl ?? null,
        preferredLanguage: user.preferredLanguage ?? "en",
        sellerId: seller?.id,
      },
    };
  }
}
