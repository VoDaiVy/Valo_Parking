const camera = require("../services/parkingMonitorSourceService");
module.exports = async function parkingMonitorScanMiddleware(req, res, next) {
  try {
    req.monitorScan = await camera.beginScan(req);
    req.monitorPersisted = false;
    const json = res.json.bind(res);
    res.json = async (data) => {
      const persisted = Boolean(
        req.monitorPersisted &&
        data.success &&
        !data.isFloorMismatch &&
        !data.isCameraMisaligned,
      );
      try {
        await camera.finishScan(
          req.monitorScan,
          persisted,
          req.body.monitorFrame,
          req.app.get("io"),
          data.message,
        );
        if (
          persisted &&
          !req.monitorScan &&
          camera.enabled() &&
          req.body.currentFloor?.id
        )
          camera.emit(req.app.get("io"), req.body.currentFloor.id);
        return json({
          ...data,
          persisted,
          scanId: req.monitorScan?.scanId || null,
          persistedAt: persisted ? new Date().toISOString() : null,
        });
      } catch (error) {
        console.error("[ParkingMonitor] Scan finalization:", error.message);
        return json({
          ...data,
          persisted: false,
          message: "Scan results could not be confirmed as saved.",
        });
      }
    };
    next();
  } catch (error) {
    next(error);
  }
};
