import { beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";

const mocks = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-only-api-secret";
  return {
    userFindUnique: vi.fn(),
    userUpdateMany: vi.fn(),
    attemptFindUnique: vi.fn(),
    attemptUpdate: vi.fn(),
    attemptDeleteMany: vi.fn(),
    executeRaw: vi.fn(),
    queryRaw: vi.fn(),
    transaction: vi.fn(),
  };
});

vi.mock("../../shared/db/client", () => ({
  default: {
    user: {
      findUnique: mocks.userFindUnique,
      updateMany: mocks.userUpdateMany,
    },
    customerLoginAttempt: {
      findUnique: mocks.attemptFindUnique,
      update: mocks.attemptUpdate,
      deleteMany: mocks.attemptDeleteMany,
    },
    $executeRaw: mocks.executeRaw,
    $queryRaw: mocks.queryRaw,
    $transaction: mocks.transaction,
  },
}));

import { AuthService, CustomerAccountLockedError } from "./auth.service";

describe("Express API Customer 3-Attempt Lockout", () => {
  let state: { failed_attempts: number; locked_until: Date | null };

  beforeEach(() => {
    vi.clearAllMocks();
    state = { failed_attempts: 0, locked_until: null };

    mocks.transaction.mockImplementation(async (cb: (tx: any) => Promise<any>) => {
      const tx = {
        user: {
          updateMany: mocks.userUpdateMany.mockImplementation(async () => ({ count: 1 })),
        },
        customerLoginAttempt: {
          findUnique: mocks.attemptFindUnique.mockImplementation(async () =>
            state.failed_attempts > 0 || state.locked_until
              ? {
                  email: "client@example.com",
                  failedAttempts: state.failed_attempts,
                  lockedUntil: state.locked_until,
                }
              : null
          ),
          update: mocks.attemptUpdate.mockImplementation(async ({ data }: any) => {
            state.failed_attempts = data.failedAttempts;
            state.locked_until = data.lockedUntil;
            return state;
          }),
          deleteMany: mocks.attemptDeleteMany.mockImplementation(async () => {
            state = { failed_attempts: 0, locked_until: null };
            return { count: 1 };
          }),
        },
        $executeRaw: mocks.executeRaw.mockResolvedValue(1),
        $queryRaw: mocks.queryRaw.mockImplementation(async () => [{ ...state }]),
      };
      return cb(tx);
    });
  });

  it("locks customer account after 3 failed login attempts and unlocks on valid login after clearing", async () => {
    const hash = await bcrypt.hash("CorrectPass#9", 10);
    mocks.userFindUnique.mockResolvedValue({
      id: "user-1",
      email: "client@example.com",
      name: "Client",
      role: "CUSTOMER",
      isActive: true,
      passwordHash: hash,
    });

    await expect(
      AuthService.login({ email: "client@example.com", password: "bad" })
    ).rejects.toThrow("Invalid credentials");

    await expect(
      AuthService.login({ email: "client@example.com", password: "bad" })
    ).rejects.toThrow("Invalid credentials");

    await expect(
      AuthService.login({ email: "client@example.com", password: "bad" })
    ).rejects.toBeInstanceOf(CustomerAccountLockedError);

    // Even valid password fails while locked
    await expect(
      AuthService.login({ email: "client@example.com", password: "CorrectPass#9" })
    ).rejects.toBeInstanceOf(CustomerAccountLockedError);

    // Simulate 30m expiration -> valid login succeeds and resets attempts
    state.locked_until = new Date(Date.now() - 1000);
    const res = await AuthService.login({
      email: "client@example.com",
      password: "CorrectPass#9",
    });
    expect(res.token).toBeTruthy();
    expect(state.failed_attempts).toBe(0);
    expect(state.locked_until).toBeNull();
  });
});
