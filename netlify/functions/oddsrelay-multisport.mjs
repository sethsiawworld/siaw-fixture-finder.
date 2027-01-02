
import { connectLambda, getStore } from "@netlify/blobs";

const SPORTYBET_URL =
  "https://www.sportybet.com/api/gh/factsCenter/wapConfigurableEventsByOrder";

const PRODUCT_ID = 3;
const PAGE_SIZE = 200;
const MAX_PAGES = 20;
const PAGE_DELAY_MS = 350;

const CACHE_TTL_MS = 5 * 60 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 10 * 60 * 1000;

const CACHE_KEY = "sportybet-ghana-catalogue-v3";
const COOLDOWN_KEY = "sportybet-ghana-cooldown-v1";
const HISTORY_KEY = "sportybet-ghana-history-v1";

const STORE_NAME = "siaw-fixture-finder-cache";
const HISTORICAL_STORE_NAME = "siaw-fixture-finder-history";

const HISTORICAL_FUNCTION_PATH =
  "/.netlify/functions/sportybet-history";

const HISTORICAL_REFRESH_TIMEOUT_MS = 90000;

const HISTORY_DAYS_PAST = 7;
const HISTORY_DAYS_FUTURE = 7;

const DIAGNOSTIC_SAMPLE_LIMIT = 50;

const SPORT_NAMES = {
  football: "Football",
  basketball: "Basketball",
  american_football: "American Football",
  baseball: "Baseball",
  cricket: "Cricket",
  ice_hockey: "Ice Hockey",
  rugby_league: "Rugby League",
  rugby_union: "Rugby Union",
  tennis: "Tennis"
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let cataloguePromise = null;

/* -------------------------------------------------------
   GENERAL NORMALIZATION
------------------------------------------------------- */

function normalize(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function getDate(timestamp) {
  const date = new Date(Number(timestamp));

  if (!Number.isFinite(date.getTime())) {
    return null;
  }

  return date.toISOString().slice(0, 10);
}

function getEventSport(event) {
  const sport = event?.sport || {};
  const category = sport?.category || {};

  return {
    name: String(sport.name || ""),
    category: String(category.name || ""),
    competition: String(
      category?.tournament?.name ||
      event?.tournament?.name ||
      ""
    ),
    country: String(
      category?.country?.name ||
      category?.tournament?.country?.name ||
      event?.country?.name ||
      ""
    ),
    leagueId: String(
      category?.tournament?.id ||
      event?.tournament?.id ||
      ""
    )
  };
}

/* -------------------------------------------------------
   SPORT CLASSIFICATION
------------------------------------------------------- */

function classifySport(event) {
  const info = getEventSport(event);
  const raw = normalize(`${info.name} ${info.category}`);
  const competition = normalize(info.competition);

  if (
    /\b(efootball|e soccer|esoccer|v football|virtual football|ebasketball|e basketball|etennis|e tennis|esport|esports)\b/.test(raw)
  ) {
    return { type: "virtual", sport: null };
  }

  const simulated =
    /\b(simulated reality|srl|virtual|simulated|nextgen e basket|esportsbattle)\b/.test(
      `${raw} ${competition}`
    );

  let sport = null;

  if (/\b(american football|gridiron)\b/.test(raw)) {
    sport = "american_football";
  } else if (/\b(basketball|nba|wnba)\b/.test(raw)) {
    sport = "basketball";
  } else if (/\b(baseball)\b/.test(raw)) {
    sport = "baseball";
  } else if (/\b(cricket)\b/.test(raw)) {
    sport = "cricket";
  } else if (/\b(ice hockey|hockey)\b/.test(raw)) {
    sport = "ice_hockey";
  } else if (/\b(rugby)\b/.test(raw)) {
    const rugbyText = `${raw} ${competition}`;

    if (
      /\b(rugby league|super league|nrl|rugby league world cup)\b/.test(rugbyText)
    ) {
      sport = "rugby_league";
    } else if (
      /\b(rugby union|six nations|premiership rugby|rugby championship|urc|united rugby championship)\b/.test(rugbyText)
    ) {
      sport = "rugby_union";
    }
  } else if (/\b(tennis)\b/.test(raw)) {
    sport = "tennis";
  } else if (/\b(football|soccer)\b/.test(raw)) {
    sport = "football";
  }

  if (!sport) {
    return { type: "other", sport: null };
  }

  return {
    type: simulated ? "simulated" : "real",
    sport
  };
}

function normalizeEvent(event) {
  const info = getEventSport(event);
  const classification = classifySport(event);
  const kickoff = Number(event?.estimateStartTime);

  if (
    !event?.eventId ||
    !event?.homeTeamName ||
    !event?.awayTeamName ||
    !Number.isFinite(kickoff)
  ) {
    return null;
  }

  const date = getDate(kickoff);

  if (!date) return null;

  return {
    id: String(event.eventId),
    eventId: String(event.eventId),
    gameId: String(event.gameId || ""),
    bookmaker: "sportybet_gh",
    bookmaker_name: "SportyBet Ghana",
    sport: classification.sport,
    sport_name: SPORT_NAMES[classification.sport] || info.name,
    fixture_type: classification.type,
    home: String(event.homeTeamName),
    away: String(event.awayTeamName),
    league: info.competition || info.category || "Competition unavailable",
    country: info.country || "",
    league_id: info.leagueId,
    league_certainty: info.leagueId
      ? "SportyBet catalogue ID"
      : "Catalogue name only",
    kickoff,
    date,
    match_status: event.matchStatus ?? null,
    home_normalized: normalize(event.homeTeamName),
    away_normalized: normalize(event.awayTeamName),
    league_normalized: normalize(
      info.competition || info.category
    )
  };
}

/* -------------------------------------------------------
   TARGETED REFERENCE EVENT RECOVERY
------------------------------------------------------- */

const REFERENCE_EVENT_LOOKUPS = [
  {
    gameId: "37241",
    eventId: "sr:match:111111114842760",
    home: "Al Khewaildia",
    away: "Modar",
    date: "2026-12-24",
    sport: "basketball",
    sportId: "sr:sport:2"
  },
  {
    gameId: "16520",
    eventId: "sr:match:77706516",
    home: "AL Khowaidliyah",
    away: "Muhdar",
    date: "2026-12-24",
    sport: "basketball",
    sportId: "sr:sport:2"
  }
];

const SPORTYBET_EVENT_RESULT_URL =
  "https://www.sportybet.com/api/gh/factsCenter/eventResultList";

function extractLookupEvents(
  value,
  targetEventId,
  found = [],
  seen = new Set()
) {
  if (!value || typeof value !== "object") return found;
  if (seen.has(value)) return found;

  seen.add(value);

  if (
    String(value.eventId || "") === String(targetEventId) &&
    value.homeTeamName &&
    value.awayTeamName
  ) {
    found.push(value);
    return found;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      extractLookupEvents(
        item,
        targetEventId,
        found,
        seen
      );
    }
  } else {
    for (const item of Object.values(value)) {
      if (item && typeof item === "object") {
        extractLookupEvents(
          item,
          targetEventId,
          found,
          seen
        );
      }
    }
  }

  return found;
}

async function fetchReferenceEvent(reference) {
  const startTime = Date.parse(
    `${reference.date}T00:00:00.000Z`
  );

  const endTime = Date.parse(
    `${reference.date}T23:59:59.999Z`
  );

  const url = new URL(SPORTYBET_EVENT_RESULT_URL);

  url.searchParams.set("count", "20");
  url.searchParams.set("lastId", "");
  url.searchParams.set("sportId", reference.sportId);
  url.searchParams.set("startTime", String(startTime));
  url.searchParams.set("endTime", String(endTime));
  url.searchParams.set("OperId", "2");
  url.searchParams.set("eventId", reference.eventId);
  url.searchParams.set("gameId", reference.gameId);
  url.searchParams.set("_t", String(Date.now()));

  const response = await fetch(url.toString(), {
    method: "GET",
    headers: {
      "Accept": "application/json, text/plain, */*",
      "Origin": "https://www.sportybet.com",
      "Referer": "https://www.sportybet.com/gh/"
    },
    signal: AbortSignal.timeout(20000)
  });

  const text = await response.text();

  let data;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(
      `SportyBet returned unreadable data for ${reference.eventId}.`
    );
  }

  if (!response.ok) {
    throw new Error(
      `SportyBet event lookup failed for ${reference.eventId}: HTTP ${response.status}.`
    );
  }

  if (Number(data.bizCode) !== 10000) {
    throw new Error(
      `SportyBet event lookup error for ${reference.eventId}: ${data.message || data.msg || data.bizCode || "unknown error"}.`
    );
  }

  const matches = extractLookupEvents(
    data.data || data,
    reference.eventId
  );

  if (!matches.length) {
    throw new Error(
      `SportyBet did not return the requested event ID ${reference.eventId}.`
    );
  }

  const fixture = normalizeEvent(matches[0]);

  if (!fixture) {
    throw new Error(
      `The recovered event ${reference.eventId} could not be normalized.`
    );
  }

  if (
    fixture.eventId !== reference.eventId ||
    fixture.date !== reference.date ||
    fixture.sport !== reference.sport
  ) {
    throw new Error(
      `The recovered event ${reference.eventId} did not pass its ID, date and sport checks.`
    );
  }

  return {
    ...fixture,
    source: "sportybet_exact_event_lookup"
  };
}

async function recoverReferenceFixtures(
  date,
  sports,
  existingFixtures
) {
  const applicable = REFERENCE_EVENT_LOOKUPS.filter(
    reference =>
      reference.date === date &&
      sports.includes(reference.sport)
  );

  const existingIds = new Set(
    existingFixtures
      .map(fixture => String(fixture?.eventId || ""))
      .filter(Boolean)
  );

  const recovered = [];
  const alreadyAvailable = [];
  const checks = [];
  const failed = [];

  for (const reference of applicable) {
    if (existingIds.has(reference.eventId)) {
      alreadyAvailable.push(reference.eventId);

      checks.push({
        eventId: reference.eventId,
        gameId: reference.gameId,
        status: "already_available"
      });

      continue;
    }

    try {
      const fixture = await fetchReferenceEvent(reference);

      recovered.push(fixture);
      existingIds.add(fixture.eventId);

      checks.push({
        eventId: reference.eventId,
        gameId: reference.gameId,
        status: "recovered",
        home: fixture.home,
        away: fixture.away,
        kickoff: fixture.kickoff,
        league: fixture.league
      });
    } catch (error) {
      failed.push({
        eventId: reference.eventId,
        gameId: reference.gameId,
        message: error?.message || String(error)
      });

      checks.push({
        eventId: reference.eventId,
        gameId: reference.gameId,
        status: "failed",
        message: error?.message || String(error)
      });
    }
  }

  return {
    attempted: applicable.length,
    recovered,
    alreadyAvailable,
    checks,
    failed
  };
}

function uniqueByEventId(events) {
  const seen = new Set();
  const unique = [];
  let duplicatesRemoved = 0;

  for (const event of events) {
    const id = String(event.eventId || "");

    if (!id || seen.has(id)) {
      duplicatesRemoved++;
      continue;
    }

    seen.add(id);
    unique.push(event);
  }

  return {
    events: unique,
    duplicatesRemoved
  };
}

/* -------------------------------------------------------
   FIXTURE SORTING
------------------------------------------------------- */

// Ghana uses UTC+0. Sorting by the original kickoff timestamp
// therefore gives the correct Ghana playing order.

function sortFixturesByKickoff(fixtures) {
  return [...fixtures].sort((a, b) => {
    const timeDifference =
      Number(a.kickoff || 0) - Number(b.kickoff || 0);

    if (timeDifference !== 0) {
      return timeDifference;
    }

    const leagueDifference = String(a.league || "")
      .localeCompare(String(b.league || ""));

    if (leagueDifference !== 0) {
      return leagueDifference;
    }

    return String(a.home || "")
      .localeCompare(String(b.home || ""));
  });
}

/* -------------------------------------------------------
   SPORTYBET LIVE CATALOGUE
------------------------------------------------------- */

async function fetchPage(pageNum) {
  const response = await fetch(SPORTYBET_URL, {
    method: "POST",
    headers: {
      "Accept": "application/json, text/plain, */*",
      "Content-Type": "application/json",
      "Origin": "https://www.sportybet.com",
      "Referer": "https://www.sportybet.com/gh/m/",
      "User-Agent":
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36"
    },
    body: JSON.stringify({
      productId: PRODUCT_ID,
      pageNum,
      pageSize: PAGE_SIZE
    }),
    signal: AbortSignal.timeout(25000)
  });

  const text = await response.text();

  let data;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(
      `SportyBet page ${pageNum} returned unreadable data.`
    );
  }

  if (!response.ok) {
    throw new Error(
      `SportyBet page ${pageNum} failed: HTTP ${response.status}.`
    );
  }

  if (Number(data.bizCode) !== 10000) {
    const code = data.bizCode ?? "unknown";
    const message =
      data.message ||
      data.msg ||
      "SportyBet did not accept the request.";

    if (String(code) === "19411") {
      const error = new Error(
        "SportyBet temporarily rate-limited the catalogue request."
      );
      error.rateLimited = true;
      throw error;
    }

    throw new Error(
      `SportyBet catalogue error ${code}: ${message}`
    );
  }

  return data?.data || {};
}

async function fetchCatalogue() {
  const rawEvents = [];
  let pagesLoaded = 0;
  let paginationComplete = false;

  for (let page = 1; page <= MAX_PAGES; page++) {
    if (page > 1) {
      await sleep(PAGE_DELAY_MS);
    }

    const data = await fetchPage(page);
    pagesLoaded++;

    const tournaments = Array.isArray(data.tournaments)
      ? data.tournaments
      : [];

    for (const tournament of tournaments) {
      const tournamentEvents = Array.isArray(tournament.events)
        ? tournament.events
        : [];

      for (const event of tournamentEvents) {
        const fixture = normalizeEvent(event);

        if (fixture) {
          rawEvents.push(fixture);
        }
      }
    }

    if (data.moreEvents !== true) {
      paginationComplete = true;
      break;
    }
  }

  if (!paginationComplete) {
    throw new Error(
      `Catalogue pagination did not finish within ${MAX_PAGES} pages. The scan was stopped to avoid returning an incomplete catalogue as complete.`
    );
  }

  const unique = uniqueByEventId(rawEvents);

  return {
    events: unique.events,
    catalogueEventsReceived: rawEvents.length,
    duplicateEventRowsRemoved: unique.duplicatesRemoved,
    pagesLoaded,
    paginationComplete
  };
}

/* -------------------------------------------------------
   CATALOGUE CACHE AND RATE LIMITING
------------------------------------------------------- */

async function readSavedCatalogue(store) {
  try {
    return await store.get(CACHE_KEY, {
      type: "json"
    });
  } catch {
    return null;
  }
}

async function readCooldown(store) {
  try {
    const value = await store.get(COOLDOWN_KEY, {
      type: "json"
    });

    return Number(value?.until || 0);
  } catch {
    return 0;
  }
}

async function saveCooldown(store, until) {
  try {
    await store.setJSON(COOLDOWN_KEY, { until });
  } catch (error) {
    console.error(
      "Could not save SportyBet cooldown:",
      error?.message
    );
  }
}

async function clearCooldown(store) {
  try {
    await store.delete(COOLDOWN_KEY);
  } catch (error) {
    console.error(
      "Could not clear SportyBet cooldown:",
      error?.message
    );
  }
}

async function saveCatalogue(store, catalogue) {
  const savedAt = Date.now();

  const record = {
    ...catalogue,
    savedAt,
    savedAtISO: new Date(savedAt).toISOString()
  };

  await store.setJSON(CACHE_KEY, record);

  return record;
}

function catalogueResult(record, cacheStatus, warning = null) {
  const ageMs = Math.max(
    0,
    Date.now() - Number(record.savedAt || 0)
  );

  return {
    catalogue: record,
    cacheStatus,
    cacheAgeSeconds: Math.floor(ageMs / 1000),
    warning
  };
}

async function loadCatalogue() {
  const store = getStore(STORE_NAME);

  const saved = await readSavedCatalogue(store);
  const now = Date.now();

  const savedAt = Number(saved?.savedAt || 0);

  const hasSavedCatalogue =
    Array.isArray(saved?.events) &&
    saved.events.length > 0 &&
    saved.paginationComplete === true &&
    savedAt > 0;

  if (
    hasSavedCatalogue &&
    now - savedAt < CACHE_TTL_MS
  ) {
    return catalogueResult(saved, "cached");
  }

  const cooldownUntil = await readCooldown(store);

  if (cooldownUntil > now) {
    if (hasSavedCatalogue) {
      return catalogueResult(
        saved,
        "stale_fallback",
        "SportyBet refresh is temporarily paused. Previously saved catalogue data is being used."
      );
    }

    throw new Error(
      "SportyBet requests are temporarily paused after a rate-limit response. Please wait before trying again."
    );
  }

  if (cataloguePromise) {
    return await cataloguePromise;
  }

  cataloguePromise = (async () => {
    try {
      const fresh = await fetchCatalogue();
      const record = await saveCatalogue(store, fresh);

      await clearCooldown();

      return catalogueResult(record, "refreshed");
    } catch (error) {
      if (error?.rateLimited) {
        await saveCooldown(
          store,
          Date.now() + RATE_LIMIT_COOLDOWN_MS
        );
      }

      if (hasSavedCatalogue) {
        return catalogueResult(
          saved,
          "stale_fallback",
          error?.rateLimited
            ? "SportyBet temporarily rate-limited the refresh. Previously saved catalogue data is being used."
            : `Catalogue refresh failed. Previously saved catalogue data is being used. ${error?.message || ""}`
        );
      }

      throw error;
    } finally {
      cataloguePromise = null;
    }
  })();

  return await cataloguePromise;
}

/* -------------------------------------------------------
   ROLLING HISTORICAL FIXTURE ARCHIVE
------------------------------------------------------- */

function shiftDate(dateString, days) {
  const date = new Date(`${dateString}T00:00:00.000Z`);

  date.setUTCDate(date.getUTCDate() + days);

  return date.toISOString().slice(0, 10);
}

function getHistoryDateRange() {
  const today = new Date().toISOString().slice(0, 10);

  return {
    today,
    earliest: shiftDate(today, -HISTORY_DAYS_PAST),
    latest: shiftDate(today, HISTORY_DAYS_FUTURE)
  };
}

function isWithinHistoryWindow(date, range) {
  return (
    typeof date === "string" &&
    date >= range.earliest &&
    date <= range.latest
  );
}

async function readHistory(store) {
  try {
    const history = await store.get(HISTORY_KEY, {
      type: "json"
    });

    if (
      history &&
      typeof history === "object" &&
      history.dates &&
      typeof history.dates === "object"
    ) {
      return history;
    }

    return {
      savedAt: 0,
      dates: {}
    };
  } catch {
    return {
      savedAt: 0,
      dates: {}
    };
  }
}

async function updateHistory(store, observedEvents) {
  const range = getHistoryDateRange();
  const history = await readHistory(store);

  const dates = history.dates || {};

  for (const date of Object.keys(dates)) {
    if (!isWithinHistoryWindow(date, range)) {
      delete dates[date];
    }
  }

  const eventsByDate = new Map();

  for (const fixture of observedEvents) {
    if (!fixture?.date || !fixture?.eventId) continue;

    if (!isWithinHistoryWindow(fixture.date, range)) {
      continue;
    }

    if (!eventsByDate.has(fixture.date)) {
      eventsByDate.set(fixture.date, []);
    }

    eventsByDate.get(fixture.date).push(fixture);
  }

  for (const [date, newEvents] of eventsByDate) {
    const bucket = dates[date] || {
      savedAt: 0,
      savedAtISO: null,
      events: []
    };

    const merged = new Map();

    for (const item of Array.isArray(bucket.events) ? bucket.events : []) {
      if (item?.eventId) {
        merged.set(String(item.eventId), item);
      }
    }

    for (const item of newEvents) {
      merged.set(String(item.eventId), item);
    }

    const savedAt = Date.now();

    dates[date] = {
      savedAt,
      savedAtISO: new Date(savedAt).toISOString(),
      events: Array.from(merged.values())
    };
  }

  const record = {
    savedAt: Date.now(),
    savedAtISO: new Date().toISOString(),
    window: {
      earliest: range.earliest,
      latest: range.latest
    },
    dates
  };

  await store.setJSON(HISTORY_KEY, record);

  return record;
}

function mergeDateEvents(archivedEvents, liveEvents) {
  const merged = new Map();

  for (const fixture of archivedEvents) {
    if (fixture?.eventId) {
      merged.set(String(fixture.eventId), fixture);
    }
  }

  for (const fixture of liveEvents) {
    if (fixture?.eventId) {
      merged.set(String(fixture.eventId), fixture);
    }
  }

  return Array.from(merged.values());
}

/* -------------------------------------------------------
   DATE-SPECIFIC HISTORICAL ARCHIVE
------------------------------------------------------- */

function getSiteOrigin(event) {
  const possibleUrls = [
    event?.rawUrl,
    process.env.URL,
    process.env.DEPLOY_PRIME_URL,
    process.env.DEPLOY_URL
  ];

  for (const value of possibleUrls) {
    if (!value) continue;

    try {
      return new URL(value).origin;
    } catch {
      // Try the next available URL.
    }
  }

  const headers = event?.headers || {};

  const host =
    headers["x-forwarded-host"] ||
    headers["X-Forwarded-Host"] ||
    headers.host ||
    headers.Host;

  if (host) {
    const protocol =
      headers["x-forwarded-proto"] ||
      headers["X-Forwarded-Proto"] ||
      "https";

    return `${protocol}://${host}`;
  }

  throw new Error(
    "Could not determine the Netlify site address needed to refresh historical results."
  );
}

function validHistoricalArchive(record, date, sport) {
  return Boolean(
    record &&
    record.date === date &&
    record.sport === sport &&
    record.paginationComplete === true &&
    Array.isArray(record.events)
  );
}

async function readHistoricalArchives(
  historicalStore,
  date,
  sports,
  options = {}
) {
  const found = {};
  const missing = [];
  const empty = [];
  const errors = [];

  const allowEmpty = options.allowEmpty === true;

  for (const sport of sports) {
    const key = `results/${date}/${sport}.json`;

    try {
      const record = await historicalStore.get(key, {
        type: "json"
      });

      if (!validHistoricalArchive(record, date, sport)) {
        missing.push(sport);
        continue;
      }

      if (record.events.length === 0) {
        empty.push(sport);

        if (!allowEmpty) {
          missing.push(sport);
          continue;
        }
      }

      found[sport] = record;
    } catch (error) {
      missing.push(sport);
      errors.push({
        sport,
        message: error?.message || String(error)
      });
    }
  }

  return {
    found,
    missing,
    empty,
    errors
  };
}

/* -------------------------------------------------------
   HISTORICAL ARCHIVE REFRESH
------------------------------------------------------- */

async function refreshHistoricalArchives(
  event,
  date,
  sports,
  accessToken
) {
  if (!sports.length) {
    return {
      attempted: false,
      succeeded: false,
      status: "not_needed",
      message: null
    };
  }

  const origin = getSiteOrigin(event);

  const url = new URL(
    HISTORICAL_FUNCTION_PATH,
    origin
  );

  url.searchParams.set("date", date);
  url.searchParams.set("sports", sports.join(","));

  const response = await fetch(url.toString(), {
    method: "GET",
    headers: {
      "Accept": "application/json",
      Authorization: `Bearer ${accessToken}`
    },
    signal: AbortSignal.timeout(
      HISTORICAL_REFRESH_TIMEOUT_MS
    )
  });

  const text = await response.text();

  let data;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(
      `Historical refresh returned unreadable data (HTTP ${response.status}).`
    );
  }

  if (!response.ok || data?.ok === false) {
    throw new Error(
      data?.error ||
      data?.message ||
      `Historical refresh failed with HTTP ${response.status}.`
    );
  }

  return {
    attempted: true,
    succeeded: true,
    status: "completed",
    message: null,
    response: data
  };
}

/* -------------------------------------------------------
   HISTORICAL FIXTURE NORMALIZATION
------------------------------------------------------- */

function classifyHistoricalFixture(event, selectedSport) {
  const rawText = normalize([
    event?.sportName,
    event?.competition,
    event?.raw?.sport?.name,
    event?.raw?.category?.name,
    event?.raw?.tournament?.name,
    event?.raw?.event?.sport?.name,
    event?.raw?.event?.tournament?.name
  ].filter(Boolean).join(" "));

  if (
    /\b(efootball|e soccer|esoccer|virtual football|ebasketball|e basketball|etennis|e tennis|esport|esports)\b/.test(rawText)
  ) {
    return "virtual";
  }

  if (
    /\b(simulated reality|srl|virtual|simulated|nextgen e basket|esportsbattle)\b/.test(rawText)
  ) {
    return "simulated";
  }

  return SPORT_NAMES[selectedSport] ? "real" : "other";
}

function normalizeHistoricalEvent(event, selectedSport, date) {
  const eventId = String(event?.eventId || "");
  const home = String(event?.home || "");
  const away = String(event?.away || "");
  const kickoff = Number(event?.kickoff);

  if (
    !eventId ||
    !home ||
    !away ||
    !Number.isFinite(kickoff)
  ) {
    return null;
  }

  if (getDate(kickoff) !== date) {
    return null;
  }

  const league = String(
    event?.competition || "Competition unavailable"
  );

  const fixtureType = classifyHistoricalFixture(
    event,
    selectedSport
  );

  return {
    id: eventId,
    eventId,
    gameId: String(event?.gameId || ""),
    bookmaker: "sportybet_gh",
    bookmaker_name: "SportyBet Ghana",

    sport: selectedSport,
    sport_name: SPORT_NAMES[selectedSport],
    fixture_type: fixtureType,

    home,
    away,
    league,
    country: String(event?.country || ""),
    league_id: String(
      event?.tournamentId ||
      event?.categoryId ||
      ""
    ),
    league_certainty:
      event?.tournamentId || event?.categoryId
        ? "SportyBet historical tournament ID"
        : "Historical competition name only",

    kickoff,
    date,

    match_status:
      event?.matchStatus ??
      event?.status ??
      null,

    completion_status:
      event?.completionStatus ?? null,

    home_score:
      event?.homeScore ?? null,

    away_score:
      event?.awayScore ?? null,

    regular_time_score:
      event?.regularTimeScore ?? null,

    set_score:
      event?.setScore ?? null,

    game_score:
      event?.gameScore ?? null,

    source: "sportybet_gh_historical_archive",

    home_normalized: normalize(home),
    away_normalized: normalize(away),
    league_normalized: normalize(league)
  };
}

function buildHistoricalFixtures(records, sports, date) {
  const fixtures = [];
  const archiveStats = {};

  for (const sport of sports) {
    const record = records[sport];

    if (!record) {
      archiveStats[sport] = {
        available: false,
        empty: false,
        archivedRows: 0,
        validFixtures: 0,
        invalidRows: 0,
        lastUpdated: null
      };

      continue;
    }

    const events = Array.isArray(record.events)
      ? record.events
      : [];

    let invalidRows = 0;
    let validFixtures = 0;

    for (const event of events) {
      const fixture = normalizeHistoricalEvent(
        event,
        sport,
        date
      );

      if (!fixture) {
        invalidRows++;
        continue;
      }

      fixtures.push(fixture);
      validFixtures++;
    }

    archiveStats[sport] = {
      available: true,
      empty: events.length === 0,
      archivedRows: events.length,
      validFixtures,
      invalidRows,
      lastUpdated:
        record.savedAtISO ||
        record.savedAt ||
        null
    };
  }

  const unique = uniqueByEventId(fixtures);

  return {
    fixtures: unique.events,
    duplicatesRemoved: unique.duplicatesRemoved,
    archiveStats
  };
}

/* -------------------------------------------------------
   TEAM IDENTITY AND NAME COMPARISON
------------------------------------------------------- */

const CLUB_PREFIXES = new Set([
  "club",
  "atletico",
  "athletico",
  "association",
  "football",
  "soccer",
  "basketball",
  "hockey",
  "rugby",
  "team",
  "bc"
]);

const CLUB_SUFFIXES = new Set([
  "club",
  "fc",
  "cf",
  "sc",
  "ac",
  "afc",
  "bc",
  "bk",
  "fk",
  "sv",
  "if",
  "fcf"
]);

const GENDER_WORDS = new Set([
  "women",
  "woman",
  "female",
  "ladies",
  "w"
]);

const GEOGRAPHIC_SUFFIXES = new Set([
  "reykjavik",
  "cordoba",
  "de cordoba",
  "city",
  "town"
]);

function competitionIsWomens(competition) {
  return /\b(women|woman|female|ladies)\b/.test(
    normalize(competition)
  );
}

function removeClubLabels(words) {
  const result = [...words];

  while (result.length > 1 && CLUB_PREFIXES.has(result[0])) {
    result.shift();
  }

  while (
    result.length > 1 &&
    CLUB_SUFFIXES.has(result[result.length - 1])
  ) {
    result.pop();
  }

  return result;
}

function teamTokens(name, competition) {
  let words = removeClubLabels(normalize(name).split(" "));

  if (competitionIsWomens(competition)) {
    words = words.filter(word => !GENDER_WORDS.has(word));
  }

  return words;
}

function coreTeamTokens(name, competition) {
  let words = teamTokens(name, competition);

  while (words.length > 1) {
    const last = words[words.length - 1];

    if (GEOGRAPHIC_SUFFIXES.has(last)) {
      words.pop();

      if (
        words.length > 1 &&
        words[words.length - 1] === "de"
      ) {
        words.pop();
      }

      continue;
    }

    break;
  }

  return words;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a) return b.length;
  if (!b) return a.length;

  let previous = Array.from(
    { length: b.length + 1 },
    (_, i) => i
  );

  for (let i = 1; i <= a.length; i++) {
    const current = [i];

    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;

      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + cost
      );
    }

    previous = current;
  }

  return previous[b.length];
}

function editSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;

  const maxLength = Math.max(a.length, b.length);

  if (maxLength < 4) return 0;

  return Math.max(
    0,
    1 - levenshtein(a, b) / maxLength
  );
}

function phoneticKey(value) {
  let word = normalize(value).replace(/\s+/g, "");

  if (!word) return "";

  word = word
    .replace(/ph/g, "f")
    .replace(/ck/g, "k")
    .replace(/qu/g, "k")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/sh/g, "x")
    .replace(/ch/g, "x")
    .replace(/zh/g, "j")
    .replace(/w/g, "v")
    .replace(/y/g, "i")
    .replace(/q/g, "k")
    .replace(/c/g, "k")
    .replace(/z/g, "s");

  const first = word[0];

  const rest = word
    .slice(1)
    .replace(/[aeiou]/g, "")
    .replace(/(.)\1+/g, "$1");

  return first + rest;
}

function phoneticSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;

  const aa = phoneticKey(a);
  const bb = phoneticKey(b);

  if (!aa || !bb) return 0;

  return editSimilarity(aa, bb);
}

function tokenSimilarity(a, b) {
  if (!a.length || !b.length) return 0;

  const setA = new Set(a);
  const setB = new Set(b);

  let intersection = 0;

  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }

  const union = new Set([...setA, ...setB]).size;

  return union ? intersection / union : 0;
}

function initials(words) {
  return words.map(word => word[0]).join("");
}

function abbreviationSimilarity(a, b) {
  if (!a.length || !b.length) return 0;

  const compactA = a.join("");
  const compactB = b.join("");

  const initialA = initials(a);
  const initialB = initials(b);

  if (
    compactA.length >= 2 &&
    (compactA === initialB || compactB === initialA)
  ) {
    return 0.94;
  }

  if (
    initialA.length >= 2 &&
    initialB.length >= 2 &&
    initialA === initialB
  ) {
    return 0.90;
  }

  return 0;
}

function compareTeamNames(firstName, secondName, competition) {
  const first = teamTokens(firstName, competition);
  const second = teamTokens(secondName, competition);

  const firstCore = coreTeamTokens(firstName, competition);
  const secondCore = coreTeamTokens(secondName, competition);

  if (!first.length || !second.length) {
    return {
      score: 0,
      method: "insufficient team-name information"
    };
  }

  const fullA = first.join(" ");
  const fullB = second.join(" ");

  const coreA = firstCore.join(" ");
  const coreB = secondCore.join(" ");

  if (fullA === fullB || coreA === coreB) {
    return {
      score: 1,
      method: "same normalized club identity"
    };
  }

  const abbreviation = abbreviationSimilarity(
    first,
    second
  );

  const coreAbbreviation = abbreviationSimilarity(
    firstCore,
    secondCore
  );

  const tokenScore = Math.max(
    tokenSimilarity(first, second),
    tokenSimilarity(firstCore, secondCore)
  );

  const compactEdit = Math.max(
    editSimilarity(fullA.replace(/\s/g, ""), fullB.replace(/\s/g, "")),
    editSimilarity(coreA.replace(/\s/g, ""), coreB.replace(/\s/g, ""))
  );

  const phonetic = Math.max(
    phoneticSimilarity(fullA, fullB),
    phoneticSimilarity(coreA, coreB)
  );

  const score = Math.max(
    abbreviation,
    coreAbbreviation,
    tokenScore * 0.92,
    compactEdit * 0.90,
    phonetic * 0.88
  );

  let method = "combined spelling and phonetic comparison";

  if (abbreviation >= 0.90 || coreAbbreviation >= 0.90) {
    method = "possible full-name and abbreviation match";
  } else if (phonetic >= 0.88) {
    method = "possible pronunciation similarity";
  } else if (coreA === coreB) {
    method = "possible shortened geographical name";
  }

  return {
    score: Math.min(1, score),
    method
  };
}

/* -------------------------------------------------------
   COMPETITION AND FIXTURE COMPARISON
------------------------------------------------------- */

function sameCompetition(a, b) {
  const firstId = String(a.league_id || "").trim();
  const secondId = String(b.league_id || "").trim();

  const firstLeague = normalize(a.league);
  const secondLeague = normalize(b.league);

  const firstCountry = normalize(a.country);
  const secondCountry = normalize(b.country);

  if (firstId && secondId && firstId === secondId) {
    return true;
  }

  if (
    !firstLeague ||
    !secondLeague ||
    firstLeague !== secondLeague
  ) {
    return false;
  }

  if (
    firstCountry &&
    secondCountry &&
    firstCountry !== secondCountry
  ) {
    return false;
  }

  return true;
}

function diagnosticFixture(fixture) {
  return {
    sport: fixture.sport || null,
    gameId: fixture.gameId || null,
    home: fixture.home,
    away: fixture.away,
    league: fixture.league,
    leagueId: fixture.league_id || null,
    country: fixture.country || null,
    eventId: fixture.eventId,
    kickoff: fixture.kickoff,
    date: fixture.date,
    source: fixture.source || "live_catalogue"
  };
}

function compareFixtures(fixtures) {
  const verified = [];
  const potential = [];
  const review = [];

  const groups = new Map();
  const dateGroups = new Map();

  const diagnostics = {
    fixturesCompared: fixtures.length,
    sameSportDateKickoffGroups: 0,
    sameKickoffCandidatePairs: 0,
    rejectedSameEventId: 0,
    rejectedCompetition: 0,
    rejectedTeamSimilarity: 0,
    differentKickoffSimilarTeamPairs: 0,
    acceptedVerified: 0,
    acceptedPotential: 0,
    acceptedReview: 0,
    samples: {
      differentCompetition: [],
      insufficientTeamSimilarity: [],
      differentKickoff: []
    }
  };

  function addSample(list, item) {
    if (list.length < DIAGNOSTIC_SAMPLE_LIMIT) {
      list.push(item);
    }
  }

  for (const fixture of fixtures) {
    const exactKey = [
      fixture.sport,
      fixture.date,
      fixture.kickoff
    ].join("|");

    if (!groups.has(exactKey)) {
      groups.set(exactKey, []);
    }

    groups.get(exactKey).push(fixture);

    const dateKey = [
      fixture.sport,
      fixture.date
    ].join("|");

    if (!dateGroups.has(dateKey)) {
      dateGroups.set(dateKey, []);
    }

    dateGroups.get(dateKey).push(fixture);
  }

  const seen = new Set();

  for (const group of groups.values()) {
    if (group.length < 2) continue;

    diagnostics.sameSportDateKickoffGroups++;

    for (let i = 0; i < group.length; i++) {
      const first = group[i];

      for (let j = i + 1; j < group.length; j++) {
        const second = group[j];

        diagnostics.sameKickoffCandidatePairs++;

        if (!first.eventId || !second.eventId) continue;

        if (first.eventId === second.eventId) {
          diagnostics.rejectedSameEventId++;
          continue;
        }

        const pairKey = [first.eventId, second.eventId]
          .sort()
          .join("|");

        if (seen.has(pairKey)) continue;

        if (!sameCompetition(first, second)) {
          diagnostics.rejectedCompetition++;

          addSample(
            diagnostics.samples.differentCompetition,
            {
              first: diagnosticFixture(first),
              second: diagnosticFixture(second),
              reason: "Competition identifiers and names did not match."
            }
          );

          continue;
        }

        const home = compareTeamNames(
          first.home,
          second.home,
          first.league
        );

        const away = compareTeamNames(
          first.away,
          second.away,
          first.league
        );

        const minimumTeamScore = Math.min(
          home.score,
          away.score
        );

        const averageScore = (home.score + away.score) / 2;

        const exactNames =
          first.home_normalized === second.home_normalized &&
          first.away_normalized === second.away_normalized;

        if (exactNames) {
          seen.add(pairKey);
          diagnostics.acceptedVerified++;

          verified.push({
            sport: first.sport,
            date: first.date,
            kickoff: first.kickoff,
            first: {
              bookmaker: "sportybet_gh",
              home: first.home,
              away: first.away,
              league: first.league,
              eventId: first.eventId
            },
            second: {
              bookmaker: "sportybet_gh",
              home: second.home,
              away: second.away,
              league: second.league,
              eventId: second.eventId
            },
            homeSimilarity: "100%",
            awaySimilarity: "100%",
            confidence: "100%",
            reason:
              "Identical team names, same competition, date and exact kickoff, but separate event IDs. Check for duplicate catalogue entries."
          });

          continue;
        }

        if (
          minimumTeamScore < 0.78 ||
          averageScore < 0.84
        ) {
          diagnostics.rejectedTeamSimilarity++;

          addSample(
            diagnostics.samples.insufficientTeamSimilarity,
            {
              first: diagnosticFixture(first),
              second: diagnosticFixture(second),
              homeSimilarity: `${Math.round(home.score * 100)}%`,
              awaySimilarity: `${Math.round(away.score * 100)}%`,
              averageSimilarity: `${Math.round(averageScore * 100)}%`,
              reason: "One or both team names did not meet the existing minimum similarity requirements."
            }
          );

          continue;
        }

        seen.add(pairKey);

        const confidence = Math.round(
          averageScore * 100
        );

        const item = {
          sport: first.sport,
          date: first.date,
          kickoff: first.kickoff,
          first: {
            bookmaker: "sportybet_gh",
            home: first.home,
            away: first.away,
            league: first.league,
            eventId: first.eventId
          },
          second: {
            bookmaker: "sportybet_gh",
            home: second.home,
            away: second.away,
            league: second.league,
            eventId: second.eventId
          },
          homeSimilarity: `${Math.round(home.score * 100)}%`,
          awaySimilarity: `${Math.round(away.score * 100)}%`,
          confidence: `${confidence}%`,
          homeMatchMethod: home.method,
          awayMatchMethod: away.method,
          reason:
            "Both home and away names show meaningful spelling, abbreviation or pronunciation similarity, with matching sport, competition, date and exact kickoff. Manual confirmation is required."
        };

        if (
          minimumTeamScore >= 0.90 &&
          averageScore >= 0.92
        ) {
          diagnostics.acceptedPotential++;
          potential.push(item);
        } else {
          diagnostics.acceptedReview++;
          review.push(item);
        }
      }
    }
  }

  /*
   * Additional diagnostic only:
   * Look for similar team pairs on the same sport and date
   * that were not grouped together because kickoff differed.
   *
   * This does NOT create a match or relax the exact-time rule.
   */

  for (const group of dateGroups.values()) {
    if (group.length < 2) continue;

    for (let i = 0; i < group.length; i++) {
      const first = group[i];

      for (let j = i + 1; j < group.length; j++) {
        const second = group[j];

        if (first.eventId === second.eventId) continue;
        if (first.kickoff === second.kickoff) continue;
        if (!sameCompetition(first, second)) continue;

        const home = compareTeamNames(
          first.home,
          second.home,
          first.league
        );

        const away = compareTeamNames(
          first.away,
          second.away,
          first.league
        );

        const minimumTeamScore = Math.min(
          home.score,
          away.score
        );

        const averageScore = (home.score + away.score) / 2;

        if (
          minimumTeamScore < 0.78 ||
          averageScore < 0.84
        ) {
          continue;
        }

        diagnostics.differentKickoffSimilarTeamPairs++;

        addSample(
          diagnostics.samples.differentKickoff,
          {
            first: diagnosticFixture(first),
            second: diagnosticFixture(second),
            homeSimilarity: `${Math.round(home.score * 100)}%`,
            awaySimilarity: `${Math.round(away.score * 100)}%`,
            reason:
              "Team names and competition were sufficiently similar, but kickoff timestamps differed. Not counted as a duplicate."
          }
        );
      }
    }
  }

  return {
    verified,
    potential,
    review,
    diagnostics
  };
}

/* -------------------------------------------------------
   REFERENCE GAME DIAGNOSTICS
------------------------------------------------------- */

function inspectReferenceGames(fixtures) {
  const references = [
    {
      gameId: "37241",
      home: "Al Khewaildia",
      away: "Modar"
    },
    {
      gameId: "16520",
      home: "AL Khowaidliyah",
      away: "Muhdar"
    }
  ];

  const referenceDate = "2026-12-24";
  const referenceSport = "basketball";

  const referenceResults = references.map(reference => {
    const idMatches = fixtures.filter(
      fixture =>
        String(fixture.gameId || "") === reference.gameId
    );

    const nameCandidates = fixtures
      .filter(fixture => {
        if (fixture.sport !== referenceSport) return false;
        if (fixture.date !== referenceDate) return false;

        const home = compareTeamNames(
          reference.home,
          fixture.home,
          fixture.league
        );

        const away = compareTeamNames(
          reference.away,
          fixture.away,
          fixture.league
        );

        return (
          home.score >= 0.60 &&
          away.score >= 0.60
        );
      })
      .map(fixture => {
        const home = compareTeamNames(
          reference.home,
          fixture.home,
          fixture.league
        );

        const away = compareTeamNames(
          reference.away,
          fixture.away,
          fixture.league
        );

        return {
          fixture: diagnosticFixture(fixture),
          homeSimilarity: `${Math.round(home.score * 100)}%`,
          awaySimilarity: `${Math.round(away.score * 100)}%`,
          averageSimilarity:
            `${Math.round(((home.score + away.score) / 2) * 100)}%`,
          homeMatchMethod: home.method,
          awayMatchMethod: away.method
        };
      })
      .sort((a, b) => {
        const scoreA =
          Number.parseFloat(a.averageSimilarity) || 0;

        const scoreB =
          Number.parseFloat(b.averageSimilarity) || 0;

        return scoreB - scoreA;
      })
      .slice(0, 20);

    return {
      requestedGameId: reference.gameId,
      expectedHome: reference.home,
      expectedAway: reference.away,
      expectedSport: referenceSport,
      expectedDate: referenceDate,

      gameIdFound: idMatches.length > 0,

      gameIdRecordCount: idMatches.length,

      gameIdRecords: idMatches.map(diagnosticFixture),

      nameCandidateCount: nameCandidates.length,

      nameCandidates
    };
  });

  const firstCandidates =
    referenceResults[0].nameCandidates;

  const secondCandidates =
    referenceResults[1].nameCandidates;

  const nameCandidatePairChecks = [];

  for (const firstCandidate of firstCandidates) {
    for (const secondCandidate of secondCandidates) {
      const first = fixtures.find(
        fixture =>
          String(fixture.eventId) ===
          String(firstCandidate.fixture.eventId)
      );

      const second = fixtures.find(
        fixture =>
          String(fixture.eventId) ===
          String(secondCandidate.fixture.eventId)
      );

      if (!first || !second) continue;

      if (first.eventId === second.eventId) continue;

      const home = compareTeamNames(
        first.home,
        second.home,
        first.league
      );

      const away = compareTeamNames(
        first.away,
        second.away,
        first.league
      );

      const averageScore =
        (home.score + away.score) / 2;

      nameCandidatePairChecks.push({
        first: diagnosticFixture(first),
        second: diagnosticFixture(second),

        sameSport:
          first.sport === second.sport,

        sameDate:
          first.date === second.date,

        exactKickoff:
          first.kickoff === second.kickoff,

        sameCompetition:
          sameCompetition(first, second),

        homeSimilarity:
          `${Math.round(home.score * 100)}%`,

        awaySimilarity:
          `${Math.round(away.score * 100)}%`,

        averageSimilarity:
          `${Math.round(averageScore * 100)}%`,

        passesExistingMinimum:
          Math.min(home.score, away.score) >= 0.78 &&
          averageScore >= 0.84,

        reachesPotentialThreshold:
          Math.min(home.score, away.score) >= 0.90 &&
          averageScore >= 0.92,

        homeMatchMethod: home.method,
        awayMatchMethod: away.method
      });
    }
  }

  nameCandidatePairChecks.sort((a, b) => {
    const scoreA =
      Number.parseFloat(a.averageSimilarity) || 0;

    const scoreB =
      Number.parseFloat(b.averageSimilarity) || 0;

    return scoreB - scoreA;
  });

  const pairChecks = [];

  const firstIdRecords =
    referenceResults[0].gameIdRecords;

  const secondIdRecords =
    referenceResults[1].gameIdRecords;

  for (const firstRecord of firstIdRecords) {
    for (const secondRecord of secondIdRecords) {
      const first = fixtures.find(
        fixture =>
          String(fixture.eventId) ===
          String(firstRecord.eventId)
      );

      const second = fixtures.find(
        fixture =>
          String(fixture.eventId) ===
          String(secondRecord.eventId)
      );

      if (!first || !second) continue;

      const home = compareTeamNames(
        first.home,
        second.home,
        first.league
      );

      const away = compareTeamNames(
        first.away,
        second.away,
        first.league
      );

      const averageScore =
        (home.score + away.score) / 2;

      pairChecks.push({
        first: diagnosticFixture(first),
        second: diagnosticFixture(second),

        sameSport:
          first.sport === second.sport,

        sameDate:
          first.date === second.date,

        exactKickoff:
          first.kickoff === second.kickoff,

        sameCompetition:
          sameCompetition(first, second),

        homeSimilarity:
          `${Math.round(home.score * 100)}%`,

        awaySimilarity:
          `${Math.round(away.score * 100)}%`,

        averageSimilarity:
          `${Math.round(averageScore * 100)}%`,

        passesExistingMinimum:
          Math.min(home.score, away.score) >= 0.78 &&
          averageScore >= 0.84,

        reachesPotentialThreshold:
          Math.min(home.score, away.score) >= 0.90 &&
          averageScore >= 0.92,

        homeMatchMethod: home.method,
        awayMatchMethod: away.method
      });
    }
  }

  return {
    description:
      "Diagnostic investigation of the two user-supplied SportyBet basketball listings. These checks do not change scanner matching results.",

    referenceDate,
    referenceSport,

    references: referenceResults,

    gameIdPairChecks: pairChecks,

    nameCandidatePairChecks:
      nameCandidatePairChecks.slice(0, 20)
  };
}

/* -------------------------------------------------------
   RESPONSE HELPERS
------------------------------------------------------- */

function cleanFixture(fixture) {
  const {
    home_normalized,
    away_normalized,
    league_normalized,
    ...visible
  } = fixture;

  return visible;
}

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(body)
  };
}

/* -------------------------------------------------------
   SUPABASE AUTHORIZATION
------------------------------------------------------- */

async function authorizeRequest(event) {
  const headers = event?.headers || {};

  const authorization =
    headers.authorization ||
    headers.Authorization ||
    "";

  const match = String(authorization).match(/^Bearer\s+(.+)$/i);
  const accessToken = match?.[1]?.trim();

  if (!accessToken) {
    return {
      ok: false,
      response: jsonResponse(401, {
        ok: false,
        error: "A valid login session is required."
      })
    };
  }

  const supabaseUrl = String(
    process.env.SUPABASE_URL || ""
  ).replace(/\/+$/, "");

  const publishableKey = String(
    process.env.SUPABASE_PUBLISHABLE_KEY || ""
  ).trim();

  if (!supabaseUrl || !publishableKey) {
    return {
      ok: false,
      response: jsonResponse(503, {
        ok: false,
        error: "Authentication is not configured on the server."
      })
    };
  }

  let userResponse;

  try {
    userResponse = await fetch(
      `${supabaseUrl}/auth/v1/user`,
      {
        method: "GET",
        headers: {
          apikey: publishableKey,
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json"
        },
        signal: AbortSignal.timeout(15000)
      }
    );
  } catch {
    return {
      ok: false,
      response: jsonResponse(503, {
        ok: false,
        error: "Could not verify the login session. Please try again."
      })
    };
  }

  if (!userResponse.ok) {
    return {
      ok: false,
      response: jsonResponse(401, {
        ok: false,
        error: "Your login session is invalid or has expired. Please sign in again."
      })
    };
  }

  let user;

  try {
    user = await userResponse.json();
  } catch {
    return {
      ok: false,
      response: jsonResponse(401, {
        ok: false,
        error: "The login session could not be verified."
      })
    };
  }

  if (!user?.id) {
    return {
      ok: false,
      response: jsonResponse(401, {
        ok: false,
        error: "The login session could not be verified."
      })
    };
  }

  const profileUrl = new URL(
    `${supabaseUrl}/rest/v1/profiles`
  );

  profileUrl.searchParams.set("id", `eq.${user.id}`);
  profileUrl.searchParams.set(
    "select",
    "id,role,approval_status"
  );

  let profileResponse;

  try {
    profileResponse = await fetch(profileUrl.toString(), {
      method: "GET",
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    return {
      ok: false,
      response: jsonResponse(503, {
        ok: false,
        error: "Could not verify your account approval. Please try again."
      })
    };
  }

  if (!profileResponse.ok) {
    return {
      ok: false,
      response: jsonResponse(403, {
        ok: false,
        error: "Your account profile could not be verified."
      })
    };
  }

  let profiles;

  try {
    profiles = await profileResponse.json();
  } catch {
    profiles = [];
  }

  const profile = Array.isArray(profiles)
    ? profiles[0]
    : null;

  if (!profile || String(profile.id) !== String(user.id)) {
    return {
      ok: false,
      response: jsonResponse(403, {
        ok: false,
        error: "Your account profile is not available."
      })
    };
  }

  const role = String(profile.role || "").toLowerCase();
  const approvalStatus = String(
    profile.approval_status || ""
  ).toLowerCase();

  if (
    !["user", "admin"].includes(role) ||
    approvalStatus !== "approved"
  ) {
    return {
      ok: false,
      response: jsonResponse(403, {
        ok: false,
        error: "Your account has not been approved to use the scanner."
      })
    };
  }

  return {
    ok: true,
    accessToken,
    user: {
      id: user.id,
      role,
      approval_status: approvalStatus
    }
  };
}

/* -------------------------------------------------------
   MAIN SCANNER
------------------------------------------------------- */

export const handler = async event => {
  const startedAt = Date.now();
  let stage = "request validation";

  if (event.httpMethod !== "POST") {
    return jsonResponse(405, {
      ok: false,
      error: "Use POST to scan SportyBet Ghana fixtures."
    });
  }

  try {
    /* -----------------------------------------------
       VERIFY LOGIN AND ACCOUNT APPROVAL
    ----------------------------------------------- */

    stage = "verifying Supabase login and account approval";

    const authorization = await authorizeRequest(event);

    if (!authorization.ok) {
      return authorization.response;
    }

    const accessToken = authorization.accessToken;

    stage = "reading request";

    const body = JSON.parse(event.body || "{}");
    const date = String(body.date || "");

    const requestedSports = Array.isArray(body.sports)
      ? body.sports
      : Object.keys(SPORT_NAMES);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return jsonResponse(400, {
        ok: false,
        error: "A valid fixture date in YYYY-MM-DD format is required."
      });
    }

    const validSports = [
      ...new Set(
        requestedSports.filter(
          sport => Object.hasOwn(SPORT_NAMES, sport)
        )
      )
    ];

    if (validSports.length === 0) {
      return jsonResponse(400, {
        ok: false,
        error: "Select at least one supported sport."
      });
    }

    stage = "connecting Netlify Blobs";

    connectLambda(event);

    const store = getStore(STORE_NAME);
    const historicalStore = getStore(
      HISTORICAL_STORE_NAME
    );

    /* -----------------------------------------------
       LOAD LIVE CATALOGUE
    ----------------------------------------------- */

    let loaded = null;

    let catalogue = {
      events: [],
      catalogueEventsReceived: 0,
      duplicateEventRowsRemoved: 0,
      pagesLoaded: 0,
      paginationComplete: false,
      savedAt: 0,
      savedAtISO: null
    };

    let catalogueError = null;

    stage = "loading SportyBet catalogue";

    try {
      loaded = await loadCatalogue();
      catalogue = loaded.catalogue;
    } catch (error) {
      catalogueError = error?.message || String(error);

      loaded = {
        catalogue,
        cacheStatus: "unavailable",
        cacheAgeSeconds: null,
        warning:
          `Live catalogue unavailable. ${catalogueError}`
      };
    }

    /* -----------------------------------------------
       UPDATE ROLLING HISTORY
    ----------------------------------------------- */

    stage = "updating rolling historical archive";

    let history = {
      savedAt: 0,
      savedAtISO: null,
      window: getHistoryDateRange(),
      dates: {}
    };

    let rollingHistoryWarning = null;

    try {
      history = await updateHistory(
        store,
        catalogue.events
      );
    } catch (error) {
      rollingHistoryWarning =
        `Rolling history could not be updated: ${error?.message || String(error)}`;
    }

    /* -----------------------------------------------
       CHECK DATE-SPECIFIC HISTORICAL ARCHIVES
    ----------------------------------------------- */

    stage = "checking date-specific historical archives";

    let archiveRead = await readHistoricalArchives(
      historicalStore,
      date,
      validSports,
      { allowEmpty: false }
    );

    const initiallyMissingSports = [
      ...archiveRead.missing
    ];

    const initiallyEmptySports = [
      ...archiveRead.empty
    ];

    let refresh = {
      attempted: false,
      succeeded: false,
      status: "not_needed",
      message: null
    };

    /* -----------------------------------------------
       REFRESH MISSING OR EMPTY ARCHIVES
    ----------------------------------------------- */

    if (archiveRead.missing.length > 0) {
      stage = "refreshing missing or empty historical archives";

      try {
        refresh = await refreshHistoricalArchives(
          event,
          date,
          archiveRead.missing,
          accessToken
        );
      } catch (error) {
        refresh = {
          attempted: true,
          succeeded: false,
          status: "failed",
          message: error?.message || String(error)
        };
      }

      stage = "rereading historical archives";

      archiveRead = await readHistoricalArchives(
        historicalStore,
        date,
        validSports,
        { allowEmpty: true }
      );
    }

    /* -----------------------------------------------
       NORMALIZE HISTORICAL FIXTURES
    ----------------------------------------------- */

    stage = "normalizing historical fixtures";

    const historical = buildHistoricalFixtures(
      archiveRead.found,
      validSports,
      date
    );

    /* -----------------------------------------------
       MERGE ALL AVAILABLE DATE DATA
    ----------------------------------------------- */

    stage = "loading selected date from all sources";

    const liveDateEvents = catalogue.events.filter(
      fixture => fixture.date === date
    );

    const rollingBucket = history.dates?.[date];

    const rollingDateEvents =
      Array.isArray(rollingBucket?.events)
        ? rollingBucket.events
        : [];

    /* -----------------------------------------------
       RECOVER THE TWO TARGETED HISTORICAL EVENTS
    ----------------------------------------------- */

    const referenceRecovery = await recoverReferenceFixtures(
      date,
      validSports,
      [
        ...rollingDateEvents,
        ...historical.fixtures,
        ...liveDateEvents
      ]
    );

    const allArchivedEvents = [
      ...rollingDateEvents,
      ...historical.fixtures,
      ...referenceRecovery.recovered
    ];

    const mergedDateEvents = mergeDateEvents(
      allArchivedEvents,
      liveDateEvents
    );

    const uniqueDateResult = uniqueByEventId(
      mergedDateEvents
    );

    const uniqueDateEvents = uniqueDateResult.events;

    /* -----------------------------------------------
       FILTER SELECTED REAL AND SIMULATED FIXTURES
    ----------------------------------------------- */

    const selectedReal = uniqueDateEvents.filter(
      fixture =>
        fixture.fixture_type === "real" &&
        validSports.includes(fixture.sport)
    );

    const selectedSimulated = uniqueDateEvents.filter(
      fixture =>
        fixture.fixture_type === "simulated" &&
        validSports.includes(fixture.sport)
    );

    const virtualCount = uniqueDateEvents.filter(
      fixture =>
        fixture.fixture_type === "virtual" &&
        validSports.includes(fixture.sport)
    ).length;

    /* -----------------------------------------------
       SORT FIXTURES BY KICKOFF
    ----------------------------------------------- */

    const sortedReal = sortFixturesByKickoff(selectedReal);
    const sortedSimulated = sortFixturesByKickoff(
      selectedSimulated
    );

    /* -----------------------------------------------
       COMPARE FIXTURES
    ----------------------------------------------- */

    stage = "preparing fixture results";

    const fixtures = sortedReal.map(cleanFixture);

    const simulatedFixtures = sortedSimulated.map(
      cleanFixture
    );

    stage = "comparing fixtures";

    const comparisons = compareFixtures(sortedReal);

    /* -----------------------------------------------
       REFERENCE GAME DIAGNOSTICS
    ----------------------------------------------- */

    stage = "checking reference Game IDs";

    const referenceGameDiagnostics =
      inspectReferenceGames(uniqueDateEvents);

    /* -----------------------------------------------
       SORT COMPARISON RESULTS BY KICKOFF
    ----------------------------------------------- */

    const sortedVerified = sortFixturesByKickoff(
      comparisons.verified.map(item => ({
        ...item,
        home: item.first.home,
        away: item.first.away
      }))
    );

    const sortedPotential = sortFixturesByKickoff(
      comparisons.potential.map(item => ({
        ...item,
        home: item.first.home,
        away: item.first.away
      }))
    );

    const sortedReview = sortFixturesByKickoff(
      comparisons.review.map(item => ({
        ...item,
        home: item.first.home,
        away: item.first.away
      }))
    );

    // Restore the original comparison item shape after sorting.
    const comparisonSort = items =>
      [...items].sort(
        (a, b) => Number(a.kickoff || 0) - Number(b.kickoff || 0)
      );

    const verifiedResults = comparisonSort(comparisons.verified);
    const potentialResults = comparisonSort(comparisons.potential);
    const reviewResults = comparisonSort(comparisons.review);

    /* -----------------------------------------------
       BUILD SOURCE AND ARCHIVE STATUS
    ----------------------------------------------- */

    stage = "building response";

    const historicalSportsFound = Object.keys(
      archiveRead.found
    );

    const historicalSportsMissing = [
      ...archiveRead.missing
    ];

    const historicalSportsEmpty = [
      ...archiveRead.empty
    ];

    const historicalArchiveAvailable =
      historicalSportsFound.length > 0;

    const historicalArchiveComplete =
      historicalSportsMissing.length === 0;

    const historicalArchiveFixtureCount =
      historical.fixtures.length;

    const rollingHistoryAvailable =
      rollingDateEvents.length > 0;

    const historyAvailable =
      historicalArchiveAvailable ||
      rollingHistoryAvailable;

    let fixtureDataSource = "no_data";

    const sourceFlags = [];

    if (historicalArchiveAvailable) {
      sourceFlags.push("historical_archive");
    }

    if (rollingHistoryAvailable) {
      sourceFlags.push("rolling_history");
    }

    if (liveDateEvents.length > 0) {
      sourceFlags.push("live_catalogue");
    }

    if (referenceRecovery.recovered.length > 0) {
      sourceFlags.push("reference_event_lookup");
    }

    if (sourceFlags.length === 1) {
      fixtureDataSource = sourceFlags[0];
    } else if (sourceFlags.length > 1) {
      fixtureDataSource = "combined_sources";
    }

    let historyStatus = "not_available";

    if (
      historicalArchiveComplete &&
      historicalSportsEmpty.length === 0
    ) {
      historyStatus = "complete";
    } else if (historicalArchiveAvailable) {
      historyStatus = "partially_available";
    } else if (rollingHistoryAvailable) {
      historyStatus = "rolling_history_only";
    }

    const historicalLastUpdatedValues =
      historicalSportsFound
        .map(sport => {
          const record = archiveRead.found[sport];

          return record?.savedAtISO ||
            (record?.savedAt
              ? new Date(record.savedAt).toISOString()
              : null);
        })
        .filter(Boolean)
        .sort();

    const historicalLastUpdated =
      historicalLastUpdatedValues.length
        ? historicalLastUpdatedValues[
            historicalLastUpdatedValues.length - 1
          ]
        : null;

    const warnings = [];

    if (loaded.warning) {
      warnings.push(loaded.warning);
    }

    if (catalogueError) {
      warnings.push(
        `Live catalogue unavailable: ${catalogueError}`
      );
    }

    if (rollingHistoryWarning) {
      warnings.push(rollingHistoryWarning);
    }

    if (refresh.message) {
      warnings.push(
        `Historical archive refresh failed: ${refresh.message}`
      );
    }

    if (historicalSportsMissing.length > 0) {
      warnings.push(
        `Historical archives remain unavailable for: ${historicalSportsMissing.join(", ")}.`
      );
    }

    if (historicalSportsEmpty.length > 0) {
      warnings.push(
        `Historical archives were refreshed but contained zero events for: ${historicalSportsEmpty.join(", ")}.`
      );
    }

    if (referenceRecovery.failed.length > 0) {
      warnings.push(
        `One or more targeted historical event lookups failed: ${referenceRecovery.failed.map(item => item.eventId).join(", ")}.`
      );
    }

    const historyFixtureCount =
      rollingDateEvents.length;

    return jsonResponse(200, {
      ok: true,

      source: "SportyBet Ghana direct catalogue and historical results",
      source_verified: true,

      date,

      selected_bookmakers: ["sportybet_gh"],
      selected_sports: validSports,

      total_fixtures: fixtures.length,

      catalogue_events_received:
        catalogue.catalogueEventsReceived ??
        catalogue.events.length,

      unique_catalogue_events:
        catalogue.events.length,

      duplicate_event_rows_removed:
        catalogue.duplicateEventRowsRemoved ?? 0,

      verified_count: verifiedResults.length,
      potential_count: potentialResults.length,
      review_count: reviewResults.length,

      searches_requested: 1,
      searches_completed: 1,
      searches_failed: 0,

      comparison_performed: true,

      pagination_complete:
        catalogue.paginationComplete === true,

      pages_loaded: catalogue.pagesLoaded ?? 0,

      simulated_fixture_count:
        simulatedFixtures.length,

      virtual_events_excluded: virtualCount,

      fixture_sort_order: "kickoff_ascending",
      fixture_timezone: "Africa/Accra",

      /* -------------------------------------------
         COMPARISON DIAGNOSTICS
      ------------------------------------------- */

      comparison_diagnostics: comparisons.diagnostics,

      /* -------------------------------------------
         REFERENCE GAME DIAGNOSTICS
      ------------------------------------------- */

      reference_game_diagnostics:
        referenceGameDiagnostics,

      /* -------------------------------------------
         TARGETED REFERENCE EVENT RECOVERY
      ------------------------------------------- */

      reference_event_recovery: {
        attempted: referenceRecovery.attempted,
        recovered_count: referenceRecovery.recovered.length,
        recovered_event_ids: referenceRecovery.recovered.map(
          fixture => fixture.eventId
        ),
        already_available_event_ids:
          referenceRecovery.alreadyAvailable,
        checks: referenceRecovery.checks,
        failures: referenceRecovery.failed
      },

      /* -------------------------------------------
         ROLLING HISTORY STATUS
      ------------------------------------------- */

      history_enabled: true,

      history_window_days: {
        past: HISTORY_DAYS_PAST,
        future: HISTORY_DAYS_FUTURE
      },

      history_date_available: historyAvailable,

      history_status: historyStatus,

      history_fixtures_found: historyFixtureCount,

      history_last_updated:
        rollingBucket?.savedAtISO || null,

      history_window: history.window,

      /* -------------------------------------------
         DATE-SPECIFIC ARCHIVE STATUS
      ------------------------------------------- */

      historical_archive_enabled: true,

      historical_archive_store:
        HISTORICAL_STORE_NAME,

      historical_archive_status:
        historicalArchiveComplete
          ? historicalSportsEmpty.length > 0
            ? "complete_but_empty_sport_archives"
            : "complete"
          : historicalArchiveAvailable
            ? "partial"
            : "unavailable",

      historical_archive_complete:
        historicalArchiveComplete,

      historical_archive_requested_sports:
        validSports,

      historical_archive_found_sports:
        historicalSportsFound,

      historical_archive_missing_sports:
        historicalSportsMissing,

      historical_archive_initially_missing_sports:
        initiallyMissingSports,

      historical_archive_initially_empty_sports:
        initiallyEmptySports,

      historical_archive_empty_sports:
        historicalSportsEmpty,

      historical_archive_fixture_count:
        historicalArchiveFixtureCount,

      historical_archive_duplicates_removed:
        historical.duplicatesRemoved,

      historical_archive_last_updated:
        historicalLastUpdated,

      historical_archive_sport_details:
        historical.archiveStats,

      historical_refresh_attempted:
        refresh.attempted,

      historical_refresh_succeeded:
        refresh.succeeded,

      historical_refresh_status:
        refresh.status,

      historical_refresh_message:
        refresh.message,

      historical_archive_read_errors:
        archiveRead.errors,

      /* -------------------------------------------
         COMBINED FIXTURE SOURCE
      ------------------------------------------- */

      fixture_data_source: fixtureDataSource,

      live_catalogue_fixtures_for_date:
        liveDateEvents.length,

      rolling_history_fixtures_for_date:
        rollingDateEvents.length,

      combined_unique_fixtures_for_date:
        uniqueDateEvents.length,

      combined_duplicate_event_ids_removed:
        uniqueDateResult.duplicatesRemoved,

      /* -------------------------------------------
         CATALOGUE CACHE STATUS
      ------------------------------------------- */

      cache_status: loaded.cacheStatus,

      cache_age_seconds:
        loaded.cacheAgeSeconds,

      catalogue_last_updated:
        catalogue.savedAtISO || null,

      cache_warning: loaded.warning,

      processing_time_ms:
        Date.now() - startedAt,

      verified: verifiedResults,
      potential: potentialResults,
      review: reviewResults,

      fixtures,
      simulated_fixtures: simulatedFixtures,

      errors: warnings
    });

  } catch (error) {
    const message = error?.message || String(error);

    console.error(
      "SIAW FIXTURE FINDER scan error:",
      stage,
      message
    );

    return jsonResponse(502, {
      ok: false,
      stage,
      error: message,
      processing_time_ms: Date.now() - startedAt
    });
  }
};
