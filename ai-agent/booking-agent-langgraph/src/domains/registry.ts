import type { Domain, Intent } from '../state/schema.js';
import { clinicModule } from './clinic.js';
import { foodModule } from './food.js';
import { productModule } from './product.js';
import { restaurantModule } from './restaurant.js';
import { generalModule, supportModule } from './support.js';
import type { DomainModule } from './types.js';

/** Registry of pluggable domains. Add a domain by registering a module; the graph needs no change. */
export class DomainRegistry {
  private readonly byDomain = new Map<Domain, DomainModule>();
  private readonly byIntent = new Map<Intent, DomainModule>();

  constructor(modules: DomainModule[] = []) {
    for (const m of modules) this.register(m);
  }

  register(m: DomainModule): this {
    this.byDomain.set(m.domain, m);
    for (const i of m.intents) this.byIntent.set(i, m);
    return this;
  }

  forDomain(d: Domain): DomainModule | undefined {
    return this.byDomain.get(d);
  }

  forIntent(i: Intent): DomainModule | undefined {
    return this.byIntent.get(i);
  }

  /** Module that owns the pending-action kind returned by the backend (e.g. BOOKAPPOINTMENT). */
  forActionKind(kind: string): DomainModule | undefined {
    const k = kind.toUpperCase();
    return [...this.byDomain.values()].find((m) => m.actionKinds.includes(k));
  }
}

export function defaultRegistry(): DomainRegistry {
  return new DomainRegistry([clinicModule, restaurantModule, foodModule, productModule, supportModule, generalModule]);
}
