import { WORLD_GRID, getStandableFloorState, isHazardTile } from '../../world';
import { WORLD_SIZE, TILE_SIZE } from '../../constants';

// Checks if player is standing on hazardous tiles or void and returns true if they should be dead
export function checkGodModeViolation(x: number, y: number, z: number): boolean {
  // 1. Void check
  if (z < -120) {
    return true; // Should be dead! (server is a bit lenient, -120 vs client's -130)
  }

  // 2. Lava check
  const gridX = Math.floor(x / TILE_SIZE);
  const gridY = Math.floor(y / TILE_SIZE);
  
  if (gridX >= 0 && gridX < WORLD_SIZE && gridY >= 0 && gridY < WORLD_SIZE) {
    const { floorHeight } = getStandableFloorState(x, y, z, 14);
    const tileType = WORLD_GRID[gridY][gridX];

    // If standing in lava and their Z is close to the floor
    if (z <= floorHeight + 5) {
      if (isHazardTile(tileType)) {
        return true; 
      }
    }
  }

  return false;
}
