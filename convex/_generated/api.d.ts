/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as budget from "../budget.js";
import type * as checks from "../checks.js";
import type * as cleanup from "../cleanup.js";
import type * as crons from "../crons.js";
import type * as dispatch from "../dispatch.js";
import type * as evidence from "../evidence.js";
import type * as health from "../health.js";
import type * as household from "../household.js";
import type * as http from "../http.js";
import type * as jobs from "../jobs.js";
import type * as menus from "../menus.js";
import type * as model from "../model.js";
import type * as passes from "../passes.js";
import type * as pilot from "../pilot.js";
import type * as proof from "../proof.js";
import type * as providers from "../providers.js";
import type * as signature from "../signature.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  budget: typeof budget;
  checks: typeof checks;
  cleanup: typeof cleanup;
  crons: typeof crons;
  dispatch: typeof dispatch;
  evidence: typeof evidence;
  health: typeof health;
  household: typeof household;
  http: typeof http;
  jobs: typeof jobs;
  menus: typeof menus;
  model: typeof model;
  passes: typeof passes;
  pilot: typeof pilot;
  proof: typeof proof;
  providers: typeof providers;
  signature: typeof signature;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
