// Keep in step with backend/src/utils/categories.js.
export const CATEGORIES = [
  { name: "Electronics", icon: "📷" },
  { name: "Home & Appliances", icon: "🧺" },
  { name: "Furniture", icon: "🪑" },
  { name: "Fashion & Clothing", icon: "👗" },
  { name: "Beauty & Grooming", icon: "💄" },
  { name: "Tools & Hardware", icon: "🛠️" },
  { name: "Sports & Fitness", icon: "🏸" },
  { name: "Events & Party", icon: "🎉" },
  { name: "Books, Games & Music", icon: "🎸" },
  { name: "Vehicles & Travel", icon: "🚲" },
];

// Listings from before categories existed have only the single `category`.
export const categoriesOf = (item) => (item.categories?.length ? item.categories : [item.category]);

export const inCategory = (item, name) =>
  categoriesOf(item).some((c) => c.toLowerCase() === name.toLowerCase());
