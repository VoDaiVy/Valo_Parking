const ParkingFloor = require("../models/ParkingFloor");
const Zone = require("../models/Zone");
const Slot = require("../models/Slot");
const Session = require("../models/Session");
const Booking = require("../models/Booking");
const MembershipSlotEntitlement = require("../models/MembershipSlotEntitlement");
const AdminActionLog = require("../models/AdminActionLog");
const { getVipFloorAvailability } = require('../services/vipFloorAvailabilityService');
const { getLiveParkingMap } = require('../services/liveParkingMapService');
const { hasInvalidFloorElements } = require('../utils/parkingFloorRules');

exports.getVipFloorAvailability = async (req, res) => {
  if (!require('mongoose').isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid floor ID' });
  try {
    const data = await getVipFloorAvailability(req.params.id);
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, data });
  } catch {
    return res.status(500).json({ success: false, message: 'Unable to check available spaces. Please try again.' });
  }
};

// Get all parking floors
exports.getAllFloors = async (req, res) => {
  try {
    const floors = await ParkingFloor.find().sort({ floorNumber: 1 });
    res.status(200).json({ success: true, data: floors });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Create a new floor
exports.createFloor = async (req, res) => {
  try {
    const { floorNumber, name, code, layoutData } = req.body;
    
    // Default layout structure if not provided
    const initialLayout = layoutData || {
      width: 1000,
      height: 600,
      elements: []
    };

    const parsedFloorNumber = Number(floorNumber);
    if (hasInvalidFloorElements(initialLayout, parsedFloorNumber)) {
      return res.status(400).json({ success: false, message: 'Gate and kiosk are only allowed on Floor 1.' });
    }
    if (isNaN(parsedFloorNumber) || parsedFloorNumber < 1) {
      return res.status(400).json({ success: false, message: "Số tầng không hợp lệ (phải là số nguyên dương >= 1)." });
    }

    const existingFloor = await ParkingFloor.findOne({ floorNumber: parsedFloorNumber });
    if (existingFloor) {
      return res.status(400).json({ success: false, message: `Tầng ${parsedFloorNumber} đã tồn tại trong hệ thống.` });
    }

    const floorName = name || `Floor ${parsedFloorNumber}`;
    const floorCode = (code || `F${parsedFloorNumber}`).toUpperCase();

    const newFloor = await ParkingFloor.create({
      floorNumber: parsedFloorNumber,
      name: floorName,
      code: floorCode,
      layoutData: initialLayout
    });

    if (req.user?._id) {
      await AdminActionLog.create({
        action: "Created Parking Lot",
        target: floorName,
        type: "create",
        adminId: req.user._id
      });
    }

    res.status(201).json({ success: true, data: newFloor });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ success: false, message: "Số tầng hoặc mã tầng đã tồn tại." });
    }
    res.status(500).json({ success: false, message: error.message });
  }
};

// Update metadata of a floor (name, floorNumber, code)
exports.updateFloorInfo = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, floorNumber, code } = req.body;

    const floor = await ParkingFloor.findById(id);
    if (!floor) {
      return res.status(404).json({ success: false, message: "Không tìm thấy tầng." });
    }

    if (floorNumber !== undefined) {
      const parsed = Number(floorNumber);
      if (isNaN(parsed) || parsed < 1) {
        return res.status(400).json({ success: false, message: "Số tầng phải là số nguyên dương >= 1." });
      }
      const duplicate = await ParkingFloor.findOne({ floorNumber: parsed, _id: { $ne: id } });
      if (duplicate) {
        return res.status(400).json({ success: false, message: `Số tầng ${parsed} đã tồn tại.` });
      }
      if (hasInvalidFloorElements(floor.layoutData, parsed) || hasInvalidFloorElements(floor.draftLayoutData, parsed)) {
        return res.status(400).json({ success: false, message: 'Remove gate and kiosk before changing this floor number. They are only allowed on Floor 1.' });
      }
      floor.floorNumber = parsed;
    }

    if (name) floor.name = name.trim();
    if (code) floor.code = code.trim().toUpperCase();

    await floor.save();

    if (req.user?._id) {
      await AdminActionLog.create({
        action: "Updated Parking Floor Info",
        target: `${floor.name} (Tầng ${floor.floorNumber})`,
        type: "update",
        adminId: req.user._id
      });
    }

    res.status(200).json({ success: true, data: floor });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Update layout of a specific floor
exports.updateFloorLayout = async (req, res) => {
  try {
    const { id } = req.params;
    const { layoutData } = req.body;
    const existingFloor = await ParkingFloor.findById(id);
    if (!existingFloor) return res.status(404).json({ success: false, message: 'Floor not found.' });
    if (hasInvalidFloorElements(layoutData, existingFloor.floorNumber)) {
      return res.status(400).json({ success: false, message: 'Gate and kiosk are only allowed on Floor 1.' });
    }

    // Validate layoutData
    if (layoutData && Array.isArray(layoutData.elements)) {
      const elements = layoutData.elements;

      // 1. Process Zones
      const zoneElements = elements.filter(el => el.type === 'zone');
      const zoneDocsMap = {}; // Maps frontend zone.id to MongoDB Zone._id

      for (const zEl of zoneElements) {
        // Upsert Zone
        const zone = await Zone.findOneAndUpdate(
          { floorID: id, zoneName: zEl.name },
          { 
            zoneType: zEl.zoneType || 'standard',
          },
          { new: true, upsert: true }
        );
        // Keep spatial bounds to map slots
        zoneDocsMap[zEl.id] = {
          _id: zone._id,
          x: zEl.x,
          y: zEl.y,
          w: zEl.w,
          h: zEl.h
        };
      }

      // 2. Process Slots & Spatial Mapping
      const slotElements = elements.filter(el => el.type.startsWith('slot'));
      const bulkSlotOps = [];
      const validSlotNames = [];

      for (const sEl of slotElements) {
        if (!sEl.name || sEl.name.trim() === '') {
          continue;
        }

        // Find which zone this slot falls into
        let matchedZoneId = null;
        for (const zId in zoneDocsMap) {
          const zBounds = zoneDocsMap[zId];
          if (
            sEl.x >= zBounds.x &&
            sEl.x <= zBounds.x + zBounds.w &&
            sEl.y >= zBounds.y &&
            sEl.y <= zBounds.y + zBounds.h
          ) {
            matchedZoneId = zBounds._id;
            break;
          }
        }

        const slotIdentifier = sEl.name.trim();
        
        if (validSlotNames.includes(slotIdentifier)) {
          return res.status(400).json({ 
            success: false, 
            message: `Lỗi: Phát hiện trùng tên ô đỗ "${slotIdentifier}". Tên ô đỗ phải duy nhất trong một tầng.`
          });
        }
        
        validSlotNames.push(slotIdentifier);

        // 3. Validation: Every slot MUST belong to a zone
        if (!matchedZoneId) {
          return res.status(400).json({ 
            success: false, 
            message: `Lỗi: Ô đỗ "${slotIdentifier}" nằm ngoài tất cả các Zone. Vui lòng kéo ô vào bên trong một Zone hợp lệ.`
          });
        }

        // Prepare bulk operation for Slot
        bulkSlotOps.push({
          updateOne: {
            filter: { floorID: id, slotNumber: slotIdentifier },
            update: {
              // Operational data belongs to the inserted slot, never to a layout element.
              $setOnInsert: {
                status: 'available',
                reservedFor: null,
                reservedBySubscriptionId: null,
                reservedByEntitlementId: null,
                reservedUntil: null,
                aiObservation: { occupied: false, detectedPlate: null, isViolation: false, sessionId: null },
              },
              $set: {
                zoneID: matchedZoneId,
                slotType: sEl.type.replace('slot-', '') || 'hourly',
                gridX: sEl.x,
                gridY: sEl.y,
              }
            },
            upsert: true
          }
        });
      }

      // --- 3.5 STRICT PREVENTION: Check if deleted slots have active dependencies ---
      const existingSlots = await Slot.find({ floorID: id });
      const slotsToDelete = existingSlots.filter(s => !validSlotNames.includes(s.slotNumber));

      if (slotsToDelete.length > 0) {
        const slotIdsToDelete = slotsToDelete.map(s => s._id);
        const slotNamesToDelete = slotsToDelete.map(s => s.slotNumber);

        // A. Check active sessions (cars currently parked)
        const activeSessions = await Session.find({
          status: 'active',
          $or: [
            { parkingSlot: { $in: slotNamesToDelete } },
            { floorId: id, parkingSlot: { $in: slotNamesToDelete } }
          ]
        });

        if (activeSessions.length > 0) {
          const busySlots = [...new Set(activeSessions.map(s => s.parkingSlot))].join(', ');
          return res.status(400).json({
            success: false,
            message: `Không thể lưu sơ đồ! Các ô [${busySlots}] đang có xe đỗ thực tế. Vui lòng giữ lại các ô này.`
          });
        }

        // B. Check active VIP entitlements
        const activeEntitlements = await MembershipSlotEntitlement.find({
          slotId: { $in: slotIdsToDelete },
          status: { $in: ['active', 'transfer_locked'] },
          expireAt: { $gt: new Date() }
        });

        if (activeEntitlements.length > 0) {
          const vipSlots = [...new Set(activeEntitlements.map(e => e.slotCode))].join(', ');
          return res.status(400).json({
            success: false,
            message: `Không thể xoá các ô VIP [${vipSlots}] vì khách hàng đang sở hữu gói thuê hiệu lực.`
          });
        }

        // C. Check upcoming / active bookings
        const activeBookings = await Booking.find({
          parkingSlot: { $in: slotNamesToDelete },
          floorId: id,
          status: { $in: ['PAID', 'PENDING', 'ACTIVE'] },
          scheduledEnd: { $gte: new Date() }
        });

        if (activeBookings.length > 0) {
          const bookedSlots = [...new Set(activeBookings.map(b => b.parkingSlot))].join(', ');
          return res.status(400).json({
            success: false,
            message: `Không thể xoá các ô [${bookedSlots}] vì đang có lịch đặt chỗ chưa kết thúc.`
          });
        }
      }

      if (bulkSlotOps.length > 0) {
        await Slot.bulkWrite(bulkSlotOps);
      }

      // Delete any slots in this floor that are not in validSlotNames
      await Slot.deleteMany({
        floorID: id,
        slotNumber: { $nin: validSlotNames }
      });
    }

    // Update the Floor's layoutData
    const floor = await ParkingFloor.findByIdAndUpdate(
      id,
      { layoutData },
      { new: true, runValidators: true }
    );

    if (!floor) {
      return res.status(404).json({ success: false, message: "Không tìm thấy tầng." });
    }

    res.status(200).json({ success: true, data: floor });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Delete a floor with strict safeguards
exports.deleteFloor = async (req, res) => {
  try {
    const { id } = req.params;

    const floor = await ParkingFloor.findById(id);
    if (!floor) {
      return res.status(404).json({ success: false, message: "Không tìm thấy tầng." });
    }

    // 1. Safeguard: Check active parking sessions
    const activeSessionsCount = await Session.countDocuments({
      floorId: id,
      status: 'active'
    });
    if (activeSessionsCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Không thể xoá ${floor.name}! Tầng này đang có ${activeSessionsCount} xe đang đỗ thực tế.`
      });
    }

    // 2. Safeguard: Check active VIP entitlements
    const activeVipCount = await MembershipSlotEntitlement.countDocuments({
      floorId: id,
      status: { $in: ['active', 'transfer_locked'] },
      expireAt: { $gt: new Date() }
    });
    if (activeVipCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Không thể xoá ${floor.name}! Tầng này đang có ${activeVipCount} slot VIP của khách hàng đang hiệu lực.`
      });
    }

    // 3. Safeguard: Check upcoming bookings
    const activeBookingCount = await Booking.countDocuments({
      floorId: id,
      status: { $in: ['PAID', 'PENDING', 'ACTIVE'] },
      scheduledEnd: { $gte: new Date() }
    });
    if (activeBookingCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Không thể xoá ${floor.name}! Tầng này đang có ${activeBookingCount} lịch đặt trước sắp diễn ra.`
      });
    }

    // Safe to delete
    await ParkingFloor.findByIdAndDelete(id);
    await Slot.deleteMany({ floorID: id });
    await Zone.deleteMany({ floorID: id });

    if (req.user?._id) {
      await AdminActionLog.create({
        action: "Deleted Parking Floor",
        target: `${floor.name} (Tầng ${floor.floorNumber})`,
        type: "delete",
        adminId: req.user._id
      });
    }

    res.status(200).json({ success: true, message: `Đã xoá ${floor.name} cùng toàn bộ ô đỗ liên quan thành công.` });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get all slots for a specific floor
exports.getFloorSlots = async (req, res) => {
  try {
    const { id } = req.params;
    const SlotMaintenanceLog = require('../models/SlotMaintenanceLog');

    const slots = await Slot.find({ floorID: id })
      .select('-aiObservation.fullSnapshot')
      .populate('zoneID', 'zoneName zoneType')
      .lean();

    const now = new Date();
    const [rawEntitlements, activeMaintenanceLogs, migratedSources] = await Promise.all([
      MembershipSlotEntitlement.find({
        floorId: id,
        status: { $in: ['active', 'transfer_locked'] },
        validFrom: { $lte: now },
        expireAt: { $gt: now },
      })
        .populate('packageId', 'type name price')
        .populate({ path: 'ownerId', select: 'username email phone', match: { status: { $ne: false } } }),
      SlotMaintenanceLog.find({
        slotID: { $in: slots.map(s => s._id) },
        $or: [{ endTime: { $gte: new Date() } }, { endTime: null }]
      }).select('slotID').lean(),
      MembershipSlotEntitlement.find({ floorId: id }).select('sourceSubscriptionId').lean(),
    ]);
      
    // Filter orphaned entitlements
    const activeEntitlements = rawEntitlements.filter(e => e.ownerId);
    const maintenanceSet = new Set(activeMaintenanceLogs.map(m => String(m.slotID)));

    const slotPackageMap = {};
    const slotSubscriptionMap = {};
    activeEntitlements.forEach((entitlement) => {
      slotPackageMap[entitlement.slotCode] = entitlement.packageId?.type || 'reserved';
      slotSubscriptionMap[entitlement.slotCode] = {
        _id: entitlement.sourceSubscriptionId,
        entitlementId: entitlement._id,
        status: entitlement.status,
        expireAt: entitlement.expireAt,
        ticketPackage: entitlement.packageId,
        user: entitlement.ownerId,
      };
    });
    const legacySubscriptions = await require('../models/Subscription').find({
      _id: { $nin: migratedSources.map(item => item.sourceSubscriptionId) }, bindingVersion: { $ne: 1 },
      status: 'active', paymentStatus: 'paid', expireAt: { $gt: now },
      $or: [{ validFrom: { $lte: now } }, { validFrom: null }], 'slots.floorId': id,
    }).populate({ path: 'user', select: 'username', match: { status: { $ne: false } } }).populate('ticketPackage', 'type name price').lean();
    for (const subscription of legacySubscriptions) {
      if (!subscription.user) continue;
      for (const reserved of subscription.slots) {
        if (String(reserved.floorId) !== String(id) || slotSubscriptionMap[reserved.slotCode]) continue;
        slotPackageMap[reserved.slotCode] = subscription.ticketPackage?.type || 'reserved';
        slotSubscriptionMap[reserved.slotCode] = { _id: subscription._id, status: subscription.status,
          expireAt: subscription.expireAt, ticketPackage: subscription.ticketPackage, user: subscription.user };
      }
    }

    const enrichedSlots = slots.map(slot => {
      const isPhysicallyOccupied = Boolean(slot.aiObservation?.occupied);
      const isUnderMaintenance = slot.status === 'maintenance' || maintenanceSet.has(String(slot._id));
      let resolvedStatus = slot.status;
      if (isUnderMaintenance) {
        resolvedStatus = 'maintenance';
      } else if (isPhysicallyOccupied || slot.status === 'occupied') {
        resolvedStatus = 'occupied';
      }
      return {
        ...slot,
        status: resolvedStatus,
        subscriptionType: slotPackageMap[slot.slotNumber] || null,
        subscriptionDetail: slotSubscriptionMap[slot.slotNumber] || null
      };
    });

    res.set?.('Cache-Control', 'no-store');
    res.status(200).json({ success: true, data: enrichedSlots });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getLiveMapData = async (req, res) => {
  try {
    const data = await getLiveParkingMap();
    res.set('Cache-Control', 'no-store');
    res.status(200).json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const isNormalizedPoint = (pt) =>
  Array.isArray(pt) &&
  pt.length >= 2 &&
  Number.isFinite(Number(pt[0])) &&
  Number.isFinite(Number(pt[1])) &&
  Number(pt[0]) >= 0 &&
  Number(pt[0]) <= 1 &&
  Number(pt[1]) >= 0 &&
  Number(pt[1]) <= 1;

/**
 * Persist calibrated slot polygons, perspective corners, camera rotation,
 * device metadata, and lock status onto ParkingFloor so every Staff/Admin session
 * uses the exact same locked parking grid without re-calibrating daily.
 */
exports.updateFloorCameraCalibration = async (req, res) => {
  try {
    const { id } = req.params;
    if (!require("mongoose").isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: "Invalid floor ID" });
    }

    const floor = await ParkingFloor.findById(id);
    if (!floor) {
      return res.status(404).json({ success: false, message: "Parking floor not found" });
    }

    const {
      slots,
      corners,
      rotation,
      cameraDeviceId,
      cameraLabel,
      locked,
    } = req.body || {};

    const nextCalibration = {
      slots: floor.cameraCalibration?.slots || [],
      corners: floor.cameraCalibration?.corners || [],
      rotation: floor.cameraCalibration?.rotation ?? 0,
      cameraDeviceId: floor.cameraCalibration?.cameraDeviceId || "",
      cameraLabel: floor.cameraCalibration?.cameraLabel || "",
      locked: Boolean(floor.cameraCalibration?.locked),
      updatedAt: new Date(),
      updatedBy: req.user?._id || null,
    };

    if (slots !== undefined) {
      if (!Array.isArray(slots) || slots.length === 0) {
        return res.status(400).json({ success: false, message: "slots must be a non-empty array" });
      }
      const sanitizedSlots = [];
      for (const s of slots) {
        const slotCode = String(s?.slotCode || "").trim().toUpperCase();
        const polygon = Array.isArray(s?.polygon) ? s.polygon : [];
        if (!slotCode || polygon.length < 3 || !polygon.every(isNormalizedPoint)) {
          return res.status(400).json({
            success: false,
            message: `Invalid polygon coordinates for slot ${slotCode || "unknown"}`,
          });
        }
        sanitizedSlots.push({
          slotCode,
          polygon: polygon.map((p) => [Number(Number(p[0]).toFixed(4)), Number(Number(p[1]).toFixed(4))]),
        });
      }
      nextCalibration.slots = sanitizedSlots;
    }

    if (corners !== undefined) {
      if (!Array.isArray(corners) || (corners.length !== 0 && (corners.length !== 4 || !corners.every(isNormalizedPoint)))) {
        return res.status(400).json({ success: false, message: "corners must be an empty array or 4 normalized [x, y] points" });
      }
      nextCalibration.corners = corners.map((p) => [Number(Number(p[0]).toFixed(4)), Number(Number(p[1]).toFixed(4))]);
    }

    if (rotation !== undefined) {
      const rotNum = Number(rotation);
      if (![0, 90, 180, 270].includes(rotNum)) {
        return res.status(400).json({ success: false, message: "rotation must be 0, 90, 180, or 270" });
      }
      nextCalibration.rotation = rotNum;
    }

    if (cameraDeviceId !== undefined) nextCalibration.cameraDeviceId = String(cameraDeviceId || "").trim();
    if (cameraLabel !== undefined) nextCalibration.cameraLabel = String(cameraLabel || "").trim();
    if (locked !== undefined) {
      nextCalibration.locked = Boolean(locked);
    } else if (slots !== undefined) {
      // Saving calibrated slots locks the layout by default to prevent scan drift
      nextCalibration.locked = true;
    }

    floor.cameraCalibration = nextCalibration;
    await floor.save();

    return res.status(200).json({
      success: true,
      message: nextCalibration.locked
        ? "Camera calibration saved and locked for this floor."
        : "Camera calibration updated.",
      data: floor,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
