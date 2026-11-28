import { useEffect, useMemo, useRef, useState } from "react";
import api, { getErrorMessage } from "../api/axios.js";
import { Link, useSearchParams } from "react-router-dom";
import ItemCard from "../components/ItemCard.jsx";
import NearbyPicker from "../components/NearbyPicker.jsx";
import { CATEGORIES, inCategory } from "../utils/categories.js";
import { SkeletonGrid, EmptyState, ErrorState } from "../components/ui.jsx";

const SECTION_SIZE = 3;
const NO_FILTERS = { minPrice: "", maxPrice: "", sort: "newest" };
const average = (i) => (i.ratingCount > 0 ? i.ratingSum / i.ratingCount : null);

// Category and price range filters plus sorting, applied in the browser
// to the listings already loaded (the server keeps handling text search).
function applyFilters(items, f) {
  const min = f.minPrice === "" ? null : Number(f.minPrice);
  const max = f.maxPrice === "" ? null : Number(f.maxPrice);
  const list = items.filter((i) => {
    const price = Number(i.pricePerHour);
    if (f.category && !inCategory(i, f.category)) return false;
    if (min !== null && price < min) return false;
    if (max !== null && price > max) return false;
    return true;
  });
  const byPrice = (a, b) => Number(a.pricePerHour) - Number(b.pricePerHour);
  if (f.sort === "price-asc") list.sort(byPrice);
  else if (f.sort === "price-desc") list.sort((a, b) => byPrice(b, a));
  else if (f.sort === "rating") {
    // Highest average first, more reviews breaking ties, unrated last.
    list.sort((a, b) => (average(b) ?? -1) - (average(a) ?? -1) || b.ratingCount - a.ratingCount);
  }
  return list; // the default keeps the server's order (newest, or nearest)
}

export default function Home() {
  const [items, setItems] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState(NO_FILTERS);

  // The chosen category lives in the address (?category=...), so the back
  // button and shared links work.
  const [params, setParams] = useSearchParams();
  const category = params.get("category") || "";
  const setCategory = (name) => setParams(name ? { category: name } : {});

  const visible = useMemo(() => applyFilters(items, { ...filters, category }), [items, filters, category]);
  // The landing view: one row per category. A listing appears in each of its categories.
  const sections = useMemo(() => {
    const rows = CATEGORIES.map((c) => ({ ...c, items: visible.filter((i) => inCategory(i, c.name)) })).filter(
      (c) => c.items.length > 0
    );
    const others = visible.filter((i) => !CATEGORIES.some((c) => inCategory(i, c.name)));
    return others.length ? [...rows, { name: "More listings", icon: "📦", items: others, isOther: true }] : rows;
  }, [visible]);
  const [searched, setSearched] = useState("");
  const filtersActive = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  // Where to look: null, or { near } / { lat, lng } with a radius and label.
  const [place, setPlace] = useState(null);
  const latestRequest = useRef(0);
  const browsing = !category && !searched && !filtersActive && !place;
  const setFilter = (key) => (e) => setFilters({ ...filters, [key]: e.target.value });
  const clearAll = () => {
    setFilters(NO_FILTERS);
    setCategory("");
    if (place) changePlace(null);
  };

  // Returns an error message if a location search fails, leaving the current
  // listings on screen.
  async function fetchItems(query = "", where = place) {
    const request = ++latestRequest.current;
    setLoading(true);
    setError("");
    const { label, ...location } = where ?? {};
    try {
      const res = await api.get("/items", { params: { ...(query ? { search: query } : {}), ...location } });
      if (request !== latestRequest.current) return "";
      setItems(res.data);
      setPlace(where);
    } catch (err) {
      if (request !== latestRequest.current) return "";
      const message = getErrorMessage(err, "Could not load items");
      if (where && where !== place) return message;
      setError(message);
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
    return "";
  }

  const changePlace = (where) => fetchItems(searched, where);

  useEffect(() => {
    fetchItems();
  }, []);

  function handleSearch(e) {
    e.preventDefault();
    setSearched(search.trim());
    fetchItems(search.trim());
  }

  const grid = (list) => (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {list.map((item) => (
        <ItemCard key={item.id} item={item} />
      ))}
    </div>
  );

  return (
    <div className="page">
      <header className="mb-4 overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-900 px-5 py-8 text-white sm:px-10 sm:py-12">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Rent anything, by the hour</h1>
        <p className="mt-2 text-slate-300">Speakers, cameras, projectors and more — from people near you.</p>

        <form onSubmit={handleSearch} role="search" className="mt-6 flex max-w-3xl flex-col gap-2 sm:flex-row">
          <select className="input py-2.5 sm:w-52" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c.name} value={c.name}>{c.name}</option>
            ))}
          </select>
          <input
            className="input flex-1 py-2.5"
            placeholder="Search items (e.g. projector, camera)"
            aria-label="Search items"
            maxLength={100}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button className="btn bg-amber-400 px-6 py-2.5 font-semibold text-slate-900 hover:bg-amber-300" disabled={loading}>
            Search
          </button>
        </form>
      </header>

      <nav aria-label="Categories" className="mb-4 flex gap-2 overflow-x-auto pb-2 sm:grid sm:grid-cols-5 sm:overflow-visible sm:pb-0 lg:grid-cols-10">
        {CATEGORIES.map((c) => {
          const active = category === c.name;
          return (
            <button
              key={c.name}
              type="button"
              onClick={() => setCategory(active ? "" : c.name)}
              aria-pressed={active}
              className={`card flex w-24 shrink-0 flex-col items-center gap-1 px-1 py-3 sm:w-auto text-center transition hover:-translate-y-0.5 hover:shadow-md ${
                active ? "border-indigo-500 bg-indigo-50 ring-2 ring-indigo-200" : ""
              }`}
            >
              <span className="text-2xl" aria-hidden="true">{c.icon}</span>
              <span className="text-xs font-medium leading-tight text-slate-700">{c.name}</span>
            </button>
          );
        })}
      </nav>

      <div className="card mb-8 p-4">
      <div className="grid grid-cols-2 gap-3 text-sm sm:flex sm:flex-wrap sm:items-end">
        <label className="flex flex-col">
          <span className="text-slate-500 text-xs">Sort by</span>
          <select className="input py-1.5" value={filters.sort} onChange={setFilter("sort")}>
            <option value="newest">{place ? "Nearest" : "Newest"}</option>
            <option value="price-asc">Price: low → high</option>
            <option value="price-desc">Price: high → low</option>
            <option value="rating">Rating</option>
          </select>
        </label>
        <label className="col-span-2 flex flex-col sm:col-span-1">
          <span className="text-slate-500 text-xs">Price ₹/hr</span>
          <span className="flex items-center gap-1">
            <input type="number" min="0" placeholder="Min" className="input py-1.5 sm:w-24"
              value={filters.minPrice} onChange={setFilter("minPrice")} aria-label="Minimum price per hour" />
            <span className="text-slate-400">–</span>
            <input type="number" min="0" placeholder="Max" className="input py-1.5 sm:w-24"
              value={filters.maxPrice} onChange={setFilter("maxPrice")} aria-label="Maximum price per hour" />
          </span>
        </label>
        {filtersActive && (
          <button type="button" onClick={() => setFilters(NO_FILTERS)} className="link col-span-2 pb-1.5 text-left text-sm sm:col-span-1">
            Clear filters
          </button>
        )}
      </div>
      <NearbyPicker place={place} onChange={changePlace} />
      </div>

      {loading ? (
        <SkeletonGrid />
      ) : error ? (
        <ErrorState message={error} onRetry={() => fetchItems(search.trim())} />
      ) : items.length === 0 && place ? (
        <EmptyState
          icon="📍"
          title={`Nothing within ${place.radius} km of ${place.label}`}
          message="Try a bigger distance or another area."
          action={<button onClick={() => changePlace(null)} className="btn-secondary">Show all places</button>}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon="🔍"
          title={search.trim() ? "No matching items" : "No listings yet"}
          message={search.trim() ? "Try a different search word." : "Be the first to list something people can rent."}
          action={<Link to="/create-item" className="btn-primary">List an item</Link>}
        />
      ) : visible.length === 0 ? (
        <EmptyState
          icon="🎛️"
          title={category ? `Nothing in ${category} yet` : "No listings match these filters"}
          message="Try another category or widen your filters."
          action={<button onClick={clearAll} className="btn-secondary">Show everything</button>}
        />
      ) : browsing ? (
        <div className="space-y-10">
          {sections.map((section) => (
            <section key={section.name} aria-label={section.name}>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-xl font-bold text-slate-900">
                  <span aria-hidden="true">{section.icon}</span> {section.name}
                </h2>
                {!section.isOther && section.items.length > SECTION_SIZE && (
                  <button type="button" onClick={() => setCategory(section.name)} className="link text-sm">
                    See all {section.items.length}
                  </button>
                )}
              </div>
              {grid(section.isOther ? section.items : section.items.slice(0, SECTION_SIZE))}
            </section>
          ))}
        </div>
      ) : (
        <>
          <p className="mb-3 text-sm text-slate-500">
            {visible.length} listing{visible.length === 1 ? "" : "s"}
            {category && ` in ${category}`}
            {place && ` within ${place.radius} km of ${place.label}`}
          </p>
          {grid(visible)}
        </>
      )}
    </div>
  );
}
