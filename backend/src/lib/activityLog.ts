import { db } from "../db";
import { activityLogs } from "../db/schema";

export async function logActivity(
  userId: string,
  entityType: string,
  entityId: string,
  action: string,
  metadata?: Record<string, unknown>
) {
  await db.insert(activityLogs).values({ userId, entityType, entityId, action, metadata: metadata ?? {} });
}
