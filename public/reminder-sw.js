self.addEventListener("push", (event) => {
  const reminder = event.data?.json();
  event.waitUntil(
    self.registration.showNotification(reminder?.title || "Log365", {
      body: reminder?.body || "일정 알림",
      tag: reminder?.tag,
      icon: "/diary-home.png",
      data: { day: reminder?.day, group: reminder?.group },
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { day, group } = event.notification.data ?? {};
  const params = new URLSearchParams();
  if (/^\d{4}-\d\d-\d\d$/.test(day)) params.set("day", day);
  if (/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(group)) {
    params.set("view", "friends");
    params.set("group", group);
    params.set("diary", "1");
  }
  const path = params.size ? "/?" + params : "/";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        const opened = await client.navigate(path);
        if (opened) return opened.focus();
      }
      return self.clients.openWindow(path);
    })(),
  );
});
