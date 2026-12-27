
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

/*
 * Keep the first occurrence of each event ID.
 * This is catalogue-row deduplication, not match comparison.
 */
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
  "team"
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

function competitionIsWomen's(competition) {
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

  /*
   * Gender wording is ignored only when the competition itself
   * identifies the category as women's. This prevents a men's
   * team from matching a women's team in a mixed context.
   */
  if (competitionIsWomen's(competition)) {
    words = words.filter(word => !GENDER_WORDS.has(word));
  }

  return words;
}

function coreTeamTokens(name, competition) {
  let words = teamTokens(name, competition);

  /*
   * Geographical suffixes are removed only from the end.
   * This supports examples such as Vikingur Reykjavik/Vikingur
   * and Belgrano de Cordoba/Belgrano.
   */
  while (
    words.length > 1 &&
    GEOGRAPHIC_SUFFIXES.has(words[words.length - 1])
  ) {
    words.pop();
  }

  if (
    words.length > 2 &&
    words[words.length - 2] === "de" &&
    GEOGRAPHIC_SUFFIXES.has(words[words.length - 1])
  ) {
    words.splice(words.length - 2, 2);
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

/*
 * A lightweight phonetic key.
 * It groups common consonant variations and ignores vowels
 * after the first character. It is a supporting signal, not
 * proof that two clubs are identical.
 */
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

  /*
   * Similarity is based on actual character, token and
   * phonetic relationships. There is no name-length-only score.
   */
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

        // Separate event IDs are mandatory for match comparison.
        if (first.eventId === second.eventId) continue;

        // Never compare reversed home/away positions.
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

        /*
         * Both teams must independently meet the minimum.
         * One strong team match cannot compensate for a weak
         * or unrelated opposing team.
         */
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
            homeSimilarity: "100%",
            awaySimilarity: "100%",
            confidence: "100%",
            reason:
              "Identical team names, same competition, date and exact kickoff, but separate event IDs. Check for duplicate catalogue entries."
          };

          verified.push(item);
          continue;
        }

        /*
         * Do not create a review item from weak similarity.
         * This removes the old 70% name-length false-positive
         * route.
         */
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

      // Unique fixture rows after same-ID removal.
      total_fixtures: fixtures.length,

      // Catalogue diagnostics.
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
      pagination_complete: catalogue.paginationComplete,
      pages_loaded: catalogue.pagesLoaded,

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
