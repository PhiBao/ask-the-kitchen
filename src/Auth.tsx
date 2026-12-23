import { useAuth } from "@workos-inc/authkit-react";

export function SignInButton({ label = "Sign in", variant = "primary" }: { label?: string; variant?: "primary" | "quiet" }) {
  const { signIn } = useAuth();
  return (
    <button
      type="button"
      className={variant === "quiet" ? "btn-signout" : "btn-primary"}
      onClick={() => void signIn()}
    >
      {label}
    </button>
  );
}

export function SignOutButton() {
  const { signOut } = useAuth();
  return (
    <button type="button" className="btn-signout" onClick={() => void signOut()}>
      Sign out
    </button>
  );
}
