/**
 * Generic UI block returned by the agent. `data` is intentionally untyped at this level
 * and narrowed by each block renderer through the interfaces below.
 */
export interface UiBlock {
  type: string;
  title: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

export type KnownBlockType =
  | 'clinics'
  | 'providers'
  | 'slots'
  | 'appointment'
  | 'products'
  | 'cart'
  | 'confirmation'
  | 'transaction'
  | 'payment'
  | 'handover'
  | 'emergency';

export interface ClinicItem {
  id: string;
  name: string;
  address: string;
}
export interface ClinicsBlockData {
  items: ClinicItem[];
}

export interface ProviderItem {
  id: string;
  name: string;
  specialty: string;
  clinicName: string;
}
export interface ProvidersBlockData {
  items: ProviderItem[];
}

export interface SlotItem {
  slotId: string;
  providerId: string;
  providerName: string;
  clinicName: string;
  start: string;
  end: string;
  appointmentType: string;
}
export interface SlotsBlockData {
  items: SlotItem[];
}

export interface AppointmentBlockData {
  appointmentId: string;
  status: string;
  providerName: string;
  clinicName: string;
  start: string;
  appointmentType: string;
  reason: string;
}

export interface ProductItem {
  productId: string;
  variantId: string;
  name: string;
  description: string;
  price: number;
  currency: string;
  inStock: boolean;
  imageUrl: string | null;
}
export interface ProductsBlockData {
  items: ProductItem[];
}

export interface CartLine {
  variantId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}
export interface CartBlockData {
  cartId: string;
  currency: string;
  items: CartLine[];
  subtotal: number;
  discount: number;
  tax: number;
  deliveryFee: number;
  total: number;
}

export type ConfirmationKind = 'appointment' | 'reschedule' | 'cancellation' | 'order' | 'order-cancellation';
export interface ConfirmationBlockData {
  confirmationId: string;
  kind: ConfirmationKind | string;
  summary: string;
  details: Record<string, string | number | boolean | null>;
  expiresAt: string | null;
}

export interface TransactionBlockData {
  reference: string;
  kind: string;
  status: string;
  isDemo: boolean;
  details: Record<string, string | number | boolean | null>;
}

export interface PaymentBlockData {
  paymentUrl: string;
  amount: number;
  currency: string;
  expiresAt: string | null;
  isDemo: boolean;
}

export interface HandoverBlockData {
  handoverId: string;
  status: string;
  message: string;
}

export interface EmergencyBlockData {
  message: string;
  phone: string;
}
