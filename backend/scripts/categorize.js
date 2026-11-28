// One-off: asks the AI for categories of listings created before categories
// existed. Safe to run again; it only touches listings that have none.
//   npm run categorize
import "dotenv/config";
import prisma from "../src/config/prisma.js";
import { reviewListing } from "../src/utils/moderation.js";

// Stays under the AI's per-minute limit.
const PAUSE_MS = 8000;

const items = await prisma.item.findMany({
  where: { deletedAt: null, categories: { isEmpty: true } },
  select: { id: true, title: true, description: true },
});
console.log(`${items.length} listing(s) without categories`);

for (const [i, item] of items.entries()) {
  if (i > 0) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  try {
    const verdict = await reviewListing({ title: item.title, description: item.description, imageUrls: [] });
    if (!verdict.approved) {
      console.log(`#${item.id} "${item.title}": skipped (${verdict.reason})`);
      continue;
    }
    await prisma.item.update({
      where: { id: item.id },
      data: { categories: verdict.categories, category: verdict.categories[0] },
    });
    console.log(`#${item.id} "${item.title}": ${verdict.categories.join(", ")}`);
  } catch (err) {
    console.log(`#${item.id} "${item.title}": failed, run the script again later (${err.message})`);
  }
}
await prisma.$disconnect();
