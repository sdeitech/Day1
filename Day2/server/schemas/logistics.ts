import type { UseCaseDef } from "./types.js";

/** Use case 2: a customer's freight enquiry (call, WhatsApp, email) becomes a booking request. */
export const logistics: UseCaseDef = {
  id: "logistics",
  title: "Freight booking",
  subtitle: "Customer, route, cargo and pickup details",
  icon: "truck",
  noun: "shipment",
  titleField: "customer_name",
  subtitleFields: ["company", "origin_city", "destination_city"],
  sections: [
    {
      title: "Customer",
      icon: "user",
      fields: [
        { key: "customer_name", label: "Customer name", type: "string", required: true, hint: "Person booking the shipment.", question: "What is the customer's name?" },
        { key: "company", label: "Company", type: "string", required: true, hint: "Company / business name.", question: "Which company is this booking for?" },
        { key: "contact_phone", label: "Phone", type: "string", required: true, hint: "Digits only with country code if given, e.g. '+919876543210'. Spoken digits ('nine eight seven…') become digits.", question: "What is the contact phone number?" },
        { key: "contact_email", label: "Email", type: "string", hint: "Email address. Spoken 'at the rate' = @, 'dot' = '.'." },
      ],
    },
    {
      title: "Route",
      icon: "route",
      fields: [
        { key: "origin_city", label: "Origin city", type: "string", required: true, hint: "Pickup city.", question: "Which city is the pickup from?" },
        { key: "origin_pincode", label: "Origin PIN code", type: "string", required: true, hint: "6-digit Indian PIN code of the pickup location, digits only.", question: "What is the pickup PIN code?" },
        { key: "destination_city", label: "Destination city", type: "string", required: true, hint: "Delivery city.", question: "Which city is it going to?" },
        { key: "destination_pincode", label: "Destination PIN code", type: "string", required: true, hint: "6-digit Indian PIN code of the delivery location, digits only.", question: "What is the delivery PIN code?" },
      ],
    },
    {
      title: "Cargo",
      icon: "package",
      fields: [
        { key: "commodity", label: "Commodity", type: "string", required: true, span: 2, hint: "What is being shipped, e.g. 'Cotton fabric rolls', 'Lithium-ion batteries'.", question: "What goods are being shipped?" },
        { key: "package_type", label: "Package type", type: "string", hint: "carton, pallet, drum, crate, bag, roll, loose, etc." },
        { key: "package_count", label: "No. of packages", type: "integer", required: true, hint: "Number of packages / pieces.", question: "How many packages are there?" },
        { key: "weight_kg", label: "Total weight", type: "number", unit: "kg", required: true, hint: "TOTAL weight in kg. Convert: 1 tonne = 1000 kg, 1 quintal = 100 kg, 1 lb = 0.4536 kg. If weight is per package, multiply by the count and say so in notes.", question: "What is the total weight in kg?" },
        { key: "dimensions", label: "Dimensions", type: "string", hint: "Per-package size as 'L x W x H cm' (convert feet/inches to cm if needed, keep original in notes)." },
        { key: "hazardous", label: "Hazardous goods", type: "boolean", required: true, hint: "true if stated, or the commodity is clearly dangerous goods (flammable, chemicals, gas cylinders, lithium batteries, paint, aerosols, acids, explosives) → mark inferred. false if stated non-hazardous, or clearly harmless goods (textiles, furniture, food grains, books) → mark inferred. Otherwise null.", question: "Is the cargo hazardous (flammable, chemicals, batteries, gases)?" },
      ],
    },
    {
      title: "Pickup",
      icon: "calendar",
      fields: [
        { key: "pickup_date", label: "Pickup date", type: "date", required: true, hint: "YYYY-MM-DD. Resolve 'tomorrow', 'this Friday', 'day after' from today.", question: "On which date should we pick it up?" },
        { key: "vehicle_type", label: "Vehicle type", type: "string", hint: "Only if the customer asks for one, e.g. 'Tata Ace', '14 ft truck', '32 ft container', 'reefer'." },
        { key: "insurance_required", label: "Insurance required", type: "boolean", hint: "true/false only if mentioned; else null." },
      ],
    },
  ],
  guidance: [
    "This is a freight booking enquiry, usually from a phone call or chat. Record only what the customer says.",
    "Indian context: PIN codes are 6 digits; 'lakh' = 100000; spoken digits may come in groups ('double four' = 44).",
    "If a city is given without a PIN code, leave the PIN code null (do not guess it).",
  ].join("\n"),
  samples: [
    {
      label: "Full booking",
      text: "Hi, this is Priya Mehta from Sunrise Textiles. We need to send 40 cartons of cotton fabric rolls from Surat 395003 to Delhi 110020, total around 1.2 tonnes, each carton 60 by 40 by 40 cm. Pickup tomorrow morning. Non hazardous. Please arrange a 14 feet truck and we need insurance. My number is 98250 12345, email priya@sunrisetex.in.",
    },
    {
      label: "Hazardous cargo",
      text: "Amit from Volt Energy Pvt Ltd. Need pickup this Friday from Pune pin 411019 to Chennai pin 600032. 12 pallets of lithium ion battery packs, 350 kg each pallet. Call me on +91 99887 76655.",
    },
    {
      label: "Incomplete enquiry",
      text: "Hello, I want to send some furniture from Nagpur to Hyderabad next week. Around 800 kilos.",
    },
  ],
  keywords: [
    "shipment", "ship", "send", "pickup", "pick up", "deliver", "delivery", "consignment", "cargo", "freight", "truck", "tempo", "container",
    "vehicle", "pin", "pincode", "pin code", "kg", "kilo", "tonne", "ton", "carton", "pallet", "crate", "drum", "packages", "boxes",
    "hazardous", "insurance", "transport", "logistics", "dispatch", "courier", "load", "furniture", "goods", "parcel",
  ],
};
