import { AuthExperience } from "@/components/auth/AuthExperience";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const initialError = error
    ? "Sign-in could not be completed. Please try again with your email and password."
    : "";

  return <AuthExperience initialMode="login" initialError={initialError} />;
}
