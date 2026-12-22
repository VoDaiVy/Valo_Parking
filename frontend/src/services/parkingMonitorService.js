import { apiFetch } from "./api";
export function createMonitorRefreshQueue() {
  let running = false;
  let queued = null;
  async function run(job) {
    if (running) {
      queued = job;
      return;
    }
    running = true;
    try {
      await job();
    } finally {
      running = false;
      const next = queued;
      queued = null;
      if (next)
        queueMicrotask(() => {
          void run(next);
        });
    }
  }
  return run;
}
export async function parkingMonitorRequest(path = "", payload) {
  const response = await apiFetch("/staff/parking-monitor" + path, {
    method: payload === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization:
        "Bearer " +
        (localStorage.getItem("accessToken") ||
          localStorage.getItem("token") ||
          ""),
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  if (!response.ok || !response.data?.success)
    throw Object.assign(
      new Error(response.data?.message || "Parking monitor is unavailable."),
      { status: response.status },
    );
  return response.data.data;
}
