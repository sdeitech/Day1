# API contract (backend ⇄ agent ⇄ Angular)

Base URL (dev): `http://localhost:5080`. JSON is camelCase. Response enums are UPPER_CASE strings; request enums accept
PascalCase names (`"Food"`, `"Delivery"`, `"CashOnDelivery"`). All timestamps are ISO-8601 UTC (`...Z`).
Auth: `Authorization: Bearer <jwt>` on everything except `/api/auth/register|login`.
Errors are RFC7807 `application/problem+json`: `{status,title,detail,code,issues:[{code,field,message}]}`.
Codes: VALIDATION_FAILED(400) NOT_FOUND(404) FORBIDDEN(403) UNAUTHORIZED(401) CONFLICT/DUPLICATE/UNAVAILABLE/NOT_CONFIRMED(409) PAYMENT_FAILED(402) EXPIRED(410).
Rate limit exceeded → 429.

## Auth
- `POST /api/auth/register` `{email,password,fullName,phone?,timeZoneId?}` → 201 `{accessToken,expiresAtUtc,user}`
- `POST /api/auth/login` `{email,password}` → 200 same. `GET /api/auth/me` → `user`
- user = `{id,email,fullName,phone,role,timeZoneId,defaultAddress,defaultPostalCode}`
- Demo users (dev seed): `demo@bookingagent.local` / `Demo#Passw0rd1`, `other@bookingagent.local`, `staff@bookingagent.local` (same password)

## Browser → API chat (Angular uses ONLY this for the agent)
`POST /api/agent/chat`
```
{ sessionId?: guid, message?: string(<=2000), selectionId?: string, confirmation?: {actionId: guid, approved: bool}, timeZoneId?: string }
→ { sessionId, reply: string, ui?: UiPayload, degraded: bool }
```
- `confirmation` is sent when the user clicks Confirm/Cancel on a confirmation card. Typing "yes"/"no" while a confirmation is pending also works (the API recognises it, not the LLM).
- `selectionId` is the `id` of an option the user clicked in an `options` payload.
- `GET /api/agent/sessions` → `[{id,title,lastActiveUtc}]`; `GET /api/agent/sessions/{id}/messages` → `[{id,role:"user"|"assistant",content,createdAtUtc,ui?}]`; `DELETE /api/agent/sessions/{id}`.
- SignalR hub `/hubs/notifications?access_token=<jwt>`; server event `notification` `{title,message,at}`.

### UiPayload (agent → UI), discriminated by `type`
```
{type:'options', kind:'SPECIALTIES'|'DOCTORS'|'APPOINTMENT_SLOTS'|'TABLE_SLOTS'|'RESTAURANTS'|'MENU'|'PRODUCTS'|'APPOINTMENTS'|'ORDERS',
 title:string, items:[{id,title,subtitle?,meta?,price?}], selectable:boolean}     // MENU/PRODUCTS: selectable=false (user types quantities)
{type:'confirmation', actionId, kind, summary, details, expiresAtUtc}             // render Confirm / Cancel buttons
{type:'result', kind:'APPOINTMENT'|'RESERVATION'|'ORDER'|'CANCELLATION', reference, message, details?}
{type:'order-tracking', order:OrderDto}
{type:'emergency', message}
{type:'escalation', ticketReference}
{type:'error', message, retryable:boolean}
```

## Business endpoints (JWT; users only ever see their own data, staff may pass `all=true`)
- `GET /api/appointments?upcoming=bool&all=bool` → `AppointmentDto[]`; `GET /api/appointments/{id}`
- `POST /api/appointments` (header `Idempotency-Key`) `{doctorId,startUtc,appointmentType?,patientName,contactPhone?}` → 201 AppointmentDto
- `PUT /api/appointments/{id}` `{newStartUtc}` → AppointmentDto; `DELETE /api/appointments/{id}` → cancelled AppointmentDto
- `GET /api/orders?all=` → `OrderDto[]`; `GET /api/orders/{id}`; `GET /api/orders/by-reference/{ORD-XXXX}`
- `POST /api/orders` (header `Idempotency-Key`) OrderRequest → 201 OrderDto; `POST /api/orders/quote` OrderRequest → OrderQuoteDto; `POST /api/orders/{id}/cancel`; `PUT /api/orders/{id}/status` `{status}` (staff)
- `GET /api/reservations`; `POST /api/reservations` `{restaurantId,startUtc,partySize,specialRequests?}`; `DELETE /api/reservations/{id}`
- `POST /api/availability/search`
  `{domain:'CLINIC'|'RESTAURANT', specialty?, doctorId?, restaurantId?, date:'yyyy-MM-dd' (facility local date), timePreference?:'MORNING'|'AFTERNOON'|'EVENING', after?:'HH:mm', before?:'HH:mm', partySize?}`
  → CLINIC: `{slots:[SlotDto],date,nextAvailableDate?,timeZoneId}`; RESTAURANT: `{slots:[TableSlotDto],date,timeZoneId,note?}`
- Catalog: `GET /api/catalog/services` → `[{specialty,doctorCount,clinics[]}]`; `/doctors?specialty&name&clinicId` → `[DoctorDto]`;
  `/restaurants?query` → `[RestaurantDto]`; `/restaurants/{id}/menu` → `[CatalogItemDto]`;
  `/restaurants/{id}/delivery-options?postalCode` → DeliveryOptionsDto; `/products?query` → `[CatalogItemDto]`

### DTOs
```
SlotDto {doctorId,doctorName,specialty,clinicId,clinicName,startUtc,endUtc,localDisplay}
TableSlotDto {restaurantId,restaurantName,tableId,tableLabel,capacity,startUtc,endUtc,localDisplay}
DoctorDto {id,name,specialty,clinicId,clinicName,clinicAddress,slotMinutes}
AppointmentDto {id,reference,doctorId,doctorName,specialty,clinicName,clinicAddress,startUtc,endUtc,localDisplay,appointmentType,status,patientName}
ReservationDto {id,reference,restaurantName,tableLabel,startUtc,endUtc,localDisplay,partySize,status}
RestaurantDto {id,name,cuisine,address,opensAt,closesAt,acceptsDelivery,acceptsPickup,deliveryFee,minimumOrder,timeZoneId}
CatalogItemDto {id,kind:'FOOD'|'PRODUCT',restaurantId?,name,category,description?,unitPrice,inStock,stockQuantity?,options:[{id,name,kind:'VARIANT'|'ADDON',priceDelta}]}
DeliveryOptionsDto {restaurantId,pickupAvailable,deliveryAvailable,addressCovered,deliveryFee,minimumOrder,estimatedMinutes,note?}
OrderRequest {kind:'Food'|'Product', restaurantId?, items:[{catalogItemId,quantity,optionIds?:[guid]}], fulfillment:'Pickup'|'Delivery',
              deliveryAddress?, deliveryPostalCode?, scheduledLocal?:'yyyy-MM-ddTHH:mm', paymentMethod:'CashOnDelivery'|'CardOnFile'|'Online', specialInstructions?}
OrderQuoteDto {lines:[{catalogItemId,name,quantity,unitPrice,optionsText?,lineTotal}],subtotal,discount,deliveryFee,tax,total,currency,estimatedMinutes}
OrderDto {id,reference,kind,restaurantName?,status:'PENDING|CONFIRMED|PREPARING|OUTFORDELIVERY|DELIVERED|CANCELLED',fulfillment,deliveryAddress?,createdAtUtc,estimatedReadyUtc?,paymentMethod,paymentStatus,subtotal,discount,deliveryFee,tax,total,currency,items:[...lines]}
```

## Agent tool endpoints (called by the LangGraph service with the END USER's JWT; header `X-Session-Id` = chat session id)
Read tools = the Business/Catalog endpoints above. Write operations are two-step:
1. `POST /api/tools/prepare/appointment` `{doctorId,startUtc,appointmentType?,patientName,contactPhone?}`
   `.../prepare/reschedule` `{appointmentId,newStartUtc}` · `.../prepare/cancel-appointment` `{appointmentId}` · `.../prepare/table` `{restaurantId,startUtc,partySize,specialRequests?}`
   `.../prepare/order` OrderRequest · `.../prepare/cancel-order` `{orderId}`
   → `{id (actionId), kind, summary, expiresAtUtc, status:'PENDING', details}` or problem+json (validation issues the agent must relay).
2. The HUMAN confirms through `POST /api/agent/chat` (button or "yes"). The agent is then told `confirmation:{actionId,approved}`.
3. `POST /api/tools/execute/{actionId}` → `{kind:'APPOINTMENT'|'RESERVATION'|'ORDER',reference,message,details}`; 409 `NOT_CONFIRMED` if the user did not confirm; 409 CONFLICT if a slot was just taken (agent should re-run availability); 402 PAYMENT_FAILED.
- `GET /api/tools/actions/{id}` → PendingActionDto; `POST /api/tools/support/escalate` `{reason}` → `{reference,status}`

## API → agent service (private network, header `X-Agent-Key`)
`POST {AGENT_URL}/v1/chat`
```
{ sessionId, message?, confirmation?:{actionId,approved}, selectionId?, accessToken, timeZoneId,
  profile:{fullName,phone?,defaultAddress?,defaultPostalCode?}, idleExpired:boolean, history?:[{role,content}] }
→ { reply:string, ui?:UiPayload }
```
`GET /health` → 200. The agent must treat `accessToken` as a per-request secret: never persist it in graph state/checkpoints, never log it.
