import type { Db } from "../config/database.js";
import { ClinicService } from "./clinic.service.js";
import { ConversationService } from "./conversation.service.js";
import { FloristService } from "./florist.service.js";
import { IdempotencyService } from "./idempotency.service.js";
import { PendingActionService } from "./pending-action.service.js";

export interface Services {
  db: Db;
  clinic: ClinicService;
  florist: FloristService;
  conversations: ConversationService;
  pendingActions: PendingActionService;
  idempotency: IdempotencyService;
}

/** Composition root for the service layer (makes it easy to inject a test database). */
export function createServices(db: Db): Services {
  const clinic = new ClinicService(db);
  const florist = new FloristService(db);
  return {
    db,
    clinic,
    florist,
    conversations: new ConversationService(db),
    pendingActions: new PendingActionService(db, clinic, florist),
    idempotency: new IdempotencyService(db),
  };
}
