'use node';
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { extractMenu, type MenuModelInput } from "./model";

const TREG_BASE = "https://treg.to";

function normalizeAddress(value: string): string {
  return value
    .toLowerCase()
    .replace(/[.,#]/g, " ")
    .replace(/\b(street)\b/g, "st")
    .replace(/\b(avenue)\b/g, "ave")
    .replace(/\b(road)\b/g, "rd")
    .replace(/\b(northwest|north west)\b/g, "nw")
    .replace(/\b(southeast|south east)\b/g, "se")
    .replace(/\b(northeast|north east)\b/g, "ne")
    .replace(/\b(southwest|south west)\b/g, "sw")
    .replace(/\s+/g, " ")
    .trim();
}

/** Loose but strict-enough branch identity check: street number + core street tokens must appear. */
export function addressTokensMatch(registered: string, candidate: string): boolean {
  const reg = normalizeAddress(registered);
  const cand = normalizeAddress(candidate);
  if (!reg || !cand) return false;
  const stop = new Set(["st", "ave", "rd", "nw", "ne", "sw", "se", "n", "s", "e", "w", "the", "of", "and"]);
  const tokens = reg.split(" ").filter((t) => t.length >= 2 && !stop.has(t));
  if (tokens.length < 2) return false;
  return tokens.every((t) => cand.includes(t));
}

type PlaceItem = {
  name?: string;
  address?: string;
  phone?: string;
  permanentlyClosed?: boolean;
  placeId?: string;
};

export function pickMatchingPlace(items: PlaceItem[], registeredAddress: string) {
  for (const item of items) {
    if (!item || typeof item.address !== "string") continue;
    if (item.permanentlyClosed === true) continue;
    if (addressTokensMatch(registeredAddress, item.address)) return item;
  }
  return null;
}

async function lookupBranch(branch: { name: string; address: string }) {
  const token = process.env.TREG_API_KEY;
  if (!token) throw new Error("lookupUnavailable");
  const res = await fetch(`${TREG_BASE}/call/anyapi.google.serp.maps.place`, {
    method: "POST",
    headers: {
      "X-Treg-Token": token,
      "X-Treg-Route-Max-Cost": "0.006",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query: branch.name, location: branch.address, language: "en" }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error("lookupUnavailable");
  const json: any = await res.json();
  const items: PlaceItem[] =
    json?.output?.data?.items ?? json?.output?.items ?? json?.data?.items ?? json?.items ?? [];
  return { matched: pickMatchingPlace(items, branch.address) };
}

async function scrapeMenu(url: string): Promise<string> {
  const key = process.env.FIRECRAWL_API_KEY;
  if (!key) throw new Error("scrapeUnavailable");
  const res = await fetch("https://api.firecrawl.dev/v2/scrape", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error("scrapeUnavailable");
  const json: any = await res.json();
  const markdown: string = typeof json?.data?.markdown === "string" ? json.data.markdown : "";
  if (markdown.length < 40) throw new Error("menuUnreadable");
  return markdown.slice(0, 12_000);
}

export const runMenu = internalAction({
  args: {
    checkId: v.id("checks"),
    revision: v.number(),
    imageDataUrl: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; code?: string }> => {
    const info: any = await ctx.runQuery(internal.menus.loadForProvider, { id: args.checkId });
    if (!info) return { ok: false, code: "notFound" };
    if (info.revision !== args.revision) return { ok: false, code: "stale" };

    let matched: PlaceItem | null = null;
    const isRehearsal = info.branch.rehearsal === true;
    if (!isRehearsal) {
      try {
        const result = await lookupBranch(info.branch);
        matched = result.matched;
      } catch {
        return { ok: false, code: "lookupUnavailable" };
      }
      if (!matched) {
        await ctx.runMutation(internal.menus.commitMatch, {
          id: args.checkId,
          revision: args.revision,
          status: "mismatch",
        });
        return { ok: false, code: "branchMismatch" };
      }
    }

    let modelInput: MenuModelInput;
    try {
      if (info.sourceKind === "photo") {
        if (!args.imageDataUrl) return { ok: false, code: "invalidImage" };
        modelInput = { kind: "image", dataUrl: args.imageDataUrl };
      } else {
        if (!info.branch.menuUrl) return { ok: false, code: "menuUnreadable" };
        const markdown = await scrapeMenu(info.branch.menuUrl);
        modelInput = { kind: "text", text: markdown };
      }
    } catch (err) {
      const code = err instanceof Error && err.message === "menuUnreadable" ? "menuUnreadable" : "scrapeUnavailable";
      return { ok: false, code };
    }

    let extracted: { complete: boolean; items: any[] };
    try {
      extracted = await extractMenu(modelInput);
    } catch (err) {
      const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      const safe = raw.replace(/[A-Za-z0-9_-]{24,}/g, "<redacted>").slice(0, 260);
      console.error(`extractMenu failed (keyPresent=${Boolean(process.env.TOKENFACTORY_API_KEY)}): ${safe}`);
      return { ok: false, code: "modelUnavailable" };
    }
    if (!extracted.complete || extracted.items.length === 0) {
      return { ok: false, code: "menuUnreadable" };
    }
    await ctx.runMutation(internal.menus.commitMenu, {
      id: args.checkId,
      revision: args.revision,
      menu: extracted.items,
      branchMatchStatus: isRehearsal ? "rehearsal" : "matched",
      placeName: matched?.name ?? null,
    });
    return { ok: true };
  },
});


export const runPreview = internalAction({
  args: { url: v.string() },
  handler: async (_ctx, args): Promise<{ ok: boolean; code?: string; items?: any[] }> => {
    if (!/^https:\/\//.test(args.url)) return { ok: false, code: "invalidUrl" };
    let markdown: string;
    try {
      markdown = await scrapeMenu(args.url);
    } catch (err) {
      const code = err instanceof Error && err.message === "menuUnreadable" ? "menuUnreadable" : "scrapeUnavailable";
      return { ok: false, code };
    }
    let extracted: { complete: boolean; items: any[] };
    try {
      extracted = await extractMenu({ kind: "text", text: markdown });
    } catch (err) {
      const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      const safe = raw.replace(/[A-Za-z0-9_-]{24,}/g, "<redacted>").slice(0, 260);
      console.error(`extractMenu(guest) failed (keyPresent=${Boolean(process.env.TOKENFACTORY_API_KEY)}): ${safe}`);
      return { ok: false, code: "modelUnavailable" };
    }
    if (!extracted.complete || extracted.items.length === 0) return { ok: false, code: "menuUnreadable" };
    const items = extracted.items.slice(0, 10).map((it: any) => ({
      id: Number(it.id),
      label: String(it.label ?? ""),
      snippet: String(it.snippet ?? ""),
      hints: Array.isArray(it.hints) ? it.hints.map((h: any) => String(h)) : [],
    }));
    return { ok: true, items };
  },
});
