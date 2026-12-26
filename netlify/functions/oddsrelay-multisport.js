
import { connectLambda, getStore } from "@netlify/blobs";

const SPORTYBET_URL =
  "https://www.sportybet.com/api/gh/factsCenter/wapConfigurableEventsByOrder";

const PRODUCT_ID = 3;
const PAGE_SIZE = 200;
const MAX_PAGES = 20;
const PAGE_DELAY_MS = 350;

const CACHE_TTL_MS = 5 * 60 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 10 * 60 * 1000;

const CACHE_KEY = "sportybet-ghana-catalogue-v2";
const COOLDOWN_KEY = "sportybet-ghana-cooldown-v1";
const STORE_NAME = "siaw-fixture-finder-cache";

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

function getDate(timestamp) {
  const date = new Date(Number(timestamp));

  if (!Number.isFinite(date.getTime())) {
    return null;
  }

  return date.toISOString().slice(0, 10);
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
  const events = [];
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
          events.push(fixture);
        }
      }
    }

    if (data.moreEvents === false || data.moreEvents !== true) {
      paginationComplete = true;
      break;
    }
  }

  if (!paginationComplete) {
    throw new Error(
      `Catalogue pagination did not finish within ${MAX_PAGES} pages. The scan was stopped to avoid returning an incomplete catalogue as complete.`
    );
  }

  return {
    events,
    pagesLoaded,
    paginationComplete
  };
}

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

      await clearCooldown(store);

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

function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;

  const aa = a.split(" ");
  const bb = b.split(" ");

  const setA = new Set(aa);
  const setB = new Set(bb);

  let intersection = 0;

  for (const word of setA) {
    if (setB.has(word)) intersection++;
  }

  const union = new Set([...setA, ...setB]).size;

  const tokenScore = union
    ? intersection / union
    : 0;

  const maxLength = Math.max(a.length, b.length);
  const minLength = Math.min(a.length, b.length);

  if (!maxLength) return 0;

  const lengthScore = minLength / maxLength;

  return Math.max(
    tokenScore,
    lengthScore * (minLength >= 5 ? 0.75 : 0.5)
  );
}

function sameCompetition(a, b) {
  if (a.league_id && b.league_id) {
    return a.league_id === b.league_id;
  }

  return Boolean(
    a.league_normalized &&
    a.league_normalized === b.league_normalized
  );
}

function compareFixtures(fixtures) {
  const verified = [];
  const potential = [];
  const review = [];

  // First group by sport, date and exact kickoff.
  // Competition is checked separately to preserve the
  // original fallback rule when one league ID is missing.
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

        if (first.eventId === second.eventId) continue;
        if (!sameCompetition(first, second)) continue;

        const homeSimilarity = similarity(
          first.home_normalized,
          second.home_normalized
        );

        const awaySimilarity = similarity(
          first.away_normalized,
          second.away_normalized
        );

        if (
          homeSimilarity < 0.70 ||
          awaySimilarity < 0.70
        ) {
          continue;
        }

        const key = [first.eventId, second.eventId]
          .sort()
          .join("|");

        if (seen.has(key)) continue;
        seen.add(key);

        const exactNames =
          first.home_normalized === second.home_normalized &&
          first.away_normalized === second.away_normalized;

        const confidence = Math.round(
          ((homeSimilarity + awaySimilarity) / 2) * 100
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
          homeSimilarity: `${Math.round(homeSimilarity * 100)}%`,
          awaySimilarity: `${Math.round(awaySimilarity * 100)}%`,
          confidence: `${confidence}%`,
          reason: exactNames
            ? "Same teams, competition, date and exact kickoff, but separate SportyBet event IDs. Check whether these are duplicate catalogue entries."
            : "Similar home and away names, same competition, date and exact kickoff, with separate SportyBet event IDs. Manual confirmation is required."
        };

        if (exactNames && confidence === 100) {
          verified.push(item);
        } else if (confidence >= 85) {
          potential.push(item);
        } else {
          review.push(item);
        }
      }
    }
  }

  return { verified, potential, review };
}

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

    const validSports = requestedSports.filter(
      sport => Object.hasOwn(SPORT_NAMES, sport)
    );

    if (validSports.length === 0) {
      return jsonResponse(400, {
        ok: false,
        error: "Select at least one supported sport."
      });
    }

    stage = "connecting Netlify Blobs";
    connectLambda(event);

    stage = "loading SportyBet catalogue";
    const loaded = await loadCatalogue();
    const catalogue = loaded.catalogue;

    stage = "filtering selected date and sports";

    const dateEvents = catalogue.events.filter(
      fixture => fixture.date === date
    );

    const selectedReal = dateEvents.filter(
      fixture =>
        fixture.fixture_type === "real" &&
        validSports.includes(fixture.sport)
    );

    const selectedSimulated = dateEvents.filter(
      fixture =>
        fixture.fixture_type === "simulated" &&
        validSports.includes(fixture.sport)
    );

    const virtualCount = dateEvents.filter(
      fixture => fixture.fixture_type === "virtual"
    ).length;

    stage = "preparing fixture results";

    const fixtures = selectedReal.map(cleanFixture);
    const simulatedFixtures = selectedSimulated.map(cleanFixture);

    stage = "comparing fixtures";

    const comparisons = compareFixtures(selectedReal);

    stage = "building response";

    return jsonResponse(200, {
      ok: true,
      source: "SportyBet Ghana direct catalogue",
      source_verified: true,
      date,
      selected_bookmakers: ["sportybet_gh"],
      selected_sports: validSports,
      total_fixtures: fixtures.length,
      verified_count: comparisons.verified.length,
      potential_count: comparisons.potential.length,
      review_count: comparisons.review.length,
      searches_requested: 1,
      searches_completed: 1,
      searches_failed: 0,
      comparison_performed: true,
      pagination_complete: catalogue.paginationComplete,
      pages_loaded: catalogue.pagesLoaded,
      catalogue_events_received: catalogue.events.length,
      simulated_fixture_count: simulatedFixtures.length,
      virtual_events_excluded: virtualCount,
      cache_status: loaded.cacheStatus,
      cache_age_seconds: loaded.cacheAgeSeconds,
      catalogue_last_updated: catalogue.savedAtISO,
      cache_warning: loaded.warning,
      processing_time_ms: Date.now() - startedAt,
      verified: comparisons.verified,
      potential: comparisons.potential,
      review: comparisons.review,
      fixtures,
      simulated_fixtures: simulatedFixtures,
      errors: loaded.warning ? [loaded.warning] : []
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
