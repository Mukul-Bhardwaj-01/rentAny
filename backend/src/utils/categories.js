// The broad categories of the marketplace. The AI review picks every one that
// fits a listing. Keep in step with frontend/src/utils/categories.js.
export const CATEGORIES = [
  "Electronics",
  "Home & Appliances",
  "Furniture",
  "Fashion & Clothing",
  "Beauty & Grooming",
  "Tools & Hardware",
  "Sports & Fitness",
  "Events & Party",
  "Books, Games & Music",
  "Vehicles & Travel",
];

// The listed spelling of a name, whatever its case, or null if unknown.
export const canonicalCategory = (name) =>
  CATEGORIES.find((c) => c.toLowerCase() === String(name).trim().toLowerCase()) ?? null;
