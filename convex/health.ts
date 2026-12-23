import { query } from "./_generated/server";

export const get = query({
  args: {},
  handler: async () => ({ stage: "shell-live", ok: true }),
});
