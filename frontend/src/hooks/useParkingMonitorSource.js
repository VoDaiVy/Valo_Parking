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

// Lifetime is one mounted desktop publisher, never a browser device identifier.
export function useParkingMonitorSource({
  floorId,
  active,
  streamRef,
  mode,
  autoScan,
  busyRef,
  onCommand,
}) {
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
    latest.current = { mode, autoScan, onCommand };
  }, [mode, autoScan, onCommand]);
  const lease = useRef(null);
  const delivered = useRef(null);
  useEffect(() => {
    lease.current = null;
    if (!floorId || !active) return;
    const publisherId = crypto.randomUUID();
    let disposed = false,
      pending = false;
    const beat = async () => {
      if (pending) return;
      pending = true;
      try {
        const running = streamRef.current
          ?.getVideoTracks()
          .some((track) => track.readyState === "live");
        const data = await parkingMonitorRequest("/sources/heartbeat", {
          floorId,
          sourceId: publisherId,
          cameraStatus: running ? "running" : "stopped",
          mode: latest.current.mode,
          autoScan: latest.current.autoScan,
          busy: busyRef.current,
        });
        if (disposed) return;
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
      } finally {
        pending = false;
      }
    };
    void beat();
    const timer = setInterval(() => void beat(), 5000);
    const resume = () => {
      if (document.visibilityState === "visible") void beat();
    };
    document.addEventListener("visibilitychange", resume);
    return () => {
      disposed = true;
      lease.current = null;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      void parkingMonitorRequest("/sources/release", {
        floorId,
        sourceId: publisherId,
      }).catch(() => {});
    };
  }, [floorId, active, streamRef, busyRef]);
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
  return useMemo(
    () => ({
      ...state,
      ready:
        state.ready &&
        state.floorId === floorId &&
        active &&
        mode === "monitor",
      owns,
    }),
    [state, floorId, active, mode, owns],
  );
}
