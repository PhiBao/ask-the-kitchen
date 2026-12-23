import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

export type Ctx = QueryCtx | MutationCtx;

export async function requireSubject(ctx: Ctx): Promise<string> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("unauthenticated");
  return identity.subject;
}

export async function homeForSubject(ctx: Ctx, sub: string) {
  const membership = await ctx.db
    .query("members")
    .withIndex("by_sub", (q) => q.eq("sub", sub))
    .first();
  if (!membership) return null;
  const home = await ctx.db.get("homes", membership.home);
  return home ? { home, membership } : null;
}

export async function requireMembership(ctx: Ctx, homeId: Id<"homes">) {
  const sub = await requireSubject(ctx);
  const membership = await ctx.db
    .query("members")
    .withIndex("by_home_sub", (q) => q.eq("home", homeId).eq("sub", sub))
    .first();
  if (!membership) throw new Error("forbidden");
  const home = await ctx.db.get("homes", homeId);
  if (!home) throw new Error("notFound");
  return { sub, home, membership };
}

export async function requireOwner(ctx: Ctx, homeId: Id<"homes">) {
  const result = await requireMembership(ctx, homeId);
  if (result.membership.role !== "owner") throw new Error("forbidden");
  return result;
}

export function randomToken(bytes = 16): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let bin = "";
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
