const mongoose = require('mongoose');

// A shared transaction write for bookings of the same normalized plate,
// including vehicles entered manually without a Vehicle document.
const schema = new mongoose.Schema({
  _id: String,
  revision: { type: Number, required: true },
}, { versionKey: false });

module.exports = mongoose.model('BookingVehicleLock', schema);
