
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
  // Ghana uses UTC+0, so UTC calendar dates match Ghana dates.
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

  for (const fixture of observedEvents) {
    if (!fixture?.date || !fixture?.eventId) continue;

    if (!isWithinHistoryWindow(fixture.date, range)) {
      continue;
    }

    if (!dates[fixture.date]) {
      dates[fixture.date] = {
        savedAt: 0,
        savedAtISO: null,
        events: []
      };
    }

    const bucket = dates[fixture.date];

    const existing = Array.isArray(bucket.events)
      ? bucket.events
      : [];

    const merged = new Map();

    for (const event of existing) {
      if (event?.eventId) {
        merged.set(String(event.eventId), event);
      }
    }

    for (const event of observedEvents) {
      if (
        event?.date === fixture.date &&
        event?.eventId
      ) {
        merged.set(String(event.eventId), event);
      }
    }

    const savedAt = Date.now();

    dates[fixture.date] = {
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

  // Current catalogue observations take priority.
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
  sports
) {
  const found = {};
  const missing = [];
  const errors = [];

  for (const sport of sports) {
    const key = `results/${date}/${sport}.json`;

    try {
      const record = await historicalStore.get(key, {
        type: "json"
      });

      if (validHistoricalArchive(record, date, sport)) {
        found[sport] = record;
      } else {
        missing.push(sport);
      }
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
    errors
  };
}

async function refreshHistoricalArchives(event, date, sports) {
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
      "Accept": "application/json"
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

/*
 * The historical archive has a different record shape from the live
 * catalogue. Convert its events into the scanner's standard fixture shape.
 *
 * The selected archive sport is authoritative. This is important because
 * Rugby League and Rugby Union share SportyBet's sport ID.
 */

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

  // Prevent records from another calendar date entering this scan.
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

    // Use the archive's selected sport, not the shared SportyBet sport ID.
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

function compareFixtures(fixtures) {
  const verified = [];
  const potential = [];
  const review = [];

  const groups = new Map();

  for (const fixture of fixtures) {
    const key = [
      fixture.sport,
      fixture.date,
      fixture.kickoff
    ].join("|");

    if (!groups.has(key)) {
      groups.set(key, []);
    }

    groups.get(key).push(fixture);
  }

  const seen = new Set();

  for (const group of groups.values()) {
    if (group.length < 2) continue;

    for (let i = 0; i < group.length; i++) {
      const first = group[i];

      for (let j = i + 1; j < group.length; j++) {
        const second = group[j];

        if (!first.eventId || !second.eventId) continue;
        if (first.eventId === second.eventId) continue;
        if (!sameCompetition(first, second)) continue;

        const pairKey = [first.eventId, second.eventId]
          .sort()
          .join("|");

        if (seen.has(pairKey)) continue;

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
          potential.push(item);
        } else {
          review.push(item);
        }
      }
    }
  }

  return {
    verified,
    potential,
    review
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
      validSports
    );

    const initiallyMissingSports = [
      ...archiveRead.missing
    ];

    let refresh = {
      attempted: false,
      succeeded: false,
      status: "not_needed",
      message: null
    };

    /* -----------------------------------------------
       REFRESH ONLY MISSING OR INVALID ARCHIVES
    ----------------------------------------------- */

    if (archiveRead.missing.length > 0) {
      stage = "refreshing missing historical archives";

      try {
        refresh = await refreshHistoricalArchives(
          event,
          date,
          archiveRead.missing
        );
      } catch (error) {
        refresh = {
          attempted: true,
          succeeded: false,
          status: "failed",
          message: error?.message || String(error)
        };
      }

      // Always reread after a refresh attempt. Some sports may
      // have been saved successfully even if another sport failed.
      stage = "rereading historical archives";

      archiveRead = await readHistoricalArchives(
        historicalStore,
        date,
        validSports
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

    const allArchivedEvents = [
      ...rollingDateEvents,
      ...historical.fixtures
    ];

    // Merge by event ID. Live catalogue data takes priority,
    // while both archive sources preserve older event IDs.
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
       COMPARE FIXTURES
    ----------------------------------------------- */

    stage = "preparing fixture results";

    const fixtures = selectedReal.map(cleanFixture);
    const simulatedFixtures = selectedSimulated.map(
      cleanFixture
    );

    stage = "comparing fixtures";

    const comparisons = compareFixtures(selectedReal);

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

    if (sourceFlags.length === 1) {
      fixtureDataSource = sourceFlags[0];
    } else if (sourceFlags.length > 1) {
      fixtureDataSource = "combined_sources";
    }

    let historyStatus = "not_available";

    if (historicalArchiveComplete) {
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

      verified_count: comparisons.verified.length,
      potential_count: comparisons.potential.length,
      review_count: comparisons.review.length,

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
          ? "complete"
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

      verified: comparisons.verified,
      potential: comparisons.potential,
      review: comparisons.review,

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
