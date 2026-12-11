/**
 * MOCK DATA, for local development and tests only.
 * A fictional flower catalogue. Every record is stored with isDemo = true.
 */
export const MOCK_FLOWERS = [
  { sku: "ROSE-RED", name: "Red Rose", category: "Roses", color: "Red", unitPriceCents: 450, stockQuantity: 120, description: "Classic long-stem red rose" },
  { sku: "ROSE-WHT", name: "White Rose", category: "Roses", color: "White", unitPriceCents: 450, stockQuantity: 80, description: "Elegant long-stem white rose" },
  { sku: "ROSE-PNK", name: "Pink Rose", category: "Roses", color: "Pink", unitPriceCents: 420, stockQuantity: 60, description: "Soft pink garden rose" },
  { sku: "TULIP-YEL", name: "Yellow Tulip", category: "Tulips", color: "Yellow", unitPriceCents: 250, stockQuantity: 150, description: "Bright spring tulip" },
  { sku: "TULIP-PUR", name: "Purple Tulip", category: "Tulips", color: "Purple", unitPriceCents: 275, stockQuantity: 40, description: "Deep purple tulip" },
  { sku: "LILY-WHT", name: "White Lily", category: "Lilies", color: "White", unitPriceCents: 600, stockQuantity: 35, description: "Fragrant oriental lily" },
  { sku: "SUN-STD", name: "Sunflower", category: "Seasonal", color: "Yellow", unitPriceCents: 350, stockQuantity: 50, description: "Cheerful large sunflower" },
  { sku: "ORCH-PHL", name: "Orchid", category: "Exotic", color: "Purple", unitPriceCents: 1500, stockQuantity: 10, description: "Phalaenopsis orchid stem" },
  { sku: "PEONY-PNK", name: "Peony", category: "Seasonal", color: "Pink", unitPriceCents: 800, stockQuantity: 5, description: "Lush pink peony (limited)" },
  { sku: "CARN-RED", name: "Carnation", category: "Classics", color: "Red", unitPriceCents: 200, stockQuantity: 0, description: "Long-lasting carnation (currently sold out)" },
] as const;
