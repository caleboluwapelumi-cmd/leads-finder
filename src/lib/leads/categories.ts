/**
 * Turns a free-text business category ("dentists", "hair salon") into the OSM
 * tag filters that actually find those businesses.
 *
 * OSM has no single "category" field — a dentist is `amenity=dentist`, a plumber
 * is `craft=plumber`, a lawyer is `office=lawyer`. Getting this mapping wrong is
 * the difference between 40 leads and 0, so anything the user is likely to type
 * for a local service business should resolve to a preset here.
 */

import { LeadSourceError } from "./errors";

/** OSM keys that carry a business's primary "what is this" classification. */
const PRIMARY_TAG_KEYS = [
  "amenity",
  "shop",
  "craft",
  "office",
  "healthcare",
  "leisure",
  "tourism",
] as const;

type Preset = { label: string; tags: readonly string[] };

/**
 * Canonical slug -> label + OSM tag filters. Multiple tags are unioned in the
 * Overpass query, because OSM tagging for the same trade is genuinely split
 * (a dentist may be tagged `amenity=dentist`, `healthcare=dentist`, or both).
 */
const PRESETS: Record<string, Preset> = {
  // --- Health ---------------------------------------------------------------
  dentist: { label: "Dentist", tags: ["amenity=dentist", "healthcare=dentist"] },
  doctor: { label: "Doctor", tags: ["amenity=doctors", "healthcare=doctor"] },
  veterinarian: {
    label: "Veterinarian",
    tags: ["amenity=veterinary", "healthcare=veterinary"],
  },
  physiotherapist: {
    label: "Physiotherapist",
    tags: ["healthcare=physiotherapist"],
  },
  chiropractor: { label: "Chiropractor", tags: ["healthcare=chiropractor"] },
  optician: { label: "Optician", tags: ["shop=optician", "healthcare=optometrist"] },
  pharmacy: { label: "Pharmacy", tags: ["amenity=pharmacy", "healthcare=pharmacy"] },

  // --- Food & drink ---------------------------------------------------------
  restaurant: { label: "Restaurant", tags: ["amenity=restaurant"] },
  cafe: { label: "Cafe", tags: ["amenity=cafe"] },
  bar: { label: "Bar", tags: ["amenity=bar", "amenity=pub"] },
  fast_food: { label: "Fast Food", tags: ["amenity=fast_food"] },
  bakery: { label: "Bakery", tags: ["shop=bakery"] },
  butcher: { label: "Butcher", tags: ["shop=butcher"] },
  caterer: { label: "Caterer", tags: ["craft=caterer", "shop=caterer"] },
  brewery: { label: "Brewery", tags: ["craft=brewery", "microbrewery=yes"] },

  // --- Personal care --------------------------------------------------------
  hair_salon: { label: "Hair Salon", tags: ["shop=hairdresser"] },
  beauty_salon: { label: "Beauty Salon", tags: ["shop=beauty"] },
  tattoo_studio: { label: "Tattoo Studio", tags: ["shop=tattoo"] },
  massage: { label: "Massage", tags: ["shop=massage"] },
  spa: { label: "Spa", tags: ["leisure=spa"] },
  gym: { label: "Gym", tags: ["leisure=fitness_centre"] },

  // --- Trades ---------------------------------------------------------------
  plumber: { label: "Plumber", tags: ["craft=plumber"] },
  electrician: { label: "Electrician", tags: ["craft=electrician"] },
  carpenter: { label: "Carpenter", tags: ["craft=carpenter"] },
  painter: { label: "Painter", tags: ["craft=painter"] },
  roofer: { label: "Roofer", tags: ["craft=roofer"] },
  hvac: { label: "HVAC", tags: ["craft=hvac"] },
  builder: { label: "Builder", tags: ["craft=builder"] },
  landscaper: { label: "Landscaper", tags: ["craft=gardener"] },
  locksmith: { label: "Locksmith", tags: ["craft=locksmith"] },
  signmaker: { label: "Signmaker", tags: ["craft=signmaker"] },
  printer: { label: "Printer", tags: ["craft=printer", "shop=copyshop"] },
  photographer: { label: "Photographer", tags: ["craft=photographer", "shop=photo"] },

  // --- Automotive -----------------------------------------------------------
  auto_repair: { label: "Auto Repair", tags: ["shop=car_repair"] },
  car_dealer: { label: "Car Dealer", tags: ["shop=car"] },
  tyre_shop: { label: "Tyre Shop", tags: ["shop=tyres"] },
  car_wash: { label: "Car Wash", tags: ["amenity=car_wash"] },
  driving_school: { label: "Driving School", tags: ["amenity=driving_school"] },

  // --- Professional services ------------------------------------------------
  lawyer: { label: "Lawyer", tags: ["office=lawyer"] },
  accountant: { label: "Accountant", tags: ["office=accountant"] },
  insurance_agency: { label: "Insurance Agency", tags: ["office=insurance"] },
  real_estate_agency: { label: "Real Estate Agency", tags: ["office=estate_agent"] },
  financial_advisor: { label: "Financial Advisor", tags: ["office=financial_advisor"] },
  architect: { label: "Architect", tags: ["office=architect"] },
  travel_agency: { label: "Travel Agency", tags: ["shop=travel_agency"] },
  funeral_director: { label: "Funeral Director", tags: ["shop=funeral_directors"] },

  // --- Retail ---------------------------------------------------------------
  florist: { label: "Florist", tags: ["shop=florist"] },
  jeweller: { label: "Jeweller", tags: ["shop=jewelry"] },
  clothing_store: { label: "Clothing Store", tags: ["shop=clothes"] },
  shoe_store: { label: "Shoe Store", tags: ["shop=shoes"] },
  furniture_store: { label: "Furniture Store", tags: ["shop=furniture"] },
  hardware_store: {
    label: "Hardware Store",
    tags: ["shop=hardware", "shop=doityourself"],
  },
  pet_store: { label: "Pet Store", tags: ["shop=pet"] },
  pet_grooming: { label: "Pet Grooming", tags: ["shop=pet_grooming"] },
  bookshop: { label: "Bookshop", tags: ["shop=books"] },
  bicycle_shop: { label: "Bicycle Shop", tags: ["shop=bicycle"] },
  computer_shop: {
    label: "Computer Shop",
    tags: ["shop=computer", "craft=electronics_repair"],
  },
  phone_shop: { label: "Phone Shop", tags: ["shop=mobile_phone"] },
  laundry: { label: "Laundry", tags: ["shop=laundry", "shop=dry_cleaning"] },
  garden_centre: { label: "Garden Centre", tags: ["shop=garden_centre"] },

  // --- Hospitality & other --------------------------------------------------
  hotel: { label: "Hotel", tags: ["tourism=hotel"] },
  guest_house: { label: "Guest House", tags: ["tourism=guest_house"] },
  event_venue: { label: "Event Venue", tags: ["amenity=events_venue"] },
  childcare: { label: "Childcare", tags: ["amenity=childcare", "amenity=kindergarten"] },
  language_school: { label: "Language School", tags: ["amenity=language_school"] },
};

/**
 * Words that don't reduce to a preset slug by plural-stripping alone. Keep this
 * to genuine synonyms — anything that is just a plural or a hyphen variant is
 * already handled by `slugify` + `depluralize`.
 */
const ALIASES: Record<string, string> = {
  dental: "dentist",
  dental_practice: "dentist",
  dental_clinic: "dentist",
  orthodontist: "dentist",
  gp: "doctor",
  doctors: "doctor",
  medical_practice: "doctor",
  clinic: "doctor",
  vet: "veterinarian",
  vets: "veterinarian",
  veterinary: "veterinarian",
  veterinary_clinic: "veterinarian",
  physio: "physiotherapist",
  physical_therapist: "physiotherapist",
  optometrist: "optician",
  eye_doctor: "optician",
  chemist: "pharmacy",
  drugstore: "pharmacy",
  diner: "restaurant",
  eatery: "restaurant",
  coffee_shop: "cafe",
  coffee: "cafe",
  pub: "bar",
  takeaway: "fast_food",
  takeout: "fast_food",
  catering: "caterer",
  catering_company: "caterer",
  microbrewery: "brewery",
  hairdresser: "hair_salon",
  hair_stylist: "hair_salon",
  barber: "hair_salon",
  barbershop: "hair_salon",
  barber_shop: "hair_salon",
  salon: "hair_salon",
  nail_salon: "beauty_salon",
  beautician: "beauty_salon",
  beauty: "beauty_salon",
  tattoo: "tattoo_studio",
  tattoo_parlour: "tattoo_studio",
  massage_therapist: "massage",
  fitness_centre: "gym",
  fitness_center: "gym",
  fitness: "gym",
  personal_trainer: "gym",
  plumbing: "plumber",
  plumbing_company: "plumber",
  electrical: "electrician",
  electrical_contractor: "electrician",
  joiner: "carpenter",
  carpentry: "carpenter",
  decorator: "painter",
  painter_decorator: "painter",
  roofing: "roofer",
  roofing_company: "roofer",
  heating: "hvac",
  air_conditioning: "hvac",
  heating_and_cooling: "hvac",
  hvac_contractor: "hvac",
  contractor: "builder",
  general_contractor: "builder",
  construction: "builder",
  construction_company: "builder",
  gardener: "landscaper",
  landscaping: "landscaper",
  lawn_care: "landscaper",
  sign_shop: "signmaker",
  print_shop: "printer",
  printing: "printer",
  copyshop: "printer",
  photography: "photographer",
  photo_studio: "photographer",
  mechanic: "auto_repair",
  auto_shop: "auto_repair",
  car_repair: "auto_repair",
  garage: "auto_repair",
  body_shop: "auto_repair",
  car_dealership: "car_dealer",
  tire_shop: "tyre_shop",
  tires: "tyre_shop",
  tyres: "tyre_shop",
  attorney: "lawyer",
  law_firm: "lawyer",
  solicitor: "lawyer",
  accounting: "accountant",
  accounting_firm: "accountant",
  bookkeeper: "accountant",
  cpa: "accountant",
  insurance: "insurance_agency",
  insurance_broker: "insurance_agency",
  realtor: "real_estate_agency",
  real_estate: "real_estate_agency",
  estate_agent: "real_estate_agency",
  letting_agent: "real_estate_agency",
  financial_planner: "financial_advisor",
  architecture_firm: "architect",
  travel_agent: "travel_agency",
  funeral_home: "funeral_director",
  funeral_parlour: "funeral_director",
  undertaker: "funeral_director",
  flower_shop: "florist",
  jeweler: "jeweller",
  jewelry_store: "jeweller",
  jewellery_store: "jeweller",
  boutique: "clothing_store",
  clothes_shop: "clothing_store",
  shoe_shop: "shoe_store",
  furniture_shop: "furniture_store",
  diy_store: "hardware_store",
  hardware_shop: "hardware_store",
  pet_shop: "pet_store",
  dog_groomer: "pet_grooming",
  groomer: "pet_grooming",
  book_store: "bookshop",
  bookstore: "bookshop",
  bike_shop: "bicycle_shop",
  bike_store: "bicycle_shop",
  computer_repair: "computer_shop",
  it_support: "computer_shop",
  phone_repair: "phone_shop",
  mobile_phone_shop: "phone_shop",
  dry_cleaner: "laundry",
  dry_cleaning: "laundry",
  launderette: "laundry",
  laundromat: "laundry",
  nursery: "garden_centre",
  bnb: "guest_house",
  bed_and_breakfast: "guest_house",
  b_and_b: "guest_house",
  motel: "hotel",
  banquet_hall: "event_venue",
  wedding_venue: "event_venue",
  daycare: "childcare",
  day_care: "childcare",
  nursery_school: "childcare",
  preschool: "childcare",
  tutor: "language_school",
  tutoring: "language_school",
};

export type CategoryMatch =
  /** Hit a curated preset (directly or via an alias/plural). */
  | "preset"
  /** The user typed a literal OSM selector, e.g. `shop=bakery`. */
  | "raw_tag"
  /**
   * No preset matched, so the input was treated as an OSM tag *value* and tried
   * across every primary key. Often works (OSM values are snake_case English)
   * but can legitimately return nothing.
   */
  | "guess";

export type ResolvedCategory = {
  /** Canonical slug, for logging and for reproducing a saved search. */
  slug: string;
  /** Human label, used in the UI and stored on the search. */
  label: string;
  /** `key=value` pairs to union in the Overpass query. */
  tags: string[];
  matchedBy: CategoryMatch;
};

/** OSM tag keys and values are `[a-z0-9_:]`-ish; anything else is not a tag. */
const TAG_TOKEN = /^[A-Za-z0-9_:-]+$/;

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** "dentists" -> "dentist", "churches" -> "church". Best-effort, English only. */
function depluralize(slug: string): string | null {
  if (slug.endsWith("ies")) return `${slug.slice(0, -3)}y`;
  if (slug.endsWith("ses") || slug.endsWith("xes") || slug.endsWith("ches")) {
    return slug.slice(0, -2);
  }
  if (slug.endsWith("s") && !slug.endsWith("ss")) return slug.slice(0, -1);
  return null;
}

/** Words that title-casing would mangle, since they are acronyms in OSM values. */
const ACRONYMS = new Set(["hvac", "diy", "atm", "id", "tv", "it"]);

/** `car_repair` -> `Car Repair`. Used for labels and for `leads.category`. */
export function humanizeTagValue(value: string): string {
  return value
    .split(/[_:]/)
    .filter(Boolean)
    .map((word) =>
      ACRONYMS.has(word)
        ? word.toUpperCase()
        : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(" ");
}

function lookupPreset(slug: string): ResolvedCategory | null {
  const canonical = ALIASES[slug] ?? slug;
  const preset = PRESETS[canonical];
  if (!preset) return null;

  return {
    slug: canonical,
    label: preset.label,
    tags: [...preset.tags],
    matchedBy: "preset",
  };
}

/**
 * Resolves free-text input to OSM tag filters.
 *
 * Accepts, in order of preference: a curated preset (including aliases and
 * simple plurals), a literal `key=value` OSM selector, or — as a last resort —
 * the input treated as a tag value across every primary key.
 *
 * @throws {LeadSourceError} `unknown_category` if the input is empty or has no
 * usable characters.
 */
export function resolveCategory(input: string): ResolvedCategory {
  const raw = input.trim();

  // Literal OSM selector, e.g. `shop=bakery`. Power-user escape hatch, and what
  // a saved search round-trips through when a preset didn't cover it.
  if (raw.includes("=")) {
    const [key, ...rest] = raw.split("=");
    const value = rest.join("=");
    if (TAG_TOKEN.test(key.trim()) && TAG_TOKEN.test(value.trim())) {
      return {
        slug: `${key.trim()}=${value.trim()}`,
        label: humanizeTagValue(value.trim()),
        tags: [`${key.trim()}=${value.trim()}`],
        matchedBy: "raw_tag",
      };
    }
  }

  const slug = slugify(raw);
  if (!slug) {
    throw new LeadSourceError(
      "unknown_category",
      "Enter a business category, for example “dentists” or “hair salons”.",
    );
  }

  const direct = lookupPreset(slug);
  if (direct) return direct;

  const singular = depluralize(slug);
  if (singular) {
    const viaSingular = lookupPreset(singular);
    if (viaSingular) return viaSingular;
  }

  // No preset. OSM tag values are snake_case singular English, so the slug is a
  // plausible value in its own right — try it against every primary key and let
  // Overpass decide.
  const guessValue = singular ?? slug;
  return {
    slug: guessValue,
    label: humanizeTagValue(guessValue),
    tags: PRIMARY_TAG_KEYS.map((key) => `${key}=${guessValue}`),
    matchedBy: "guess",
  };
}

/**
 * Reads a business's own category off its OSM tags, rather than reusing the
 * search term — a search unions several tags, so the search term doesn't tell
 * you which one *this* element matched.
 */
export function deriveCategory(tags: Record<string, string>): string | null {
  for (const key of PRIMARY_TAG_KEYS) {
    const value = tags[key];
    if (value && value !== "yes") return humanizeTagValue(value);
  }
  return null;
}

/** Every curated category, for populating the Phase 4 category picker. */
export function listCategories(): { slug: string; label: string }[] {
  return Object.entries(PRESETS)
    .map(([slug, { label }]) => ({ slug, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
