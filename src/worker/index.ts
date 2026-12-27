import { createApp } from "./app";
import { sendReminders } from "./emails";

const app = createApp();

export default {
  fetch: app.fetch,
  // Hourly cron (wrangler.jsonc): lock reminders.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(sendReminders(env, controller.scheduledTime));
  },
} satisfies ExportedHandler<Env>;
