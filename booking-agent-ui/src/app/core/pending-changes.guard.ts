import { Injectable } from '@angular/core';
import { CanDeactivate } from '@angular/router';

export interface HasPendingChanges {
  hasPendingChanges(): boolean;
}

/** Asks before leaving a screen that has unsaved edits. */
@Injectable({ providedIn: 'root' })
export class PendingChangesGuard implements CanDeactivate<HasPendingChanges> {
  canDeactivate(component: HasPendingChanges): boolean {
    return !component.hasPendingChanges() || window.confirm('You have unsaved changes. Leave without saving?');
  }
}
