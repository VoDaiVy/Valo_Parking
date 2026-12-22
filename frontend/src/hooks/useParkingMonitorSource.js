import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parkingMonitorRequest } from "../services/parkingMonitorService";

// Parent polling changes callback identity every five seconds. It must not
// restart an eight-second scan timer, otherwise auto-scan never gets a turn.
export function useParkingMonitorAutoScan(enabled, onScan) {
  const latestScan = useRef(onScan);
  useEffect(() => {
    latestScan.current = onScan;
  }, [onScan]);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => latestScan.current(), 8000);
    return () => clearInterval(timer);
  }, [enabled]);
}

function getTabPublisherId() {
  try {
    const key = "valo_monitor_publisher_id";
    let existing = window.sessionStorage?.getItem(key);
    if (!existing || !/^[a-zA-Z0-9_-]{8,100}$/.test(existing)) {
      existing = crypto.randomUUID();
      window.sessionStorage?.setItem(key, existing);
    }
    return existing;
  } catch {
    return crypto.randomUUID();
  }
}

// Lifetime is one mounted desktop publisher tab, stable across refreshes.
export function useParkingMonitorSource({
  floorId,
  active,
  streamRef,
  mode,
  autoScan,
  busyRef,
  cameraLabel = "",
  socket = null,
  capturePreview,
  onCommand,
}) {
  const [publisherId] = useState(() => getTabPublisherId());
  const publisherIdRef = useRef(publisherId);
  const [state, setState] = useState({
    floorId: null,
    sourceId: null,
    ready: false,
    error: "",
    disabled: false,
  });
  const [command, setCommand] = useState(null);
  const latest = useRef(null);
  useEffect(() => {
    latest.current = { mode, autoScan, cameraLabel, capturePreview, onCommand };
  }, [mode, autoScan, cameraLabel, capturePreview, onCommand]);
  const lease = useRef(null);
  const delivered = useRef(null);
  const beatRef = useRef(null);

  useEffect(() => {
    lease.current = null;
    if (!floorId || !active) {
      beatRef.current = null;
      return;
    }
    const publisherId = publisherIdRef.current;
    let disposed = false,
      pending = false;
    const beat = async (forceClaim = false) => {
      if (pending && !forceClaim) return { ok: Boolean(lease.current), disabled: false, sourceId: publisherId };
      pending = true;
      try {
        const running = streamRef.current
          ?.getVideoTracks()
          .some((track) => track.readyState === "live");
        const activeTrackLabel = running
          ? (streamRef.current?.getVideoTracks()?.[0]?.label || latest.current?.cameraLabel || "")
          : (latest.current?.cameraLabel || "");
        const previewImage =
          running && !busyRef.current && typeof latest.current?.capturePreview === "function"
            ? latest.current.capturePreview()
            : null;
        const data = await parkingMonitorRequest("/sources/heartbeat", {
          floorId,
          sourceId: publisherId,
          cameraStatus: running ? "running" : "stopped",
          cameraLabel: activeTrackLabel,
          mode: latest.current.mode,
          autoScan: latest.current.autoScan,
          busy: busyRef.current,
          ...(forceClaim ? { forceClaim: true } : {}),
          ...(previewImage ? { previewImage } : {}),
        });
        if (disposed) return { ok: false, disabled: false, sourceId: publisherId };
        lease.current = running && data.mode === "monitor" ? floorId : null;
        setState((previous) =>
          previous.floorId === floorId &&
          previous.sourceId === publisherId &&
          previous.ready === Boolean(lease.current) &&
          !previous.error &&
          !previous.disabled
            ? previous
            : {
                floorId,
                sourceId: publisherId,
                ready: Boolean(lease.current),
                error: "",
                disabled: false,
              },
        );
        if (data.command) setCommand(data.command);
        return { ok: Boolean(lease.current), disabled: false, sourceId: publisherId };
      } catch (error) {
        lease.current = null;
        if (!disposed)
          setState({
            floorId,
            sourceId: publisherId,
            ready: error.status === 503,
            disabled: error.status === 503,
            error: error.status === 503 ? "" : error.message,
          });
        return { ok: error.status === 503, disabled: error.status === 503, sourceId: publisherId };
      } finally {
        pending = false;
      }
    };
    beatRef.current = beat;
    void beat(false);
    const timer = setInterval(() => void beat(false), 5000);
    const resume = () => {
      if (document.visibilityState === "visible") void beat(false);
    };
    const onRemoteScanRequested = (evt) => {
      if (!evt || String(evt.floorId) !== String(floorId)) return;
      if (evt.sourceId && evt.sourceId !== publisherId) return;
      void beat(false);
    };
    document.addEventListener("visibilitychange", resume);
    socket?.on("parking-monitor:scan_requested", onRemoteScanRequested);
    return () => {
      disposed = true;
      beatRef.current = null;
      lease.current = null;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      socket?.off("parking-monitor:scan_requested", onRemoteScanRequested);
      void parkingMonitorRequest("/sources/release", {
        floorId,
        sourceId: publisherId,
      }).catch(() => {});
    };
  }, [floorId, active, streamRef, busyRef, socket]);
  useEffect(() => {
    if (!command) return;
    const deliver = () => {
      if (
        !active ||
        String(command.floorId) !== String(floorId) ||
        new Date(command.expiresAt) <= new Date()
      ) {
        setCommand(null);
        return;
      }
      if (delivered.current === command.requestId) return;
      if (
        state.ready &&
        lease.current === floorId &&
        !busyRef.current &&
        latest.current.onCommand(command) !== false
      ) {
        delivered.current = command.requestId;
        setCommand(null);
      }
    };
    const immediate = setTimeout(deliver, 0);
    const timer = setInterval(deliver, 500);
    return () => {
      clearTimeout(immediate);
      clearInterval(timer);
    };
  }, [command, state.ready, floorId, active, busyRef]);
  const owns = useCallback(() => lease.current === floorId, [floorId]);
  const syncStream = useCallback(() => beatRef.current?.(false) ?? Promise.resolve({ ok: false }), []);
  const takeOver = useCallback(() => beatRef.current?.(true) ?? Promise.resolve({ ok: false }), []);
  return useMemo(
    () => ({
      ...state,
      ready:
        state.ready &&
        state.floorId === floorId &&
        active &&
        mode === "monitor",
      owns,
      syncStream,
      takeOver,
    }),
    [state, floorId, active, mode, owns, syncStream, takeOver],
  );
}
