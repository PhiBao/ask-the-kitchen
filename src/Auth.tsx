import { useAuth } from "@workos-inc/authkit-react";

export function SignInButton({ label = "Sign in" }: { label?: string }) {
  const { signIn } = useAuth();
  return (
    <button type="button" className="btn-primary" onClick={() => void signIn()}>
      {label}
    </button>
  );
}

export function SignOutButton() {
  const { signOut } = useAuth();
  return (
    <button type="button" className="btn-link" onClick={() => void signOut()}>
      Sign out
    </button>
  );
}
