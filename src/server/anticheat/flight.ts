import { AntiCheatPlayerState } from "./state";
import { WORLD_GRID, getStandableFloorState } from "../../world";

const FLY_TIME_MAX_MS = 5000; // 5 seconds in the air
const BAN_DURATION_MS = 3 * 60 * 1000; // 3 minutes

export interface FlightResult {
  valid: boolean;
  banReason?: string;
  durationMs?: number;
}

export function validateFlight(
  acState: AntiCheatPlayerState,
  newPos: { x: number; y: number; z: number; dz: number },
): FlightResult {
  const { floorHeight } = getStandableFloorState(
    newPos.x,
    newPos.y,
    newPos.z,
    14,
  );
  const now = Date.now();

  // If player is on the floor (or dead/falling into void), they are not flying
  if ((floorHeight !== -999 && newPos.z <= floorHeight + 5) || newPos.z < -20) {
    acState.airTimeStart = null;
    return { valid: true };
  }

  // They are in the air
  if (acState.airTimeStart === null) {
    acState.airTimeStart = now;
  } else {
    const timeInAir = now - acState.airTimeStart;

    // Se ficou no ar por mais de 2 segundos
    if (timeInAir > FLY_TIME_MAX_MS) {
      // Reposition / Rubberband
      // Se detectou, ban de 3 minutos
      // If dz is near zero or positive while high in the air for 2 secs, definitely a fly hack
      if (newPos.dz >= -50) {
        return {
          valid: false,
          banReason: "FlyHack detectado (Pairando no ar > 2s)",
          durationMs: BAN_DURATION_MS,
        };
      }

      // Just rubberband them if they are somehow just falling forever (unlikely but safe fallback)
      acState.airTimeStart = null;
      return { valid: false };
    }
  }

  return { valid: true };
}
