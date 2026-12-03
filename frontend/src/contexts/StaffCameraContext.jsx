import { createContext, useContext, useRef, useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { apiFetch } from '../services/api';
import { useSocket } from '../hooks/useSocket';
import { useQrScannerListener } from '../hooks/useQrScannerListener';
import { getStoredUser } from '../services/authStorage';
import { captureVideoLaneBase64 } from '../utils/cameraLaneCapture';

const StaffCameraContext = createContext(null);

export function StaffCameraProvider({ children }) {
  const socket = useSocket();
  const [isBackgroundStreaming, setIsBackgroundStreaming] = useState(false);
  const [hasLiveCameras, setHasLiveCameras] = useState(false);

  const streamsRef = useRef({ entry: null, exit: null });
  const configRef = useRef(null);
  const rolesRef = useRef({ leftRole: 'ENTRY', rightRole: 'EXIT' });
  const devicesRef = useRef({ entryDeviceId: null, exitDeviceId: null });
  const bgActiveRef = useRef(false);
  const foregroundToggleRef = useRef(null);
  const foregroundCaptureRef = useRef(null);
  const gm65RoutingRef = useRef(false);

  const bgEntryVideoRef = useRef(null);
  const bgExitVideoRef = useRef(null);
  const bgEntryCanvasRef = useRef(null);
  const bgExitCanvasRef = useRef(null);

  const isStreamLive = (stream) =>
    Boolean(stream && stream.getVideoTracks?.().some((t) => t.readyState === 'live'));

  const emitHeartbeat = useCallback(() => {
    if (!socket) return;
    const user = getStoredUser();
    const role = String(user?.role || '').toLowerCase();
    const userId = user?._id || user?.id;
    if (!userId || !['staff', 'admin'].includes(role)) return;
    socket.emit('staff:camera_heartbeat', { userId, role });
  }, [socket]);

  const registerGateMeta = useCallback(({ entryDeviceId, exitDeviceId, cameraConfig, leftRole, rightRole, onForegroundToggle, onCaptureFrames }) => {
    if (entryDeviceId !== undefined) devicesRef.current.entryDeviceId = entryDeviceId;
    if (exitDeviceId !== undefined) devicesRef.current.exitDeviceId = exitDeviceId;
    if (cameraConfig !== undefined) configRef.current = cameraConfig;
    if (leftRole || rightRole) {
      rolesRef.current = { leftRole: leftRole || 'ENTRY', rightRole: rightRole || 'EXIT' };
    }
    if (onForegroundToggle !== undefined) {
      foregroundToggleRef.current = onForegroundToggle;
    }
    if (onCaptureFrames !== undefined) {
      foregroundCaptureRef.current = onCaptureFrames;
    }
  }, []);

  const handoffToBackground = useCallback(({ entryStream, exitStream, cameraConfig, leftRole, rightRole }) => {
    foregroundToggleRef.current = null;
    foregroundCaptureRef.current = null;
    const liveEntry = isStreamLive(entryStream) ? entryStream : null;
    const liveExit = isStreamLive(exitStream) ? exitStream : null;
    streamsRef.current = { entry: liveEntry, exit: liveExit };
    configRef.current = cameraConfig || null;
    rolesRef.current = { leftRole: leftRole || 'ENTRY', rightRole: rightRole || 'EXIT' };

    const anyLive = Boolean(liveEntry || liveExit);
    bgActiveRef.current = anyLive;
    setIsBackgroundStreaming(anyLive);
    setHasLiveCameras(anyLive);

    if (anyLive) {
      setTimeout(() => {
        if (bgEntryVideoRef.current && liveEntry) {
          bgEntryVideoRef.current.srcObject = liveEntry;
          bgEntryVideoRef.current.play().catch(() => {});
        }
        if (bgExitVideoRef.current && liveExit) {
          bgExitVideoRef.current.srcObject = liveExit;
          bgExitVideoRef.current.play().catch(() => {});
        }
      }, 0);
      emitHeartbeat();
    }
  }, [emitHeartbeat]);

  const claimFromBackground = useCallback(() => {
    bgActiveRef.current = false;
    setIsBackgroundStreaming(false);
    const { entry, exit } = streamsRef.current;
    return {
      entryStream: isStreamLive(entry) ? entry : null,
      exitStream: isStreamLive(exit) ? exit : null,
    };
  }, []);

  const markForegroundActive = useCallback((active) => {
    setHasLiveCameras(Boolean(active));
    if (active) {
      emitHeartbeat();
    }
  }, [emitHeartbeat]);

  const stopAllCameras = useCallback(() => {
    bgActiveRef.current = false;
    setIsBackgroundStreaming(false);
    setHasLiveCameras(false);
    const { entry, exit } = streamsRef.current;
    [entry, exit].forEach((s) => {
      s?.getTracks?.().forEach((t) => t.stop());
    });
    streamsRef.current = { entry: null, exit: null };
    if (socket) {
      socket.emit('staff:camera_stopped');
    }
  }, [socket]);

  const startBackgroundCameras = useCallback(async () => {
    if (foregroundToggleRef.current) {
      await foregroundToggleRef.current(true);
      return;
    }
    const acquireStream = async (deviceId) => {
      const target = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } };
      try {
        return await navigator.mediaDevices.getUserMedia({ video: { ...target, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      } catch {
        return navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { ideal: deviceId } } : true, audio: false });
      }
    };
    try {
      const { entryDeviceId, exitDeviceId } = devicesRef.current;
      const entryStream = await acquireStream(entryDeviceId);
      const exitStream = (exitDeviceId && exitDeviceId !== entryDeviceId)
        ? await acquireStream(exitDeviceId).catch(() => entryStream)
        : entryStream;
      handoffToBackground({
        entryStream,
        exitStream,
        cameraConfig: configRef.current,
        leftRole: rolesRef.current.leftRole,
        rightRole: rolesRef.current.rightRole,
      });
    } catch (err) {
      console.warn('Unable to restart gate cameras from header toggle:', err);
    }
  }, [handoffToBackground]);

  const toggleGateCameras = useCallback(async () => {
    if (hasLiveCameras) {
      if (foregroundToggleRef.current) {
        await foregroundToggleRef.current(false);
      } else {
        stopAllCameras();
      }
    } else {
      await startBackgroundCameras();
    }
  }, [hasLiveCameras, stopAllCameras, startBackgroundCameras]);

  const captureBothGateFrames = useCallback(() => {
    if (foregroundCaptureRef.current) {
      return foregroundCaptureRef.current();
    }
    const entryFrame = (bgEntryVideoRef.current && bgEntryVideoRef.current.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
      ? captureVideoLaneBase64(bgEntryVideoRef.current, bgEntryCanvasRef.current, 'entry', configRef.current)
      : null;
    const exitFrame = (bgExitVideoRef.current && bgExitVideoRef.current.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
      ? captureVideoLaneBase64(bgExitVideoRef.current, bgExitCanvasRef.current, 'exit', configRef.current)
      : null;
    return { ENTRY_1: entryFrame, EXIT_1: exitFrame };
  }, []);

  const handleSharedGm65Scan = useCallback(async (qrPayload) => {
    const user = getStoredUser();
    const role = String(user?.role || '').toLowerCase();
    if (!['staff', 'admin'].includes(role) || gm65RoutingRef.current) return;

    gm65RoutingRef.current = true;
    const toastId = toast.loading('Routing GM65 QR scan...');
    try {
      const frames = captureBothGateFrames();
      const res = await apiFetch('/iot/gm65-smart-route', {
        method: 'POST',
        body: JSON.stringify({ qrPayload, frames }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.message || 'Invalid Valo Parking QR code.', { id: toastId });
        return;
      }
      const gateLabel = data.targetGate === 'EXIT_1' ? 'Right Gate (EXIT_1)' : 'Left Gate (ENTRY_1)';
      const actionLabel = data.direction === 'CHECK_OUT' ? 'Check-Out' : 'Check-In';
      toast.success(`GM65 → ${actionLabel} at ${gateLabel}${data.licensePlate ? ` (${data.licensePlate})` : ''}`, { id: toastId });
    } catch (err) {
      toast.error(err?.message || 'Unable to route GM65 QR scan.', { id: toastId });
    } finally {
      gm65RoutingRef.current = false;
    }
  }, [captureBothGateFrames]);

  const storedRole = String(getStoredUser()?.role || '').toLowerCase();
  useQrScannerListener(handleSharedGm65Scan, ['staff', 'admin'].includes(storedRole));

  // Keep heartbeat alive while cameras are active (either in GateControl or background)
  useEffect(() => {
    if (!socket || !hasLiveCameras) return undefined;
    emitHeartbeat();
    const hbInterval = setInterval(emitHeartbeat, 4000);
    return () => clearInterval(hbInterval);
  }, [socket, hasLiveCameras, emitHeartbeat]);

  // Background frame streaming when Staff navigates away from Gate Control
  useEffect(() => {
    if (!socket || !isBackgroundStreaming) return undefined;
    const interval = setInterval(() => {
      if (!bgActiveRef.current) return;
      const { leftRole, rightRole } = rolesRef.current;

      const entryVideo = bgEntryVideoRef.current;
      const entryCanvas = bgEntryCanvasRef.current;
      if (entryVideo && entryVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const frame = captureVideoLaneBase64(entryVideo, entryCanvas, 'entry', configRef.current);
        if (frame) {
          socket.emit('gate:stream_frame', {
            lane: 'entry',
            gate: 'ENTRY_1',
            role: leftRole,
            frameBase64: frame,
          });
        }
      }

      const exitVideo = bgExitVideoRef.current;
      const exitCanvas = bgExitCanvasRef.current;
      if (exitVideo && exitVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const frame = captureVideoLaneBase64(exitVideo, exitCanvas, 'exit', configRef.current);
        if (frame) {
          socket.emit('gate:stream_frame', {
            lane: 'exit',
            gate: 'EXIT_1',
            role: rightRole,
            frameBase64: frame,
          });
        }
      }
    }, 400);

    return () => clearInterval(interval);
  }, [socket, isBackgroundStreaming]);

  return (
    <StaffCameraContext.Provider
      value={{
        isBackgroundStreaming,
        hasLiveCameras,
        registerGateMeta,
        handoffToBackground,
        claimFromBackground,
        markForegroundActive,
        stopAllCameras,
        toggleGateCameras,
        emitHeartbeat,
      }}
    >
      {children}
      {isBackgroundStreaming && (
        <div
          aria-hidden="true"
          style={{ position: 'fixed', width: 1, height: 1, opacity: 0, pointerEvents: 'none', overflow: 'hidden', left: -9999 }}
        >
          <video ref={bgEntryVideoRef} muted playsInline autoPlay />
          <video ref={bgExitVideoRef} muted playsInline autoPlay />
          <canvas ref={bgEntryCanvasRef} />
          <canvas ref={bgExitCanvasRef} />
        </div>
      )}
    </StaffCameraContext.Provider>
  );
}

export function useStaffCamera() {
  return useContext(StaffCameraContext);
}
