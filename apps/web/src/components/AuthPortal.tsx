"use client";

import { useEffect, useRef } from "react";
import { useAuthStore } from "@/store/authStore";
import { AuthExperience } from "@/components/auth/AuthExperience";

export function AuthPortal() {
  const { isAuthPortalOpen, toggleAuthPortal } = useAuthStore();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (isAuthPortalOpen) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [isAuthPortalOpen]);

  return (
    <dialog
      ref={dialog}
      onCancel={() => toggleAuthPortal(false)}
      onClose={() => toggleAuthPortal(false)}
      aria-label="Customer sign in"
      className="fixed inset-0 m-0 h-svh w-screen max-w-none max-h-none overflow-y-auto overflow-x-clip border-0 bg-transparent p-0 backdrop:bg-transparent"
    >
      {isAuthPortalOpen && (
        <AuthExperience
          initialMode="login"
          onSuccess={() => toggleAuthPortal(false)}
          onClose={() => toggleAuthPortal(false)}
        />
      )}
    </dialog>
  );
}
