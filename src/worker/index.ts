import { addMissingAddresses } from "./addresses";
import { createApp } from "./app";
import { sendReminders } from "./emails";

const app = createApp();

export default {
  fetch: app.fetch,
  // Hourly cron (wrangler.jsonc): lock reminders, and addresses Cloudflare does not know yet.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(sendReminders(env, controller.scheduledTime));
    ctx.waitUntil(addMissingAddresses(env, controller.scheduledTime));
  },
} satisfies ExportedHandler<Env>;
