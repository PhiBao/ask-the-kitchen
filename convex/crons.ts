import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("retention sweep", { minutes: 5 }, internal.cleanup.sweep, {});

export default crons;
