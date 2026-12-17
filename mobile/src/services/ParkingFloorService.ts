import { apiClient } from '@/services/api/client';
import type { APIResponse } from '@/types/api';
import type { ParkingFloor, Slot } from '@/types/booking.types';

export interface LiveParkingSlot {
  id: string;
  floorId: string;
  availabilityReason: string;
  status: string;
}

class ParkingFloorService {
  async getLiveMap() {
    const response = await apiClient.get<APIResponse<LiveParkingSlot[]>>('/parking-floors/live-map');
    return response.data || [];
  }
  async getParkingFloors() {
    const response = await apiClient.get<APIResponse<ParkingFloor[]>>('/parking-floors');
    return (response.data || []).sort((a, b) => a.floorNumber - b.floorNumber);
  }

  async getFloorById(floorId: string) {
    const floors = await this.getParkingFloors();
    const floor = floors.find((item) => (item._id || item.id) === floorId);
    if (!floor) throw new Error('Parking floor not found');
    return floor;
  }

  async getSlotsByFloor(floorId: string) {
    const response = await apiClient.get<APIResponse<Slot[]>>(`/parking-floors/${floorId}/slots`);
    return response.data || [];
  }
}

export const parkingFloorService = new ParkingFloorService();
export default parkingFloorService;
