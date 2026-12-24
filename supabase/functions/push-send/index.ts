import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  db: { schema: "app" },
  auth: { persistSession: false, autoRefreshToken: false },
});

webpush.setVapidDetails(
  Deno.env.get("VAPID_SUBJECT")!,
  Deno.env.get("VAPID_PUBLIC_KEY")!,
  Deno.env.get("VAPID_PRIVATE_KEY")!,
);

interface Alert {
  id: string;
  title: string;
  body: string;
  url: string | null;
}

function notification(alerts: Alert[]) {
  if (alerts.length > 1) {
    const hasMessage = alerts.some((alert) => alert.url?.startsWith("/mensagens/"));
    const allMessages = alerts.every((alert) => alert.url?.startsWith("/mensagens/"));
    return {
      title: `${alerts.length} avisos da Pllugo`,
      body: "Abra o app para ver as novidades.",
      url: allMessages ? "/mensagens" : hasMessage ? "/hoje" : "/pendencias",
    };
  }
  const { title, body, url } = alerts[0];
  const allowed = /^\/(?:mensagens\/comunicado|pendencias)\/[0-9a-f-]{36}$/i;
  return { title, body, url: url && (url === "/hoje" || allowed.test(url)) ? url : "/pendencias" };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const token = req.headers.get("x-pllugo-dispatch");
  if (!token || token.length !== 72) return new Response(null, { status: 401 });

  const { data, error } = await admin.rpc("claim_driver_push", { p_dispatch_token: token });
  if (error) return new Response(null, { status: error.code === "42501" ? 401 : 503 });

  let sent = 0;
  let failed = 0;
  for (const { driver_id, notifications } of (data ?? []) as { driver_id: string; notifications: Alert[] }[]) {
    const { data: subscriptions, error: subscriptionError } = await admin
      .from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("driver_id", driver_id);
    if (subscriptionError) {
      failed++;
      continue;
    }
    const payload = JSON.stringify(notification(notifications));
    const results = await Promise.all((subscriptions ?? []).map(async (sub) => {
      const endpoint = URL.parse(sub.endpoint);
      if (!endpoint || endpoint.protocol !== "https:" || endpoint.port || endpoint.username || endpoint.password ||
        !(endpoint.hostname === "fcm.googleapis.com" || endpoint.hostname === "updates.push.services.mozilla.com" ||
          endpoint.hostname === "web.push.apple.com" || endpoint.hostname.endsWith(".push.apple.com") ||
          endpoint.hostname.endsWith(".notify.windows.com"))) return false;
      try {
        await webpush.sendNotification(
          { endpoint: endpoint.href, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          { timeout: 5000, TTL: 300 },
        );
        return true;
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) {
          await admin.from("push_subscriptions").delete().eq("id", sub.id).eq("driver_id", driver_id);
        }
        return false;
      }
    }));
    if (results.some(Boolean)) {
      const { error: markError } = await admin.rpc("mark_alerts_delivered", {
        p_alert_ids: notifications.map((alert) => alert.id),
      });
      if (markError) failed++;
      else sent++;
    } else {
      failed++;
    }
  }
  return Response.json({ sent, failed });
});
