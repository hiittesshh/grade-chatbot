import "server-only";
import path from "node:path";
import { DATA_DIR } from "./db";

export type StorageStatus = { persistent: true } | { persistent: false; problem: string };

/**
 * Is candidate data on a disk that survives deploys?
 * - On Railway, the server's own disk is wiped on every deploy: only an attached volume keeps data.
 *   Railway sets RAILWAY_VOLUME_MOUNT_PATH only when a volume is attached.
 * - Anywhere else (a laptop, a normal server) the disk is permanent.
 */
export function storageStatus(): StorageStatus {
  const onRailway = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_PROJECT_ID);
  if (!onRailway) return { persistent: true };

  const volume = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  if (!volume) {
    return {
      persistent: false,
      problem: "No Railway volume is attached, so every deploy wipes all candidates. Attach a volume to this service (mount path /data).",
    };
  }
  const inside = path.relative(path.resolve(volume), DATA_DIR);
  if (inside.startsWith("..") || path.isAbsolute(inside)) {
    return {
      persistent: false,
      problem: `Data is saved to ${DATA_DIR}, outside the volume at ${volume}, so every deploy wipes it. Set DATA_DIR to ${volume}, or remove DATA_DIR.`,
    };
  }
  return { persistent: true };
}
