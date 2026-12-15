export type ServiceMode = 'clinic' | 'flowers';

export interface ClinicConfirmationCard {
  type: 'clinic';
  reference_code: string;
  status: string;
  title: string;
  provider: string;
  doctor_name: string;
  specialty: string;
  location: string;
  date: string;
  time: string;
  patient_name: string;
  patient_phone: string;
  reason: string;
  fee: string;
}

export interface FlowerConfirmationCard {
  type: 'flowers';
  reference_code: string;
  status: string;
  title: string;
  provider: string;
  item_name: string;
  quantity: number;
  total_price: string;
  recipient_name: string;
  delivery_address: string;
  delivery_date: string;
  delivery_window: string;
  card_message: string;
}

export type ConfirmationCard = ClinicConfirmationCard | FlowerConfirmationCard;

export interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  confirmationCard?: ConfirmationCard | null;
  blocked?: boolean;
}

export interface ChatApiResponse {
  reply: string;
  confirmation_card: ConfirmationCard | null;
  blocked: boolean;
}

export interface HealthApiResponse {
  status: string;
  groq_configured: boolean;
}
