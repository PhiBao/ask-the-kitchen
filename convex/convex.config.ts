import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    WORKOS_CLIENT_ID: v.string(),
    PILOT_ENABLED: v.optional(v.string()),
    PILOT_OPERATOR_SUB: v.optional(v.string()),
  },
});

export default app;
