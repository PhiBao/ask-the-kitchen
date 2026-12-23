import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    WORKOS_CLIENT_ID: v.string(),
    PILOT_ENABLED: v.optional(v.string()),
    PILOT_OPERATOR_SUB: v.optional(v.string()),
    WORKER_URL: v.optional(v.string()),
    WORKER_SHARED_SECRET: v.optional(v.string()),
    APP_ORIGIN: v.optional(v.string()),
  },
});

export default app;
