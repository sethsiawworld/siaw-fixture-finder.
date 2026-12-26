
const BASE_URL = "https://api.managebetcodes.app/v1";

const BOOKMAKERS = {
  sportybet_gh: "sportybet_gh",
  footballcom_gh: "footballcom_gh"
};

const SPORTS = {
  football: "football",
  soccer: "football",
  basketball: "basketball",
  american_football: "american_football",
  baseball: "baseball",
  cricket: "cricket",
  ice_hockey: "ice_hockey",
  rugby_league: "rugby_league",
  rugby_union: "rugby_union",
  tennis: "tennis"
};

const BATCH_SIZE = 20;
const EVENT_LIMIT = 10;
const MAX_CATALOGUE_PAGES = 10;
const MAX_EVENT_PAGES = 10;
const REQUEST_TIMEOUT_MS = 10000;
const FUNCTION_BUDGET_MS = 22000;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};

function reply(statusCode, body) {
  return {
    statusCode,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  };
}

function parseInput(event) {
  let input = {};

  if (event.body) {
    try {
      input = JSON.parse(event.body);
    } catch {
      throw new Error("Request body must contain valid JSON.");
    }
  }

  const params = event.queryStringParameters || {};

  return {
    date: input.date || params.date,
    bookmakers: input.bookmakers || params.bookmakers || "both",
    sports: input.sports || params.sports || Object.keys(SPORTS)
  };
}

function normalizeBookmakers(value) {
  if (value === "both" || value === "all") {
    return Object.keys(BOOKMAKERS);
  }

  const values = Array.isArray(value)
    ? value
    : String(value).split(",");

  return [...new Set(values.map(v => String(v).trim()))]
    .filter(v => BOOKMAKERS[v]);
}

function normalizeSports(value) {
  const values = Array.isArray(value)
    ? value
    : String(value).split(",");

  return [...new Set(values
    .map(v => SPORTS[String(v).trim().toLowerCase()])
    .filter(Boolean))];
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function isQuotaError(status, message) {
  const text = String(message || "").toLowerCase();

  return status === 429 ||
    status === 403 ||
    /daily data limit|daily limit|quota exhausted|data cap|free_trial_exhausted|regular_data_cap_reached|search_quota_exhausted|plan_required/.test(text);
}

function errorMessage(payload, fallback) {
  if (!payload) return fallback;

  if (typeof payload.error === "string") {
    return payload.error;
  }

  if (payload.error?.message) {
    return payload.error.message;
  }

  if (payload.message) {
    return payload.message;
  }

  return fallback;
}

async function mbcRequest(path, options = {}) {
  const key = process.env.MBC_API_KEY;

  if (!key) {
    throw new Error("MBC_API_KEY is missing from Netlify environment variables.");
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );

  try {
    const response = await fetch(`${BASE_URL}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        "X-API-Key": key,
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });

    const raw = await response.text();

    let payload;

    try {
      payload = raw ? JSON.parse(raw) : {};
    } catch {
      payload = { message: raw };
    }

    if (!response.ok) {
      const message = errorMessage(
        payload,
        `Manage Bet Codes returned HTTP ${response.status}.`
      );

      const error = new Error(message);
      error.status = response.status;
      error.payload = payload;
      error.quota = isQuotaError(response.status, message);

      throw error;
    }

    return payload;
  } finally {
    clearTimeout(timer);
  }
}

function makeTaskKey(bookmaker, sport) {
  return `${bookmaker}:${sport}`;
}

async function getLeagues(bookmaker, sport, deadline) {
  const leagues = [];
  let offset = 0;
  let snapshot = null;

  for (let page = 0; page < MAX_CATALOGUE_PAGES; page++) {
    if (Date.now() >= deadline) {
      throw new Error("Function time budget reached while loading leagues.");
    }

    const params = new URLSearchParams({
      bookmaker,
      sport,
      limit: "200",
      offset: String(offset)
    });

    if (snapshot) {
      params.set("snapshot", snapshot);
    }

    const payload = await mbcRequest(
      `/leagues?${params.toString()}`
    );

    const rows = Array.isArray(payload.leagues)
      ? payload.leagues
      : [];

    leagues.push(...rows);

    if (!payload.has_more || payload.next_offset == null) {
      break;
    }

    const nextOffset = Number(payload.next_offset);

    if (!Number.isFinite(nextOffset) || nextOffset <= offset) {
      break;
    }

    offset = nextOffset;
    snapshot = payload.snapshot || snapshot;
  }

  const unique = new Map();

  for (const league of leagues) {
    if (!league?.league_id) continue;

    unique.set(String(league.league_id), league);
  }

  return [...unique.values()];
}

function extractEvents(result) {
  if (Array.isArray(result?.events)) {
    return result.events;
  }

  if (Array.isArray(result?.data)) {
    return result.data;
  }

  return [];
}

function normalizeEvent(event, bookmaker, sport, fallbackLeague) {
  const home = event.home ||
    event.home_team ||
    event.homeTeam ||
    event.team_home ||
    "";

  const away = event.away ||
    event.away_team ||
    event.awayTeam ||
    event.team_away ||
    "";

  const kickoff = event.kickoff ||
    event.start_time ||
    event.startTime ||
    event.date ||
    event.commence_time ||
    "";

  const eventId = event.event_id ??
    event.id ??
    event.fixture_id ??
    "";

  const leagueName = event.league ||
    event.league_name ||
    event.competition ||
    fallbackLeague?.name ||
    "";

  const country = event.country ||
    event.league_country ||
    fallbackLeague?.country ||
    "";

  return {
    event_id: String(eventId),
    id: String(eventId),
    bookmaker,
    sport,
    home: String(home).trim(),
    away: String(away).trim(),
    kickoff,
    date: String(kickoff).slice(0, 10),
    league: String(leagueName).trim(),
    country: String(country).trim(),
    league_id: String(
      event.league_id ||
      fallbackLeague?.league_id ||
      ""
    ),
    live: Boolean(event.live),
    raw: event
  };
}

function eventIdentity(event) {
  return [
    event.bookmaker,
    event.event_id,
    event.kickoff,
    event.home,
    event.away
  ].join("|");
}

function splitBatches(items, size) {
  const batches = [];

  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }

  return batches;
}

async function searchLeagueBatch(
  bookmaker,
  sport,
  leagueStates,
  date,
  deadline
) {
  const queries = leagueStates.map(state => {
    const query = {
      league: state.league.league_id,
      from: date,
      to: date,
      limit: EVENT_LIMIT,
      offset: state.offset
    };

    if (state.snapshot) {
      query.snapshot = state.snapshot;
    }

    return query;
  });

  const payload = await mbcRequest("/events/search", {
    method: "POST",
    body: JSON.stringify({
      bookmaker,
      sport,
      queries,
      include_markets: false,
      detail: "compact"
    })
  });

  const results = Array.isArray(payload.results)
    ? payload.results
    : [];

  const completed = [];

  for (let i = 0; i < leagueStates.length; i++) {
    if (Date.now() >= deadline) break;

    const state = leagueStates[i];
    const result = results[i];

    if (!result) {
      state.complete = true;
      state.warnings.push(
        `No result object returned for ${state.league.name || state.league.league_id}.`
      );
      completed.push(state);
      continue;
    }

    const events = extractEvents(result);

    for (const item of events) {
      const normalized = normalizeEvent(
        item,
        bookmaker,
        sport,
        state.league
      );

      if (!normalized.event_id || !normalized.home || !normalized.away) {
        continue;
      }

      const identity = eventIdentity(normalized);

      if (!state.eventIds.has(identity)) {
        state.eventIds.add(identity);
        state.events.push(normalized);
      }
    }

    const nextOffset = Number(result.next_offset);

    if (
      result.has_more &&
      Number.isFinite(nextOffset) &&
      nextOffset > state.offset &&
      state.pages < MAX_EVENT_PAGES
    ) {
      state.offset = nextOffset;
      state.snapshot =
        result.snapshot ||
        payload.snapshot ||
        state.snapshot;

      state.pages++;
    } else {
      state.complete = true;
    }

    completed.push(state);
  }

  return completed;
}

async function retrieveTask(bookmaker, sport, date, deadline) {
  const result = {
    bookmaker,
    sport,
    leagues_found: 0,
    leagues_searched: 0,
    leagues_limited: 0,
    events: [],
    warnings: [],
    errors: [],
    quota_exhausted: false,
    searches_requested: 0,
    searches_completed: 0,
    complete: true
  };

  let leagues;

  try {
    leagues = await getLeagues(bookmaker, sport, deadline);
  } catch (error) {
    if (error.quota) {
      result.quota_exhausted = true;
      result.complete = false;
      result.warnings.push(
        `${bookmaker} / ${sport}: provider daily data limit or quota reached.`
      );
    } else {
      result.complete = false;
      result.errors.push(
        `${bookmaker} / ${sport}: ${error.message}`
      );
    }

    return result;
  }

  result.leagues_found = leagues.length;

  if (!leagues.length) {
    result.warnings.push(
      `${bookmaker} / ${sport}: provider returned no searchable leagues.`
    );
    return result;
  }

  const states = leagues.map(league => ({
    league,
    offset: 0,
    snapshot: null,
    pages: 1,
    complete: false,
    events: [],
    eventIds: new Set(),
    warnings: []
  }));

  const batches = splitBatches(states, BATCH_SIZE);

  for (const batch of batches) {
    if (Date.now() >= deadline) {
      result.complete = false;
      result.warnings.push(
        `${bookmaker} / ${sport}: time budget reached; remaining leagues were not searched.`
      );
      break;
    }

    const pending = batch.filter(state => !state.complete);

    if (!pending.length) continue;

    result.searches_requested++;

    try {
      await searchLeagueBatch(
        bookmaker,
        sport,
        pending,
        date,
        deadline
      );

      result.searches_completed++;
    } catch (error) {
      if (error.quota) {
        result.quota_exhausted = true;
        result.complete = false;
        result.leagues_limited += pending.length;

        result.warnings.push(
          `${bookmaker} / ${sport}: provider daily data limit reached. Further searches for this selection were stopped.`
        );

        break;
      }

      result.complete = false;
      result.errors.push(
        `${bookmaker} / ${sport}: ${error.message}`
      );

      for (const state of pending) {
        state.complete = true;
      }
    }

    // Continue pagination only for leagues that reported another page.
    let pageRound = 0;

    while (
      !result.quota_exhausted &&
      Date.now() < deadline &&
      pageRound < MAX_EVENT_PAGES
    ) {
      const more = pending.filter(state => !state.complete);

      if (!more.length) break;

      for (const pageBatch of splitBatches(more, BATCH_SIZE)) {
        if (Date.now() >= deadline) break;

        result.searches_requested++;

        try {
          await searchLeagueBatch(
            bookmaker,
            sport,
            pageBatch,
            date,
            deadline
          );

          result.searches_completed++;
        } catch (error) {
          result.complete = false;

          if (error.quota) {
            result.quota_exhausted = true;
            result.leagues_limited += pageBatch.length;

            result.warnings.push(
              `${bookmaker} / ${sport}: provider quota reached during pagination.`
            );

            break;
          }

          result.errors.push(
            `${bookmaker} / ${sport}: pagination failed: ${error.message}`
          );

          for (const state of pageBatch) {
            state.complete = true;
          }
        }
      }

      pageRound++;
    }

    if (result.quota_exhausted) break;
  }

  for (const state of states) {
    result.leagues_searched += state.pages > 0 ? 1 : 0;

    if (!state.complete) {
      result.complete = false;
    }

    result.events.push(...state.events);

    for (const warning of state.warnings) {
      result.warnings.push(warning);
    }
  }

  const uniqueEvents = new Map();

  for (const event of result.events) {
    uniqueEvents.set(eventIdentity(event), event);
  }

  result.events = [...uniqueEvents.values()];

  return result;
}

function cleanTeam(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(fc|afc|cf|sc|club|team)\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function teamMarkers(value) {
  const text = String(value || "").toLowerCase();

  return {
    women: /\b(women|woman|ladies|w)\b/.test(text),
    youth: /\b(u\d{2}|under\s*\d{2}|youth|junior)\b/.test(text),
    reserve: /\b(reserves?|b team|ii)\b/.test(text)
  };
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const row = Array.from(
    { length: b.length + 1 },
    (_, i) => i
  );

  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;

    for (let j = 1; j <= b.length; j++) {
      const old = row[j];

      row[j] = Math.min(
        row[j] + 1,
        row[j - 1] + 1,
        previous + (a[i - 1] === b[j - 1] ? 0 : 1)
      );

      previous = old;
    }
  }

  return row[b.length];
}

function similarity(a, b) {
  const left = cleanTeam(a);
  const right = cleanTeam(b);

  if (!left || !right) return 0;
  if (left === right) return 1;

  const distance = levenshtein(left, right);

  return 1 - distance / Math.max(left.length, right.length);
}

function compatibleMarkers(a, b) {
  const left = teamMarkers(a);
  const right = teamMarkers(b);

  return left.women === right.women &&
    left.youth === right.youth &&
    left.reserve === right.reserve;
}

function sameCompetition(a, b) {
  const leagueA = cleanTeam(a.league);
  const leagueB = cleanTeam(b.league);

  const countryA = cleanTeam(a.country);
  const countryB = cleanTeam(b.country);

  if (!leagueA || !leagueB) return false;
  if (leagueA !== leagueB) return false;

  if (countryA && countryB && countryA !== countryB) {
    return false;
  }

  return true;
}

function sameKickoff(a, b) {
  if (!a.kickoff || !b.kickoff) return false;

  const timeA = Date.parse(a.kickoff);
  const timeB = Date.parse(b.kickoff);

  if (!Number.isFinite(timeA) || !Number.isFinite(timeB)) {
    return false;
  }

  return timeA === timeB;
}

function comparePair(a, b) {
  if (a.sport !== b.sport) return null;
  if (a.bookmaker === b.bookmaker) return null;

  if (!sameKickoff(a, b)) return null;

  const homeScore = similarity(a.home, b.home);
  const awayScore = similarity(a.away, b.away);

  const markersMatch =
    compatibleMarkers(a.home, b.home) &&
    compatibleMarkers(a.away, b.away);

  if (!markersMatch) return null;

  const correctOrder =
    homeScore >= 0.82 &&
    awayScore >= 0.82;

  const reverseOrder =
    similarity(a.home, b.away) >= 0.82 &&
    similarity(a.away, b.home) >= 0.82;

  if (!correctOrder && !reverseOrder) return null;

  const differentIds =
    a.event_id &&
    b.event_id &&
    a.event_id !== b.event_id;

  if (!differentIds) return null;

  const competitionMatch = sameCompetition(a, b);

  const pair = {
    sport: a.sport,
    date: a.date,
    kickoff: a.kickoff,
    home_a: a.home,
    away_a: a.away,
    home_b: b.home,
    away_b: b.away,
    bookmaker_a: a.bookmaker,
    bookmaker_b: b.bookmaker,
    event_id_a: a.event_id,
    event_id_b: b.event_id,
    league_a: a.league,
    league_b: b.league,
    country_a: a.country,
    country_b: b.country,
    home_similarity: homeScore,
    away_similarity: awayScore,
    same_competition: competitionMatch
  };

  if (reverseOrder) {
    return {
      ...pair,
      status: "review",
      reason: "Team order is reversed."
    };
  }

  if (competitionMatch) {
    return {
      ...pair,
      status: "verified",
      reason: "Same sport, kickoff, team order and competition."
    };
  }

  return {
    ...pair,
    status: "review",
    reason: "Teams and kickoff match, but competition identity needs review."
  };
}

function compareFixtures(fixtures) {
  const verified = [];
  const potential = [];
  const review = [];

  const sporty = fixtures.filter(
    event => event.bookmaker === "sportybet_gh"
  );

  const football = fixtures.filter(
    event => event.bookmaker === "footballcom_gh"
  );

  const seen = new Set();

  for (const a of sporty) {
    for (const b of football) {
      const pair = comparePair(a, b);

      if (!pair) continue;

      const identity = [
        pair.event_id_a,
        pair.event_id_b,
        pair.kickoff
      ].join("|");

      if (seen.has(identity)) continue;
      seen.add(identity);

      if (pair.status === "verified") {
        verified.push(pair);
      } else if (pair.status === "review") {
        review.push(pair);
      } else {
        potential.push(pair);
      }
    }
  }

  return { verified, potential, review };
}

export const handler = async function(event) {
  if (event.httpMethod === "OPTIONS") {
    return reply(200, { success: true });
  }

  if (!["GET", "POST"].includes(event.httpMethod)) {
    return reply(405, {
      success: false,
      error: "Method not allowed."
    });
  }

  const startedAt = Date.now();
  const deadline = startedAt + FUNCTION_BUDGET_MS;

  try {
    const input = parseInput(event);

    if (!validDate(input.date)) {
      return reply(400, {
        success: false,
        error: "A valid date in YYYY-MM-DD format is required."
      });
    }

    const bookmakers = normalizeBookmakers(input.bookmakers);
    const sports = normalizeSports(input.sports);

    if (!bookmakers.length) {
      return reply(400, {
        success: false,
        error: "Select SportyBet Ghana, Football.com Ghana, or both."
      });
    }

    if (!sports.length) {
      return reply(400, {
        success: false,
        error: "Select at least one supported sport."
      });
    }

    if (!process.env.MBC_API_KEY) {
      return reply(500, {
        success: false,
        error: "MBC_API_KEY is not configured in Netlify."
      });
    }

    const tasks = [];

    for (const bookmaker of bookmakers) {
      for (const sport of sports) {
        tasks.push({ bookmaker, sport });
      }
    }

    const taskResults = [];

    // Keep provider calls controlled to reduce quota pressure.
    for (const task of tasks) {
      if (Date.now() >= deadline) break;

      const result = await retrieveTask(
        task.bookmaker,
        task.sport,
        input.date,
        deadline
      );

      taskResults.push(result);

      if (result.quota_exhausted) {
        // Do not keep spending requests against an exhausted quota.
        break;
      }
    }

    const fixturesMap = new Map();

    for (const result of taskResults) {
      for (const fixture of result.events) {
        fixturesMap.set(eventIdentity(fixture), fixture);
      }
    }

    const fixtures = [...fixturesMap.values()];

    const comparisonPerformed =
      bookmakers.includes("sportybet_gh") &&
      bookmakers.includes("footballcom_gh");

    const comparison = comparisonPerformed
      ? compareFixtures(fixtures)
      : {
          verified: [],
          potential: [],
          review: []
        };

    const searchesRequested = taskResults.reduce(
      (sum, item) => sum + item.searches_requested,
      0
    );

    const searchesCompleted = taskResults.reduce(
      (sum, item) => sum + item.searches_completed,
      0
    );

    const searchesFailed = taskResults.reduce(
      (sum, item) => sum + item.errors.length,
      0
    );

    const warnings = [
      ...new Set(taskResults.flatMap(item => item.warnings))
    ];

    const errors = [
      ...new Set(taskResults.flatMap(item => item.errors))
    ];

    const complete =
      taskResults.length === tasks.length &&
      taskResults.every(item => item.complete) &&
      !taskResults.some(item => item.quota_exhausted);

    return reply(200, {
      success: true,
      date: input.date,
      selected_bookmakers: bookmakers,
      selected_sports: sports,

      total_fixtures: fixtures.length,
      verified_count: comparison.verified.length,
      potential_count: comparison.potential.length,
      review_count: comparison.review.length,

      searches_requested: searchesRequested,
      searches_completed: searchesCompleted,
      searches_failed: searchesFailed,

      comparison_performed: comparisonPerformed,
      complete,

      verified: comparison.verified,
      potential: comparison.potential,
      review: comparison.review,

      fixtures,
      response: fixtures,
      data: fixtures,

      task_results: taskResults.map(item => ({
        bookmaker: item.bookmaker,
        sport: item.sport,
        leagues_found: item.leagues_found,
        leagues_searched: item.leagues_searched,
        leagues_limited: item.leagues_limited,
        fixture_count: item.events.length,
        searches_requested: item.searches_requested,
        searches_completed: item.searches_completed,
        quota_exhausted: item.quota_exhausted,
        complete: item.complete
      })),

      warnings,
      errors,

      scan_duration_ms: Date.now() - startedAt,
      archive_enabled: false
    });

  } catch (error) {
    return reply(500, {
      success: false,
      error: error.message || "Unexpected backend error.",
      archive_enabled: false
    });
  }
};
