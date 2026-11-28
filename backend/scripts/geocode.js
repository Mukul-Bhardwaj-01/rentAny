// Looks up coordinates for listings that have none (those created before
// "near me" search, or when the lookup failed). Safe to run again.
//   npm run geocode
import "dotenv/config";
import prisma from "../src/config/prisma.js";
import { locate } from "../src/utils/geocoder.js";

const items = await prisma.item.findMany({
  where: { deletedAt: null, latitude: null },
  select: { id: true, title: true, location: true },
});
console.log(`${items.length} listing(s) without coordinates`);

for (const item of items) {
  try {
    const point = await locate(item.location);
    if (!point) {
      console.log(`#${item.id} "${item.title}": "${item.location}" not found, edit the listing's location`);
      continue;
    }
    await prisma.item.update({ where: { id: item.id }, data: point });
    console.log(`#${item.id} "${item.title}": ${point.latitude}, ${point.longitude}`);
  } catch (err) {
    console.log(`#${item.id} "${item.title}": failed, run the script again later (${err.message})`);
  }
}
await prisma.$disconnect();
